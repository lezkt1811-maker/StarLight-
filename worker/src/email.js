import { fetchWithTimeout } from "./http.js";

const RESEND_TIMEOUT_MS = 30000;

export async function sendReadingEmail(env, { toEmail, customerName, pdfBytes, orderRef, productName, filename, idempotencyKey }) {
  const pdfBase64 = bytesToBase64(pdfBytes);
  const product = productName || "Star Chart 13 Detailed Reading";
  const attachmentName = filename || "Lilith-and-Eve-Astrology-Detailed-Reading.pdf";
  const resp = await fetchWithTimeout("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      // Resend refuses to send a second email with the same key (24-hour window), so
      // two overlapping sweeps or a retried attempt can never double-send the same delivery.
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL || "Star Chart 13 <readings@starchart13.com>",
      to: [toEmail],
      bcc: env.CONTACT_EMAIL ? [env.CONTACT_EMAIL] : undefined,
      // Replies go to a real inbox the owner reads.
      reply_to: env.CONTACT_EMAIL || undefined,
      subject: "Your Star Chart 13 reading is ready",
      // A plain-text part plus a real, readable body: mail filters (Yahoo, Gmail) are
      // much more likely to junk a one-line HTML-only message with an attachment.
      text: readingEmailText({ customerName, product, orderRef, attachmentName, contact: env.CONTACT_EMAIL }),
      html: readingEmailHtml({ customerName, product, orderRef, attachmentName, contact: env.CONTACT_EMAIL }),
      attachments: [
        {
          filename: attachmentName,
          content: pdfBase64,
        },
      ],
    }),
  }, RESEND_TIMEOUT_MS);
  if (!resp.ok) {
    const text = await resp.text();
    if (isIdempotencyRejection(resp.status, text, idempotencyKey)) {
      // Resend already has (or is sending) an email under this key -- that's the
      // duplicate guard working, not a failed delivery.
      console.log(JSON.stringify({ email: "duplicate_send_blocked", idempotencyKey, status: resp.status }));
      return { duplicateBlocked: true };
    }
    throw new Error(`Resend API error ${resp.status}: ${text}`);
  }
  return { duplicateBlocked: false };
}

/* Sent to the customer instead of a reading when the AI-written interpretation fails --
   never ship a PDF full of placeholder text. Keeps the customer informed (and bcc'd to
   the owner as a record) while the owner finishes the order manually. */
export async function sendHoldingEmail(env, { toEmail, customerName, orderRef, productName, idempotencyKey }) {
  const product = productName || "Star Chart 13 reading";
  const resp = await fetchWithTimeout("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      // Resend refuses to send a second email with the same key (24-hour window), so
      // two overlapping sweeps or a retried attempt can never double-send the same delivery.
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL || "Star Chart 13 <readings@starchart13.com>",
      to: [toEmail],
      bcc: env.CONTACT_EMAIL ? [env.CONTACT_EMAIL] : undefined,
      subject: `Your ${product} is being personally finished`,
      html:
        `<p>Hi ${escapeHtml(customerName || "there")},</p>` +
        `<p>Thank you for your ${escapeHtml(product)} purchase. Your chart data came through perfectly, but our ` +
        `automatic writing step hit a snag, so rather than send you an incomplete reading, we're finishing yours ` +
        `personally. You'll receive your complete PDF by email shortly.</p>` +
        `<p style="color:#888;font-size:12px;">Order reference: ${escapeHtml(orderRef || "")}</p>` +
        `<p>✨ Star Chart 13</p>`,
    }),
  }, RESEND_TIMEOUT_MS);
  if (!resp.ok) {
    const text = await resp.text();
    if (isIdempotencyRejection(resp.status, text, idempotencyKey)) {
      // Resend already has (or is sending) an email under this key -- that's the
      // duplicate guard working, not a failed delivery.
      console.log(JSON.stringify({ email: "duplicate_send_blocked", idempotencyKey, status: resp.status }));
      return { duplicateBlocked: true };
    }
    throw new Error(`Resend API error ${resp.status}: ${text}`);
  }
  return { duplicateBlocked: false };
}

/* Safety net: if anything upstream fails, the site owner gets emailed instead of the
   customer silently receiving nothing after paying $25. */
