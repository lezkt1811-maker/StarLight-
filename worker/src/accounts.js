/* Accounts, the free-chart limit, $2.99 chart credits and the $9/month Unlimited plan.

   Pricing (owner's decision, Jan 2027):
     - 1 free chart per person, no sign-up for that first one.
     - After that: $2.99 per extra chart, or $9/month Unlimited (unlimited charts,
       up to READINGS_PER_MONTH full PDF readings a month, saved charts).
     - The $25 one-time Full Reading is unchanged.

   How a chart is "allowed": the browser still does all the astronomy math (this worker
   never sees birth data for a chart). Before drawing, the page sends only a one-way hash
   of the birth details ("key") to /chart/allow, and this worker decides from its own
   records whether that chart is free, paid for, or needs payment. The same key is always
   allowed again, so re-opening a chart someone already has never costs anything.

   Sign-in is a 6-digit code emailed through the same Resend account the readings use, so
   the visitor never has to leave the page (a magic link would open a different browser
   on many phones and lose the chart they were making).

   KV keys (all in the ORDERS namespace):
     user:<email>        account JSON
     uid:<id>            email, for Stripe's client_reference_id
     tok:<token>         email, a signed-in browser (TOKEN_TTL)
     code:<email>        {hash, tries, exp} pending sign-in code
     rl:<what>:<x>:<hr>  send-rate counters
     dev:<deviceId>      {keys:[...]} chart keys this browser got before signing in
     subidx:<subId>      email, so subscription webhooks find the account
     applied:<csId>      a Stripe checkout already credited (never credit twice)   */

import { fetchWithTimeout } from "./http.js";

export const READINGS_PER_MONTH = 10;
const TOKEN_TTL = 60 * 60 * 24 * 180;
const CODE_TTL_MS = 15 * 60 * 1000;
const CODE_MAX_TRIES = 5;
const SENDS_PER_EMAIL_PER_HOUR = 5;
const SENDS_PER_IP_PER_HOUR = 20;
const MAX_KEYS = 300;
const MAX_SAVED = 50;
const ACTIVE_SUB = ["active", "trialing", "past_due"];

const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,189}\.[^@\s]{2,}$/;
const KEY_RE = /^[a-f0-9]{16,64}$/;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

export function normEmail(e) {
  return String(e || "").trim().toLowerCase();
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomHex(n) {
  return hex(crypto.getRandomValues(new Uint8Array(n)));
}
async function sha256(s) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))));
}
function hourStamp() {
  return Math.floor(Date.now() / 3600000);
}

function ownerEmails(env) {
  return String(env.OWNER_EMAILS || env.CONTACT_EMAIL || "")
    .split(",")
    .map(normEmail)
    .filter(Boolean);
}

export async function getUser(env, email) {
  const raw = await env.ORDERS.get(`user:${normEmail(email)}`);
  return raw ? JSON.parse(raw) : null;
}

async function putUser(env, user) {
  user.updatedAt = new Date().toISOString();
  await env.ORDERS.put(`user:${user.email}`, JSON.stringify(user));
}

async function getOrCreateUser(env, email) {
  email = normEmail(email);
  let user = await getUser(env, email);
  if (user) return user;
  user = {
    id: crypto.randomUUID().replace(/-/g, ""),
    email,
    createdAt: new Date().toISOString(),
    freeUsed: false,
    credits: 0,
    keys: [],
    saved: [],
    sub: null,
    readings: { month: "", n: 0 },
    purchases: [],
  };
  await putUser(env, user);
  await env.ORDERS.put(`uid:${user.id}`, email);
  return user;
}

export function isUnlimited(env, user) {
  if (!user) return false;
  if (ownerEmails(env).includes(user.email)) return true;
  return !!(user.sub && ACTIVE_SUB.includes(user.sub.status));
}

function monthNow() {
  return new Date().toISOString().slice(0, 7);
}

export function summary(env, user) {
  if (!user) return null;
  const month = monthNow();
  const used = user.readings && user.readings.month === month ? user.readings.n : 0;
  return {
    email: user.email,
    unlimited: isUnlimited(env, user),
    owner: ownerEmails(env).includes(user.email),
    subStatus: user.sub ? user.sub.status : null,
    credits: user.credits || 0,
    freeUsed: !!user.freeUsed,
    readingsLeft: isUnlimited(env, user) ? Math.max(0, READINGS_PER_MONTH - used) : 0,
    saved: user.saved || [],
    id: user.id,
  };
}

