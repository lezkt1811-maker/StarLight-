import { countEvent, readStats } from "./stats.js";
import { requestCode, verifyCode, signOut, me, allowChart, saveChart, deleteSaved, useIncludedReading, isAccountCheckout, applyAccountCheckout, applySubscriptionEvent, accountTotals } from "./accounts.js";
import { buildReadingPdf, buildMiniReadingPdf } from "./pdf.js";
import { generateInterpretation, generateMiniInterpretation } from "./interpret.js";
import { sendReadingEmail, sendHoldingEmail, notifyOwner } from "./email.js";
import { smsOwner } from "./sms.js";
import { fetchWithTimeout } from "./http.js";

const VALID_SCHEMAS = ["starchart13-detailed-reading", "starchart13-mini-reading"];
import { STATUS, createOrder, getOrder, getOrderIdBySession, setStatus } from "./orders.js";
import { verifyStripeSignature } from "./verifyStripeSignature.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// An order stuck in "generating" with no error, forever, turned out to be Cloudflare
// itself: a Worker's ctx.waitUntil() only gets ~30 seconds of extra runtime after its
// HTTP response has already been sent, and gets silently cancelled past that -- before
// our own retry/timeout/error-handling code ever gets a chance to run. The AI writing +
// PDF + email chain routinely needs longer than that. So the webhook no longer does any
// of that slow work itself: it just marks the order PAID and returns. A Cron Trigger
// (below) picks up PAID orders on its own schedule, where there's no prior response to
// extend past, so the full chain gets to run to completion.
// Must comfortably exceed the worst-case time a single order can legitimately spend
// in GENERATING: up to two Anthropic attempts at 170s each (interpret.js) plus a
// short sleep between them, then PDF + email. Too short here would make the sweep
// re-pick (and reprocess) an order that's still mid-attempt, not actually abandoned.
const STALE_GENERATING_MS = 10 * 60 * 1000;

/* Alerts the owner on every channel we have -- email (easy to miss) and a text
   (the one actually meant to be seen). Both are best-effort; neither throws. */
async function alertOwner(env, { orderRef, email, error }) {
  await Promise.allSettled([
    notifyOwner(env, { orderRef, email, error }),
    smsOwner(env, `Star Chart 13: order ${orderRef || "?"} needs manual fulfillment. ${error || ""}`),
  ]);
}

/* ALLOWED_ORIGIN may list several sites, comma-separated (e.g. StarLight and Medusa
   both use this one worker). A browser only accepts a single origin in the CORS
   header, so we echo back the caller's Origin when it is on the list, and fall
   back to the first listed site otherwise (which the browser will then block). */
function corsHeaders(env, request) {
  const allowed = String(env.ALLOWED_ORIGIN || "*")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const origin = request ? request.headers.get("Origin") : null;
  let allowOrigin;
  if (!allowed.length || allowed.includes("*")) allowOrigin = "*";
  else if (origin && allowed.includes(origin)) allowOrigin = origin;
  else allowOrigin = allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders(env, request) });
    }

    if (url.pathname === "/prepare" && request.method === "POST") {
      return handlePrepare(request, env);
    }

    const ACCOUNT_ROUTES = {
      "/acct/code": (b) => requestCode(env, b, request.headers.get("CF-Connecting-IP") || ""),
      "/acct/verify": (b) => verifyCode(env, b),
      "/acct/signout": (b) => signOut(env, b),
      "/acct/me": (b) => me(env, b),
      "/acct/save": (b) => saveChart(env, b),
      "/acct/unsave": (b) => deleteSaved(env, b),
      "/chart/allow": (b) => allowChart(env, b),
    };
    if (ACCOUNT_ROUTES[url.pathname] && request.method === "POST") {
      return handleAccountRoute(request, env, ctx, url.pathname, ACCOUNT_ROUTES[url.pathname]);
    }

    if (url.pathname === "/count" && request.method === "POST") {
      return handleCount(request, env, ctx);
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      return handleWebhook(request, env, ctx);
    }

    if (url.pathname === "/status" && request.method === "GET") {
      return handleStatus(url, env, request);
    }

    if (url.pathname === "/admin/resend" && (request.method === "POST" || request.method === "GET")) {
      return handleAdminResend(request, url, env);
    }

    if (url.pathname === "/admin/log" && request.method === "GET") {
      return handleAdminLog(url, env);
    }

    if (url.pathname === "/admin/pdf" && request.method === "GET") {
      return handleAdminPdf(url, env);
    }

    if (url.pathname === "/admin/create-paid-order" && request.method === "POST") {
      return handleAdminCreatePaidOrder(request, env);
    }

    if (url.pathname === "/admin/email-status" && request.method === "GET") {
      return handleAdminEmailStatus(url, env);
    }

    return new Response("Not found", { status: 404 });
  },

  // Runs on its own schedule (see wrangler.toml's [triggers]), independent of any HTTP
  // request/response -- so it isn't subject to the waitUntil 30-second-after-response
  // cutoff that was silently killing orders. This is where the actual AI writing, PDF
  // rendering and emailing happens.
  async scheduled(event, env, ctx) {
    await sweepOrders(env);
  },
};