export async function notifyOwner(env, { orderRef, email, error }) {
  if (!env.CONTACT_EMAIL || !env.RESEND_API_KEY) {
    console.error("Cannot notify owner — CONTACT_EMAIL or RESEND_API_KEY missing", { orderRef, email, error });
    return;
  }
  try {
    await fetchWithTimeout("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.FROM_EMAIL || "Star Chart 13 <readings@starchart13.com>",
        to: [env.CONTACT_EMAIL],
        subject: `Star Chart 13 order needs manual fulfillment (${orderRef || "unknown order"})`,
        html:
          `<p>Automatic PDF delivery failed for a paid order.</p>` +
          `<p>Order: ${escapeHtml(orderRef || "unknown")}</p>` +
          `<p>Customer email: ${escapeHtml(email || "unknown")}</p>` +
          `<p>Error: ${escapeHtml(error || "unknown")}</p>` +
          `<p>Please follow up and send the customer their reading manually.</p>`,
      }),
    }, RESEND_TIMEOUT_MS);
  } catch (e) {
    console.error("Failed to notify owner of fulfillment failure", e.message);
  }
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

/* Resend answers 409 when an Idempotency-Key is reused: "invalid_idempotent_request"
   (same key, different body -- e.g. a parallel run wrote slightly different text) or
   "concurrent_idempotent_requests" (same key still in flight). */
function isIdempotencyRejection(status, text, idempotencyKey) {
  return !!idempotencyKey && status === 409 && /idempoten/i.test(text || "");
}

function readingEmailText({ customerName, product, orderRef, attachmentName, contact }) {
  return [
    `Hi ${customerName || "there"},`,
    "",
    `Thank you for ordering your ${product} from Star Chart 13.`,
    "",
    `Your personalized reading is attached to this email as a PDF (${attachmentName}).`,
    "It's built from your birth chart using all 13 signs, including Ophiuchus, and 13 houses,",
    "based on where the planets really were in the sky when you were born.",
    "",
    "To read it, open the attachment. You can save it to your phone or computer and keep it.",
    "",
    contact
      ? `Questions, or the PDF won't open? Just reply to this email or write to ${contact}.`
      : "Questions, or the PDF won't open? Just reply to this email.",
    "",
    "Thank you for supporting Star Chart 13.",
    "Katy, Star Chart 13",
    "https://starchart13.com",
    "",
    orderRef ? `Order reference: ${orderRef}` : "",
    "You're receiving this because you bought a reading at starchart13.com.",
  ].join("\n");
}

function readingEmailHtml({ customerName, product, orderRef, attachmentName, contact }) {
  const name = escapeHtml(customerName || "there");
  const help = contact
    ? `Just reply to this email or write to <a href="mailto:${escapeHtml(contact)}" style="color:#7a3cff;">${escapeHtml(contact)}</a>.`
    : "Just reply to this email.";
  return (
    `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f4f2fa;">` +
    `<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#222;background:#ffffff;">` +
    `<p style="font-size:20px;font-weight:bold;color:#4b1fa8;margin:0 0 16px;">Star Chart 13</p>` +
    `<p>Hi ${name},</p>` +
    `<p>Thank you for ordering your ${escapeHtml(product)} from Star Chart 13.</p>` +
    `<p>Your personalized reading is attached to this email as a PDF (<b>${escapeHtml(attachmentName)}</b>). ` +
    `It's built from your birth chart using all 13 signs, including Ophiuchus, and 13 houses, ` +
    `based on where the planets really were in the sky when you were born.</p>` +
    `<p>To read it, open the attachment. You can save it to your phone or computer and keep it.</p>` +
    `<p>Questions, or the PDF won't open? ${help}</p>` +
    `<p>Thank you for supporting Star Chart 13.<br>Katy, Star Chart 13<br>` +
    `<a href="https://starchart13.com" style="color:#7a3cff;">starchart13.com</a></p>` +
    `<hr style="border:none;border-top:1px solid #ddd;margin:20px 0;">` +
    `<p style="color:#777;font-size:12px;">` +
    (orderRef ? `Order reference: ${escapeHtml(orderRef)}<br>` : "") +
    `You're receiving this because you bought a reading at starchart13.com.</p>` +
    `</div></body></html>`
  );
}