export async function userFromToken(env, token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const email = await env.ORDERS.get(`tok:${token}`);
  return email ? getUser(env, email) : null;
}

async function bump(env, key) {
  const n = parseInt((await env.ORDERS.get(key)) || "0", 10) + 1;
  await env.ORDERS.put(key, String(n), { expirationTtl: 7200 });
  return n;
}

/* POST /acct/code {email} -- emails a 6-digit sign-in code. Always answers ok (never
   reveals whether an account exists), except for a malformed email or too many sends. */
export async function requestCode(env, body, ip) {
  const email = normEmail(body.email);
  if (!EMAIL_RE.test(email)) return [400, { error: "Please enter a valid email address." }];
  const hr = hourStamp();
  if ((await bump(env, `rl:e:${await sha256(email)}:${hr}`)) > SENDS_PER_EMAIL_PER_HOUR ||
      (ip && (await bump(env, `rl:ip:${await sha256(ip)}:${hr}`)) > SENDS_PER_IP_PER_HOUR)) {
    return [429, { error: "Too many codes requested. Please wait a bit and try again." }];
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  await env.ORDERS.put(`code:${email}`, JSON.stringify({ hash: await sha256(email + ":" + code), tries: 0, exp: Date.now() + CODE_TTL_MS }), { expirationTtl: 1800 });
  await sendCodeEmail(env, email, code);
  return [200, { ok: true }];
}

/* POST /acct/verify {email, code, deviceId} -> {token, account}. A browser that already
   used its free chart before signing in passes that on to the account, so signing up with
   a fresh email doesn't hand out a second free chart. */
export async function verifyCode(env, body) {
  const email = normEmail(body.email);
  const code = String(body.code || "").replace(/\D/g, "");
  const raw = await env.ORDERS.get(`code:${email}`);
  if (!raw) return [400, { error: "That code has expired. Tap \"Send a new code\"." }];
  const rec = JSON.parse(raw);
  if (Date.now() > rec.exp || rec.tries >= CODE_MAX_TRIES) {
    await env.ORDERS.delete(`code:${email}`);
    return [400, { error: "That code has expired. Tap \"Send a new code\"." }];
  }
  if (rec.hash !== (await sha256(email + ":" + code))) {
    rec.tries++;
    await env.ORDERS.put(`code:${email}`, JSON.stringify(rec), { expirationTtl: 1800 });
    return [400, { error: "That code doesn't match. Check the email and try again." }];
  }
  await env.ORDERS.delete(`code:${email}`);
  const user = await getOrCreateUser(env, email);
  const dev = await getDevice(env, body.deviceId);
  if (dev && dev.keys.length) {
    user.freeUsed = true;
    user.keys = mergeKeys(user.keys, dev.keys);
    await putUser(env, user);
  }
  const token = randomHex(32);
  await env.ORDERS.put(`tok:${token}`, email, { expirationTtl: TOKEN_TTL });
  return [200, { token, account: summary(env, user) }];
}

export async function signOut(env, body) {
  if (body.token && /^[a-f0-9]{64}$/.test(body.token)) await env.ORDERS.delete(`tok:${body.token}`);
  return [200, { ok: true }];
}

export async function me(env, body) {
  const user = await userFromToken(env, body.token);
  if (!user) return [401, { error: "signed_out" }];
  return [200, { account: summary(env, user) }];
}

async function getDevice(env, deviceId) {
  if (!deviceId || !ID_RE.test(deviceId)) return null;
  const raw = await env.ORDERS.get(`dev:${deviceId}`);
  return raw ? JSON.parse(raw) : { keys: [], isNew: true };
}

function mergeKeys(a, b) {
  const out = [...(a || [])];
  for (const k of b || []) if (!out.includes(k)) out.push(k);
  return out.slice(-MAX_KEYS);
}

/* POST /chart/allow {key, deviceId, token?}
   -> 200 {ok:true, via:"again"|"free"|"unlimited"|"credit", account?}
   -> 402 {need:"signin"} (used the free chart, not signed in)
   -> 402 {need:"pay", account} (signed in, nothing left) */
export async function allowChart(env, body) {
  const key = String(body.key || "");
  if (!KEY_RE.test(key)) return [400, { error: "bad key" }];
  const user = await userFromToken(env, body.token);
  const dev = await getDevice(env, body.deviceId);

  if (user) {
    const unlimited = isUnlimited(env, user);
    if ((user.keys || []).includes(key)) return [200, { ok: true, via: "again", account: summary(env, user) }];
    let via = null;
    if (unlimited) via = "unlimited";
    else if (!user.freeUsed && !(dev && dev.keys.length)) { user.freeUsed = true; via = "free"; }
    else if ((user.credits || 0) > 0) { user.credits -= 1; via = "credit"; }
    if (!via) return [402, { need: "pay", account: summary(env, user) }];
    user.keys = mergeKeys(user.keys, [key]);
    await putUser(env, user);
    if (dev) await env.ORDERS.put(`dev:${body.deviceId}`, JSON.stringify({ keys: mergeKeys(dev.keys, [key]).slice(-20) }));
    return [200, { ok: true, via, account: summary(env, user) }];
  }

  if (!dev) return [400, { error: "bad device" }];
  if (dev.keys.includes(key)) return [200, { ok: true, via: "again" }];
  if (dev.keys.length === 0) {
    await env.ORDERS.put(`dev:${body.deviceId}`, JSON.stringify({ keys: [key] }));
    return [200, { ok: true, via: "free" }];
  }
  return [402, { need: "signin" }];
}

/* POST /acct/save {token, chart} -- Unlimited members can keep charts to reopen later. */
export async function saveChart(env, body) {
  const user = await userFromToken(env, body.token);
  if (!user) return [401, { error: "signed_out" }];
  if (!isUnlimited(env, user)) return [403, { error: "Saving charts is part of Unlimited." }];
  const c = body.chart || {};
  const clean = {
    id: randomHex(6),
    name: String(c.name || "").slice(0, 60),
    date: /^\d{4}-\d{2}-\d{2}$/.test(c.date) ? c.date : "",
    time: /^\d{2}:\d{2}$/.test(c.time) ? c.time : "",
    noTime: !!c.noTime,
    city: String(c.city || "").slice(0, 120),
    lat: Number(c.lat),
    lon: Number(c.lon),
    tz: String(c.tz || "").slice(0, 60),
  };
  if (!clean.date || !Number.isFinite(clean.lat) || !Number.isFinite(clean.lon) || !clean.tz) return [400, { error: "Make the chart first, then save it." }];
  user.saved = [clean, ...(user.saved || []).filter((s) => !(s.date === clean.date && s.time === clean.time && s.city === clean.city && s.name === clean.name))].slice(0, MAX_SAVED);
  await putUser(env, user);
  return [200, { account: summary(env, user) }];
}

export async function deleteSaved(env, body) {
  const user = await userFromToken(env, body.token);
  if (!user) return [401, { error: "signed_out" }];
  user.saved = (user.saved || []).filter((s) => s.id !== body.id);
  await putUser(env, user);
  return [200, { account: summary(env, user) }];
}

/* A full reading included with Unlimited. Returns the account email to deliver to, or an
   error for the page to show. Counts against the monthly allowance. */
export async function useIncludedReading(env, token) {
  const user = await userFromToken(env, token);
  if (!user || !isUnlimited(env, user)) return { error: null };
  const month = monthNow();
  if (!user.readings || user.readings.month !== month) user.readings = { month, n: 0 };
  if (user.readings.n >= READINGS_PER_MONTH && !ownerEmails(env).includes(user.email)) {
    return { error: `You've used all ${READINGS_PER_MONTH} readings included this month. They reset on the 1st, or you can buy this one for $25.`, limit: true };
  }
  user.readings.n += 1;
  await putUser(env, user);
  return { email: user.email };
}

/* ---- Stripe ---------------------------------------------------------------- */

export function isAccountCheckout(env, session) {
  const links = [env.CHART_PAYMENT_LINK, env.SUB_PAYMENT_LINK].filter(Boolean);
  return !!(session && session.payment_link && links.includes(session.payment_link));
}

/* checkout.session.completed for the $2.99 chart link or the $9/month link. Returns an
   outcome code. Throws only on KV trouble (-> 500 -> Stripe retries). */
export async function applyAccountCheckout(env, session) {
  if (await env.ORDERS.get(`applied:${session.id}`)) return "already_applied";
  const isSub = session.payment_link === env.SUB_PAYMENT_LINK;
  if (!isSub && session.payment_status !== "paid") return "not_paid_yet";

  let email = null;
  const ref = session.client_reference_id;
  if (ref && ID_RE.test(ref)) email = await env.ORDERS.get(`uid:${ref}`);
  if (!email) email = normEmail(session.customer_details?.email || session.customer_email);
  if (!email) return "no_account";
  const user = await getOrCreateUser(env, email);

  if (isSub) {
    user.sub = { id: session.subscription || null, customer: session.customer || null, status: "active", since: new Date().toISOString() };
    if (session.subscription) await env.ORDERS.put(`subidx:${session.subscription}`, user.email);
  } else {
    user.credits = (user.credits || 0) + 1;
  }
  user.purchases = [...(user.purchases || []), { cs: session.id, kind: isSub ? "sub" : "chart", at: new Date().toISOString() }].slice(-100);
  await putUser(env, user);
  await env.ORDERS.put(`applied:${session.id}`, "1", { expirationTtl: 60 * 60 * 24 * 30 });
  return isSub ? "subscription_started" : "chart_credit_added";
}

/* customer.subscription.updated / .deleted -- keeps the plan status in step with Stripe
   (renewals, failed payments, cancellations from the customer portal). */
export async function applySubscriptionEvent(env, event) {
  const sub = event.data?.object || {};
  if (!sub.id) return "no_subscription";
  const email = await env.ORDERS.get(`subidx:${sub.id}`);
  if (!email) return "subscription_not_ours";
  const user = await getUser(env, email);
  if (!user) return "subscription_not_ours";
  const status = event.type === "customer.subscription.deleted" ? "canceled" : String(sub.status || "");
  const periodEnd = sub.current_period_end || sub.items?.data?.[0]?.current_period_end || null;
  user.sub = { ...(user.sub || {}), id: sub.id, customer: sub.customer || user.sub?.customer || null, status, periodEnd, cancelAtPeriodEnd: !!sub.cancel_at_period_end };
  await putUser(env, user);
  return "subscription_" + status;
}

/* ---- email ----------------------------------------------------------------- */

async function sendCodeEmail(env, email, code) {
  const text = [
    `Your Star Chart 13 sign-in code is: ${code}`,
    "",
    "Type it on starchart13.com to keep making charts. It works for 15 minutes.",
    "",
    "If you didn't ask for this, you can ignore this email.",
    "",
    "Star Chart 13 - starchart13.com",
  ].join("\n");
  const html = `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#111">
<p>Your Star Chart 13 sign-in code is:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:10px 0">${code}</p>
<p>Type it on starchart13.com to keep making charts. It works for 15 minutes.</p>
<p style="color:#666;font-size:13px">If you didn't ask for this, you can ignore this email.<br>Star Chart 13 &middot; starchart13.com</p></div>`;
  const resp = await fetchWithTimeout("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.FROM_EMAIL || "Star Chart 13 <readings@starchart13.com>",
      to: [email],
      reply_to: env.CONTACT_EMAIL || undefined,
      subject: `${code} is your Star Chart 13 code`,
      text,
      html,
    }),
  }, 20000);
  if (!resp.ok) throw new Error(`Resend API error ${resp.status}`);
}

/* For the admin log: a few totals, no personal details. */
export async function accountTotals(env) {
  let users = 0, unlimited = 0, credits = 0, purchases = 0, cursor;
  while (true) {
    const page = await env.ORDERS.list({ prefix: "user:", cursor });
    for (const k of page.keys) {
      const raw = await env.ORDERS.get(k.name);
      if (!raw) continue;
      const u = JSON.parse(raw);
      users++;
      if (u.sub && ACTIVE_SUB.includes(u.sub.status)) unlimited++;
      credits += (u.purchases || []).filter((p) => p.kind === "chart").length;
      purchases += (u.purchases || []).length;
    }
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  return { users, unlimited, chartsBought: credits, purchases };
}