/* JSON in, JSON out, for the account routes (accounts.js). Errors never leak internals. */
async function handleAccountRoute(request, env, ctx, path, fn) {
  const headers = { ...corsHeaders(env, request), "Content-Type": "application/json" };
  let body = {};
  try { body = (await request.json()) || {}; } catch (e) {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
  }
  try {
    const [status, out] = await fn(body);
    if (path === "/chart/allow") {
      const ev = status === 402 ? "paywall" : out && out.via === "free" ? "free_chart" : null;
      if (ev) { const w = countEvent(env, ev); if (ctx && ctx.waitUntil) ctx.waitUntil(w); else await w; }
    }
    return new Response(JSON.stringify(out), { status, headers });
  } catch (err) {
    console.error(JSON.stringify({ account: "error", path, error: err.message }));
    if (path === "/chart/allow") {
      // Never lock someone out of a chart because of our own outage.
      return new Response(JSON.stringify({ ok: true, via: "outage" }), { status: 200, headers });
    }
    return new Response(JSON.stringify({ error: "Something went wrong on our side. Please try again in a minute." }), { status: 500, headers });
  }
}

/* Called by the browser right before it opens the Stripe Payment Link. Stores the
   already-computed chart data (the browser did the astronomy math — this worker
   never recalculates it) under a short-lived order id, which we pass to Stripe as
   client_reference_id so the webhook can find it again after payment. A Payment
   Link URL can't carry the full chart JSON directly, and we never want birth data
   sitting in a URL or a Stripe field anyway. */
async function handlePrepare(request, env) {
  const headers = { ...corsHeaders(env, request), "Content-Type": "application/json" };
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
  }
  if (!payload || !VALID_SCHEMAS.includes(payload.schema) || !Array.isArray(payload.points) || !payload.points.length) {
    return new Response(JSON.stringify({ error: "Unrecognized or empty report payload — generate your chart first." }), { status: 400, headers });
  }

  // Unlimited members get full readings included (up to READINGS_PER_MONTH a month):
  // no Stripe checkout, the order goes straight to PAID for the sweep to write and email.
  const memberToken = payload.accountToken;
  delete payload.accountToken;
  if (memberToken) {
    const included = await useIncludedReading(env, memberToken);
    if (included.error) return new Response(JSON.stringify({ error: included.error, limit: !!included.limit }), { status: 402, headers });
    if (included.email) {
      const orderId = crypto.randomUUID();
      const order = await createOrder(env, orderId, payload);
      await setStatus(env, order, STATUS.PAID, { customerEmail: included.email, stripeSessionId: `member_${orderId}`, note: "Included with Unlimited" });
      await countEvent(env, "buy");
      return new Response(JSON.stringify({ orderId, included: true, statusId: `member_${orderId}` }), { status: 200, headers });
    }
  }

  const orderId = crypto.randomUUID();
  await createOrder(env, orderId, payload);
  await countEvent(env, "buy");
  return new Response(JSON.stringify({ orderId }), { status: 200, headers });
}

/* Private visitor counter (see stats.js). Only counts calls from the site's own pages
   (an Origin on ALLOWED_ORIGIN); anything else is ignored. Always answers 204 so the
   page never waits on it or shows an error. */
async function handleCount(request, env, ctx) {
  const headers = corsHeaders(env, request);
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGIN || "").split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return new Response(null, { status: 204, headers });
  let event = "";
  try { event = String((JSON.parse(await request.text()) || {}).e || ""); } catch (e) {}
  if (event && event !== "buy") {
    const work = countEvent(env, event);
    if (ctx && ctx.waitUntil) ctx.waitUntil(work); else await work;
  }
  return new Response(null, { status: 204, headers });
}

/* Admin-only counterpart to the real $25/$7 purchase flow, for making a customer whole
   with a freshly regenerated reading (current chart styling, current AI prompt) without
   charging them again -- e.g. a saved chart image from an old order looks outdated, and
   a plain resend would just re-embed that same old image. Skips Stripe entirely: creates
   the order from a payload the admin generated for real (same client-side chart engine
   real customers use) and marks it PAID immediately, so the next sweep writes and emails
   it exactly like a normal paid order. Bearer-token protected like every other /admin
   route; never touches Stripe, never collects a payment. */
async function handleAdminCreatePaidOrder(request, env) {
  const headers = { "Content-Type": "application/json" };
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.ADMIN_TOKEN || !timingSafeEqual(token, env.ADMIN_TOKEN)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
  }

  const { email, payload } = body || {};
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return new Response(JSON.stringify({ error: "A valid recipient email is required" }), { status: 400, headers });
  }
  if (!payload || !VALID_SCHEMAS.includes(payload.schema) || !Array.isArray(payload.points) || !payload.points.length) {
    return new Response(JSON.stringify({ error: "Unrecognized or empty report payload — generate the chart first." }), { status: 400, headers });
  }

  const orderId = crypto.randomUUID();
  const order = await createOrder(env, orderId, payload);
  await setStatus(env, order, STATUS.PAID, { customerEmail: email });

  return new Response(JSON.stringify({ ok: true, orderId }), { status: 200, headers });
}

/* A lightweight, privacy-safe status check the success page can poll using only the
   Stripe Checkout Session ID (which Stripe substitutes into the redirect URL) — it
   never returns birth data or the chart payload, only the fulfillment status. */
async function handleStatus(url, env, request) {
  const headers = { ...corsHeaders(env, request), "Content-Type": "application/json" };
  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) {
    return new Response(JSON.stringify({ error: "session_id is required" }), { status: 400, headers });
  }
  const orderId = await getOrderIdBySession(env, sessionId);
  if (!orderId) {
    return new Response(JSON.stringify({ status: "pending" }), { status: 200, headers });
  }
  const order = await getOrder(env, orderId);
  if (!order) {
    return new Response(JSON.stringify({ status: "pending" }), { status: 200, headers });
  }
  return new Response(
    JSON.stringify({ status: order.status, updatedAt: order.updatedAt, schema: order.payload?.schema || null }),
    { status: 200, headers }
  );
}

/* One-off recovery path: re-mark a terminal order PAID so the next scheduled() sweep
   regenerates and re-sends it through the current (fixed) pipeline -- for making right
   on orders that were fulfilled with placeholder AI text before that bug was fixed.
   Requires a timing-safe-compared bearer token (env.ADMIN_TOKEN) since it can force
   reprocessing of any order by id, and refuses anything not already in a terminal
   state so it can never interrupt an order mid-flight. GET (with ?orderId=&token=) is
   accepted alongside POST so this can be triggered by tapping a link, not just curl. */
async function handleAdminResend(request, url, env) {
  const headers = { "Content-Type": "application/json" };

  let orderId, token;
  if (request.method === "GET") {
    orderId = url.searchParams.get("orderId");
    token = url.searchParams.get("token") || "";
  } else {
    token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
    }
    orderId = body?.orderId;
  }

  if (!env.ADMIN_TOKEN || !timingSafeEqual(token, env.ADMIN_TOKEN)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
  }
  if (!orderId) {
    return new Response(JSON.stringify({ error: "orderId is required" }), { status: 400, headers });
  }

  const order = await getOrder(env, orderId);
  if (!order) {
    return new Response(JSON.stringify({ error: `No order found for id ${orderId}` }), { status: 404, headers });
  }
  if (order.status !== STATUS.FULFILLED && order.status !== STATUS.FAILED) {
    return new Response(
      JSON.stringify({ error: `Order is in status "${order.status}", not a terminal state -- refusing to touch an order that may still be in flight.` }),
      { status: 409, headers }
    );
  }

  const previousStatus = order.status;
  await setStatus(env, order, STATUS.PAID, { lastError: null });
  return new Response(JSON.stringify({ ok: true, orderId, previousStatus }), { status: 200, headers });
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

/* Read-only deliverability check: pulls the last 100 sends from Resend's own API (no
   separate Resend login needed -- this worker already holds RESEND_API_KEY) and surfaces
   each one's last_event (delivered, bounced, complained, etc.) so a missing email can be
   told apart from one that was sent but rejected downstream. Same bearer-token model as
   the other /admin routes. */
async function handleAdminEmailStatus(url, env) {
  const headers = { "Content-Type": "application/json" };
  if (!env.ADMIN_TOKEN || !timingSafeEqual(url.searchParams.get("token") || "", env.ADMIN_TOKEN)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
  }
  if (!env.RESEND_API_KEY) {
    return new Response(JSON.stringify({ error: "RESEND_API_KEY is not configured" }), { status: 500, headers });
  }

  let resp;
  try {
    resp = await fetchWithTimeout(
      "https://api.resend.com/emails?limit=100",
      { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } },
      15000
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: `Could not reach Resend: ${e.message}` }), { status: 502, headers });
  }
  if (!resp.ok) {
    const text = await resp.text();
    return new Response(JSON.stringify({ error: `Resend API error ${resp.status}: ${text}` }), { status: 502, headers });
  }

  const data = await resp.json();
  const filter = (url.searchParams.get("q") || "").toLowerCase();
  const emails = (data.data || [])
    .map((e) => ({
      id: e.id,
      to: e.to,
      bcc: e.bcc,
      subject: e.subject,
      created_at: e.created_at,
      last_event: e.last_event,
    }))
    .filter((e) => {
      if (!filter) return true;
      const haystack = [e.subject, ...(Array.isArray(e.to) ? e.to : [e.to]), ...(Array.isArray(e.bcc) ? e.bcc : [e.bcc])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(filter);
    });

  return new Response(JSON.stringify({ count: emails.length, emails }, null, 2), { status: 200, headers });
}

/* A simple, read-only business log: every order, newest first, with the customer's
   info, birth details, and -- for anything fulfilled since this was added -- the
   actual written reading, right there to review. Same bearer-token model as
   /admin/resend, just GET-only and side-effect-free. Orders fulfilled before this
   endpoint existed won't have a saved "interpretation" (that text was never kept
   anywhere before now), so those rows say so instead of showing blank content. */
async function handleAdminLog(url, env) {
  const token = url.searchParams.get("token") || "";
  if (!env.ADMIN_TOKEN || !timingSafeEqual(token, env.ADMIN_TOKEN)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const orders = [];
  let cursor;
  while (true) {
    const page = await env.ORDERS.list({ prefix: "order:", cursor });
    for (const key of page.keys) {
      const raw = await env.ORDERS.get(key.name);
      if (raw) orders.push(JSON.parse(raw));
    }
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  orders.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  // Your own checkout tests (same email as CONTACT_EMAIL, the owner alert address)
  // are hidden by default so the list reads as real customers only. Nothing is
  // deleted -- ?all=1 shows everything, test orders included.
  const showAll = url.searchParams.get("all") === "1";
  const ownEmail = (env.CONTACT_EMAIL || "").toLowerCase();
  const hiddenCount = ownEmail ? orders.filter((o) => (o.customerEmail || "").toLowerCase() === ownEmail).length : 0;
  const visibleOrders = showAll || !ownEmail ? orders : orders.filter((o) => (o.customerEmail || "").toLowerCase() !== ownEmail);

  const stats = await readStats(env, 45);
  let accounts = null;
  try { accounts = await accountTotals(env); } catch (e) {}
  return new Response(renderAdminLogHtml(visibleOrders, token, { showAll, hiddenCount, hasOwnEmail: !!ownEmail, stats, accounts }), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

/* Rebuilds a PDF on demand from an order's stored payload + saved interpretation --
   the exact same builder functions used for the real email, so the content matches
   what the customer received. Only works for orders fulfilled after the reading-log
   feature shipped (that's the first point "interpretation" started being saved). */
async function handleAdminPdf(url, env) {
  if (!env.ADMIN_TOKEN || !timingSafeEqual(url.searchParams.get("token") || "", env.ADMIN_TOKEN)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const orderId = url.searchParams.get("orderId");
  if (!orderId) return new Response("orderId is required", { status: 400 });

  const order = await getOrder(env, orderId);
  if (!order) return new Response(`No order found for id ${orderId}`, { status: 404 });
  if (!order.interpretation) {
    return new Response(
      "This order has no saved reading text to rebuild a PDF from -- it was fulfilled before the reading log started saving that, or it isn't fulfilled yet.",
      { status: 404 }
    );
  }

  const isMini = order.payload?.schema === "starchart13-mini-reading";
  const pdfBytes = isMini
    ? await buildMiniReadingPdf(order.payload, order.interpretation)
    : await buildReadingPdf(order.payload, order.interpretation);
  const filename = isMini ? "Lilith-and-Eve-Placement-Reading.pdf" : "Lilith-and-Eve-Astrology-Detailed-Reading.pdf";

  return new Response(pdfBytes, {
    status: 200,
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${filename}"` },
  });
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* Turns an interpretation object key like "plutoSection" or "house13Section" into a
   readable heading ("Pluto", "House 13") for the admin log view -- the raw camelCase
   key was never meant to be displayed as-is. */
function humanizeSectionKey(key) {
  const stripped = key.replace(/Section$/, "");
  const spaced = stripped
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function renderAdminLogHtml(orders, token, viewState = {}) {
  const { showAll = false, hiddenCount = 0, hasOwnEmail = false, stats = [], accounts = null } = viewState;
  const statRows = stats.map((d) => `<tr><td>${escapeHtml(d.date)}</td><td>${d.visit || 0}</td><td>${d.chart || 0}</td><td>${d.offer_click || 0}</td><td>${d.buy || 0}</td><td>${d.paywall || 0}</td><td>${d.chart_credit || 0}</td><td>${d.sub_start || 0}</td></tr>`).join("");
  const sum = (k) => stats.slice(0, 7).reduce((s, d) => s + (d[k] || 0), 0);
  const statsHtml = stats.length ? `<details class="order" open><summary><span class="on">Visitors &amp; charts</span><span class="od">last 7 days: ${sum("visit")} visits &middot; ${sum("chart")} charts &middot; ${sum("offer_click")} reading-button taps &middot; ${sum("buy")} went to checkout</span></summary><div class="order-body"><table class="pts"><tr><th>Day</th><th>Visits</th><th>Charts made</th><th>$25 button taps</th><th>Went to checkout</th><th>Hit the free limit</th><th>$2.99 charts</th><th>New Unlimited</th></tr>${statRows}</table>${accounts ? `<div class="meta">Accounts: ${accounts.users} &middot; Active Unlimited members: ${accounts.unlimited} &middot; $2.99 charts bought (all time): ${accounts.chartsBought}</div>` : ""}<div class="meta">Counts only, no personal info. Counting started when this was added, so earlier days are 0. Your own visits count too.</div></div></details>` : "";
  const rows = orders.map((o) => {
    const c = o.payload?.customer || {};
    const attr = o.payload?.attribution || {};
    const isMini = o.payload?.schema === "starchart13-mini-reading";
    const product = isMini ? "Mini Reading ($7)" : "Full Reading ($25)";
    const birth = [c.birthDate, c.birthTime24h, c.birthLocation].filter(Boolean).join(" · ");

    const source = attr.adClickPlatform
      || [attr.utmSource, attr.utmMedium].filter(Boolean).join(" / ")
      || (attr.referrer ? (() => { try { return new URL(attr.referrer).hostname; } catch (e) { return attr.referrer; } })() : null)
      || "Direct / unknown";
    const sourceDetail = [attr.utmCampaign ? `campaign: ${attr.utmCampaign}` : null, attr.landingPage ? `landed on: ${attr.landingPage}` : null]
      .filter(Boolean).join(" · ");

    const wheelImg = o.payload?.wheelImagePNG
      ? `<div class="sec"><div class="sec-label">Chart Image</div><img class="wheel-thumb" src="${escapeHtml(o.payload.wheelImagePNG)}" alt="Natal wheel"/></div>`
      : "";

    const points = Array.isArray(o.payload?.points) && o.payload.points.length
      ? `<div class="sec"><div class="sec-label">Placements</div><table class="pts"><tr><th>Point</th><th>True-Sky</th><th>House</th><th>Tropical</th></tr>${o.payload.points.map((p) =>
          `<tr><td>${escapeHtml(p.name)}${p.retrograde ? " R" : ""}</td><td>${escapeHtml(p.trueSky?.constellation)} ${Math.floor(p.trueSky?.degree || 0)}°</td><td>${escapeHtml(p.house)}</td><td>${escapeHtml(p.tropical?.sign)} ${Math.floor(p.tropical?.degree || 0)}°</td></tr>`
        ).join("")}</table></div>`
      : "";

    const sections = o.interpretation
      ? Object.entries(o.interpretation)
          .map(
            ([k, v]) =>
              `<div class="sec"><div class="sec-label">${escapeHtml(humanizeSectionKey(k))}</div><div class="sec-text">${escapeHtml(v)}</div></div>`
          )
          .join("")
      : `<div class="sec-text" style="opacity:.6;">No saved reading text for this order (sent before this log existed, or not yet fulfilled).</div>`;

    const pdfLink = o.interpretation
      ? `<a class="pdf-link" href="/admin/pdf?orderId=${encodeURIComponent(o.orderId)}&token=${encodeURIComponent(token)}" target="_blank" rel="noopener">View/Download PDF</a>`
      : "";

    return `<details class="order">
  <summary>
    <span class="od">${escapeHtml((o.createdAt || "").slice(0, 10))}</span>
    <span class="on">${escapeHtml(c.name || "(no name)")}</span>
    <span class="oe">${escapeHtml(o.customerEmail || "")}</span>
    <span class="op">${product}</span>
    <span class="os status-${escapeHtml(o.status)}">${escapeHtml(o.status)}</span>
  </summary>
  <div class="order-body">
    <div class="meta">Order ${escapeHtml(o.orderId)} &middot; Birth: ${escapeHtml(birth) || "—"} &middot; Attempts: ${o.attempts || 0}${o.lastError ? ` &middot; Last error: ${escapeHtml(o.lastError)}` : ""}</div>
    <div class="sec"><div class="sec-label">Came From</div><div class="sec-text">${escapeHtml(source)}${sourceDetail ? `<br><span style="opacity:.6;font-size:11px;">${escapeHtml(sourceDetail)}</span>` : ""}</div></div>
    ${pdfLink}
    ${wheelImg}
    ${points}
    ${sections}
  </div>
</details>`;
  }).join("\n");

  return `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta name="robots" content="noindex, nofollow"/><title>Reading Log | Star Chart 13</title>
<style>
body{background:#0a0614;color:#e0ecff;font-family:system-ui,-apple-system,sans-serif;margin:0;padding:16px;}
h1{font-size:18px;margin:0 0 4px;}
.count{opacity:.6;font-size:12px;margin-bottom:16px;}
.order{border:1px solid rgba(99,102,241,.3);border-radius:10px;margin-bottom:8px;background:rgba(99,102,241,.04);}
.order summary{padding:10px 12px;cursor:pointer;display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;list-style:none;}
.order summary::-webkit-details-marker{display:none;}
.od{opacity:.6;font-family:monospace;}
.on{font-weight:700;}
.oe{opacity:.75;word-break:break-all;}
.op{color:#22D3EE;}
.os{margin-left:auto;font-size:11px;text-transform:uppercase;padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.08);}
.status-fulfilled{color:#8dffb0;}
.status-failed{color:#ff8f8f;}
.order-body{padding:0 12px 14px;border-top:1px solid rgba(99,102,241,.2);}
.meta{font-size:11px;opacity:.6;margin:10px 0;font-family:monospace;word-break:break-all;}
.sec{margin-bottom:10px;}
.sec-label{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#B026FF;margin-bottom:3px;}
.sec-text{font-size:13px;line-height:1.6;white-space:pre-wrap;}
.wheel-thumb{max-width:260px;width:100%;border-radius:8px;border:1px solid rgba(99,102,241,.3);display:block;}
.pts{width:100%;border-collapse:collapse;font-size:12px;}
.pts th{text-align:left;color:#22D3EE;font-weight:700;padding:3px 6px;border-bottom:1px solid rgba(99,102,241,.3);}
.pts td{padding:3px 6px;border-bottom:1px solid rgba(99,102,241,.1);}
.pdf-link{display:inline-block;margin:4px 0 10px;padding:8px 14px;border-radius:8px;border:1px solid rgba(34,211,238,.5);color:#22D3EE;text-decoration:none;font-size:12px;font-weight:700;}
.toggle{font-size:12px;opacity:.75;}
.toggle a{color:#22D3EE;}
</style></head><body>
<h1>Reading Log</h1>
${statsHtml}
<div class="count">${orders.length} order${orders.length === 1 ? "" : "s"} &middot; most recent first</div>
${hasOwnEmail ? `<div class="toggle">${
  showAll
    ? `Showing everything, including your own test orders. <a href="/admin/log?token=${encodeURIComponent(token)}">Hide my test orders</a>`
    : `${hiddenCount} of your own test order${hiddenCount === 1 ? "" : "s"} hidden. <a href="/admin/log?token=${encodeURIComponent(token)}&all=1">Show everything</a>`
}</div>` : ""}
${rows || "<p>No orders yet.</p>"}
</body></html>`;
}

/* Minimum pre-discount price (in cents) a checkout must carry for each product, so an
   order prepared for the $25 reading can't be fulfilled by a cheaper payment link that
   happens to post to this same webhook (every link on the Stripe account does). */
const MIN_SUBTOTAL_CENTS = {
  "starchart13-detailed-reading": 2500,
  "starchart13-mini-reading": 700,
};
const EVENT_TTL_SECONDS = 60 * 60 * 24 * 7;

function logWebhook(outcome, details) {
  // One line per webhook delivery, no customer email or birth data -- just enough to
  // trace a delivery in the Cloudflare logs.
  console.log(JSON.stringify({ webhook: outcome, ...details }));
}

/* Stripe webhook. The only path from a real payment to fulfillment: nothing here
   generates or emails a PDF -- after the signature checks out it only marks the order
   PAID, and the scheduled sweep does the slow work. Status codes:
     400  signature missing/invalid/too old, or a body that isn't JSON (never retried
          usefully, so Stripe can give up on it)
     500  our own problem (missing signing secret, KV failure) -- Stripe retries, and
          the order is not lost
     200  everything else: processed, ignored event type, unpaid session, duplicate
          delivery, or a payment needing manual review (owner is alerted) */
async function handleWebhook(request, env, ctx) {
  const signature = request.headers.get("stripe-signature");
  const rawBody = await request.text();

  let event;
  try {
    event = await verifyStripeSignature(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    if (err.isConfigError) {
      console.error(JSON.stringify({ webhook: "config_error", error: err.message }));
      return new Response("Webhook not configured", { status: 500 });
    }
    console.warn(JSON.stringify({ webhook: "rejected", reason: err.message }));
    return new Response("Invalid signature", { status: 400 });
  }

  const base = { eventId: event.id, type: event.type };

  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    try {
      const outcome = await applySubscriptionEvent(env, event);
      logWebhook(outcome, base);
      return new Response(outcome, { status: 200 });
    } catch (err) {
      console.error(JSON.stringify({ webhook: "error", ...base, error: err.message }));
      return new Response("Temporary error, please retry", { status: 500 });
    }
  }

  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    logWebhook("ignored_event_type", base);
    return new Response("ignored", { status: 200 });
  }

  // $2.99 extra-chart and $9/month Unlimited checkouts: credit the account, never an order.
  if (isAccountCheckout(env, event.data?.object)) {
    try {
      const outcome = await applyAccountCheckout(env, event.data.object);
      if (outcome === "chart_credit_added" || outcome === "subscription_started") await countEvent(env, outcome === "chart_credit_added" ? "chart_credit" : "sub_start");
      logWebhook(outcome, { ...base, sessionId: event.data.object.id });
      return new Response(outcome, { status: 200 });
    } catch (err) {
      console.error(JSON.stringify({ webhook: "error", ...base, error: err.message }));
      return new Response("Temporary error, please retry", { status: 500 });
    }
  }

  // Event-level de-duplication: Stripe redelivers the same event id when it didn't
  // get a quick 2xx, and can occasionally send one twice. The order-status checks in
  // markPaid are the real guard; this just short-circuits known repeats early.
  const eventKey = `event:${event.id}`;
  if (event.id && (await env.ORDERS.get(eventKey))) {
    logWebhook("duplicate_event", base);
    return new Response("duplicate", { status: 200 });
  }

  const session = event.data?.object || {};
  // Instant methods (card, Apple Pay, Cash App Pay) arrive as checkout.session.completed
  // with payment_status "paid". Delayed methods (bank debit) arrive as completed+"unpaid",
  // then later as async_payment_succeeded. "no_payment_required" only happens with a
  // 100%-off promotion code, which only the owner can create, so it's fulfilled too.
  const paid = session.payment_status === "paid" || session.payment_status === "no_payment_required";
  if (!paid) {
    logWebhook("not_paid_yet", { ...base, sessionId: session.id, paymentStatus: session.payment_status });
    return new Response("not paid", { status: 200 });
  }

  let outcome;
  try {
    // Awaited, not waitUntil'd: it's only a few KV reads/writes, and if any of them
    // fails Stripe must get a 500 so it retries, rather than a 200 for an order that
    // was never actually marked PAID.
    outcome = await markPaid(env, session);
  } catch (err) {
    console.error(JSON.stringify({ webhook: "error", ...base, sessionId: session.id, error: err.message }));
    return new Response("Temporary error, please retry", { status: 500 });
  }

  if (event.id) {
    try {
      await env.ORDERS.put(eventKey, outcome, { expirationTtl: EVENT_TTL_SECONDS });
    } catch (e) {
      // Not fatal: the order-status checks still stop a repeat from double-processing.
      console.warn(JSON.stringify({ webhook: "event_record_failed", ...base, error: e.message }));
    }
  }
  logWebhook(outcome, { ...base, sessionId: session.id, orderId: session.client_reference_id || null });
  return new Response(outcome, { status: 200 });
}

/* Returns a short outcome code for the log/response. Throws only for transient
   failures (KV), which become a 500 so Stripe retries. */
async function markPaid(env, session) {
  const orderId = session.client_reference_id;
  const email = session.customer_details?.email || session.customer_email;
  const stripeSessionId = session.id;

  if (!orderId) {
    // Other payment links on the same Stripe account (e.g. the Back2Me quest) post here
    // too and never carry an order id. Only alert when it was a reading link, where a
    // missing id really means a paid customer whose chart can't be found.
    const readingLinks = String(env.READING_PAYMENT_LINKS || "").split(",").map((l) => l.trim()).filter(Boolean);
    if (readingLinks.length && session.payment_link && !readingLinks.includes(session.payment_link)) {
      return "not_a_reading_checkout";
    }
    await alertOwner(env, { orderRef: stripeSessionId, email, error: "Reading checkout was paid but had no client_reference_id — cannot locate chart data. Fulfill manually." });
    return "missing_order_id";
  }

  const order = await getOrder(env, orderId);
  if (!order) {
    await alertOwner(env, { orderRef: stripeSessionId, email, error: `Paid checkout, but no stored order found for order id ${orderId}. Fulfill manually.` });
    return "order_not_found";
  }

  // Same order, already tied to this checkout session and past PREPARED: a repeat.
  if (order.stripeSessionId === stripeSessionId && order.status !== STATUS.PREPARED) {
    return "duplicate_session";
  }

  // A *different* paid session for an order that's already paid or further along means
  // the customer paid twice (two tabs, back button). Never fulfill twice -- tell the
  // owner so the extra payment can be refunded.
  if (order.stripeSessionId && order.stripeSessionId !== stripeSessionId) {
    await alertOwner(env, {
      orderRef: stripeSessionId,
      email,
      error: `Possible double payment: order ${orderId} was already paid with session ${order.stripeSessionId}. Not fulfilled again — check Stripe and refund the extra payment.`,
    });
    return "possible_double_payment";
  }

  // Anything other than PREPARED/PAID is already being swept or finished.
  if (order.status !== STATUS.PREPARED && order.status !== STATUS.PAID) {
    return "already_processing";
  }

  if (!email) {
    await setStatus(env, order, STATUS.FAILED, { lastError: "Checkout session had no customer email", stripeSessionId });
    await alertOwner(env, { orderRef: stripeSessionId, email, error: "Checkout session had no customer email" });
    return "missing_email";
  }

  // Price check: the order's product must match what was actually paid for (before any
  // discount), so a cheaper payment link can't unlock the $25 reading. Held for review
  // rather than refused -- the owner can push it through with /admin/resend.
  const minCents = MIN_SUBTOTAL_CENTS[order.payload?.schema];
  const subtotal = typeof session.amount_subtotal === "number" ? session.amount_subtotal : null;
  if (minCents && subtotal !== null && subtotal < minCents) {
    const msg = `Paid ${subtotal / 100} ${String(session.currency || "").toUpperCase()} but this order is for a product priced at ${minCents / 100} USD — held for manual review, not fulfilled.`;
    await setStatus(env, order, STATUS.FAILED, { lastError: msg, stripeSessionId, customerEmail: email });
    await alertOwner(env, { orderRef: stripeSessionId, email, error: msg });
    return "amount_mismatch_held";
  }

  await setStatus(env, order, STATUS.PAID, { stripeSessionId, customerEmail: email });
  return "marked_paid";
}

/* Scans every stored order for ones ready to process: newly PAID orders, plus any order
   abandoned mid-"generating" (a crashed or evicted previous sweep) once it's been stuck
   long enough that it's clearly not still in flight. Runs every minute (wrangler.toml). */
async function sweepOrders(env) {
  const dueOrders = [];
  let cursor;
  while (true) {
    const page = await env.ORDERS.list({ prefix: "order:", cursor });
    for (const key of page.keys) {
      const raw = await env.ORDERS.get(key.name);
      if (!raw) continue;
      const order = JSON.parse(raw);
      const stale = order.status === STATUS.GENERATING && Date.now() - new Date(order.updatedAt).getTime() > STALE_GENERATING_MS;
      if (order.status === STATUS.PAID || stale) dueOrders.push(order);
    }
    if (page.list_complete) break;
    cursor = page.cursor;
  }

  for (const listed of dueOrders) {
    // Re-read right before starting: an earlier order in this loop can take minutes,
    // and another sweep may have picked this one up meanwhile.
    const order = (await getOrder(env, listed.orderId)) || listed;
    const stillStale = order.status === STATUS.GENERATING && Date.now() - new Date(order.updatedAt).getTime() > STALE_GENERATING_MS;
    if (order.status !== STATUS.PAID && !stillStale) continue;
    await processOrder(env, order);
  }
}

async function processOrder(env, order) {
  const stripeSessionId = order.stripeSessionId;
  const email = order.customerEmail;
  const isMini = order.payload.schema === "starchart13-mini-reading";

  try {
    order = await setStatus(env, order, STATUS.GENERATING, { attempts: order.attempts + 1 });

    let interpretation = null;
    let interpretationError = null;
    // One retry covers a transient blip (rate limit, brief outage); a persistent
    // problem will still fail both attempts.
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        interpretation = isMini
          ? await generateMiniInterpretation(env, order.payload)
          : await generateInterpretation(env, order.payload);
        interpretationError = null;
        break;
      } catch (err) {
        interpretationError = err;
        console.error(`AI interpretation attempt ${attempt} failed:`, err.message);
        if (attempt < 2) await sleep(1500);
      }
    }

    if (!interpretation) {
      // Never ship a PDF full of placeholder text — hold the order instead. The customer
      // gets a holding email saying their reading is being finished personally (not
      // silence, not a broken PDF), and the owner gets alerted on every channel
      // available so this gets caught and fixed instead of discovered by a customer.
      console.error("AI interpretation failed twice — holding order instead of sending placeholder PDF:", interpretationError?.message);
      await sendHoldingEmail(env, {
        idempotencyKey: `sc13-hold-${order.orderId}-a${order.attempts}`,
        toEmail: email,
        customerName: order.payload.customer?.name,
        orderRef: stripeSessionId,
        productName: order.payload.product?.name,
      });
      await alertOwner(env, {
        orderRef: stripeSessionId,
        email,
        error: `AI interpretation failed twice — reading HELD, customer was sent a holding email instead of a PDF. Underlying error: ${interpretationError?.message}`,
      });
      await setStatus(env, order, STATUS.FAILED, { lastError: `AI interpretation failed: ${interpretationError?.message}` });
      return;
    }

    const pdfBytes = isMini
      ? await buildMiniReadingPdf(order.payload, interpretation)
      : await buildReadingPdf(order.payload, interpretation);
    order = await setStatus(env, order, STATUS.GENERATED);

    order = await setStatus(env, order, STATUS.EMAILING);
    const sendResult = await sendReadingEmail(env, {
      // Same order + same attempt number = same key, so two overlapping sweeps can't
      // both deliver. An admin resend bumps the attempt count, so it still goes out.
      idempotencyKey: `sc13-reading-${order.orderId}-a${order.attempts}`,
      toEmail: email,
      customerName: order.payload.customer?.name,
      pdfBytes,
      orderRef: stripeSessionId,
      productName: order.payload.product?.name,
      filename: isMini ? "Lilith-and-Eve-Placement-Reading.pdf" : "Lilith-and-Eve-Astrology-Detailed-Reading.pdf",
    });

    if (sendResult?.duplicateBlocked) {
      // A parallel run already delivered (or is delivering) this exact attempt. Don't
      // overwrite its result; only finish the record if it's still unfinished.
      await sleep(3000);
      const fresh = await getOrder(env, order.orderId);
      if (fresh && fresh.status !== STATUS.FULFILLED) {
        await setStatus(env, fresh, STATUS.FULFILLED, {
          lastError: null,
          interpretation: fresh.interpretation || interpretation,
          note: "Duplicate send blocked by Resend; delivered by a parallel run.",
        });
      }
      return;
    }

    // Save the actual written reading onto the order record -- this is the only place
    // that text ever existed outside the one-time email, so without this a completed
    // order's "results" would be unrecoverable the moment it was sent.
    await setStatus(env, order, STATUS.FULFILLED, { lastError: null, interpretation });
  } catch (err) {
    console.error("Order fulfillment failed", order.orderId, stripeSessionId, err.message);
    await setStatus(env, order, STATUS.FAILED, { lastError: err.message });
    await alertOwner(env, { orderRef: stripeSessionId, email, error: err.message });
  }
}
