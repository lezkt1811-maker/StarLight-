/* Hand-rolled replacement for the `stripe` npm package's webhook signature check.
   Implements Stripe's documented scheme (https://docs.stripe.com/webhooks#verify-manually)
   using only the Web Crypto API, which every Cloudflare Worker has natively — no
   Node compatibility flags, no npm dependency, and it bundles to almost nothing.
   This is the ONLY thing we needed the stripe package for; everything else in this
   worker talks to Stripe/Anthropic/Resend over plain fetch(). */

export async function verifyStripeSignature(rawBody, signatureHeader, secret, toleranceSeconds = 300) {
  // A missing secret is a configuration problem on our side, not a bad request --
  // flagged separately so the webhook can answer 500 (Stripe keeps retrying) instead
  // of 400, and the log says exactly what to fix.
  if (!secret) {
    const err = new Error("STRIPE_WEBHOOK_SECRET is not configured on the worker");
    err.isConfigError = true;
    throw err;
  }
  if (!signatureHeader) throw new Error("Missing stripe-signature header");

  // Stripe can send several v1 signatures at once (e.g. while a signing secret is
  // being rolled), so every v1 value is collected and any one matching is accepted.
  let timestamp = null;
  const v1Signatures = [];
  signatureHeader.split(",").forEach((kv) => {
    const idx = kv.indexOf("=");
    if (idx === -1) return;
    const key = kv.slice(0, idx).trim();
    const value = kv.slice(idx + 1).trim();
    if (key === "t") timestamp = value;
    if (key === "v1" && value) v1Signatures.push(value); // v0 (legacy) is never accepted
  });

  if (!timestamp || !/^\d+$/.test(timestamp) || !v1Signatures.length) {
    throw new Error("Unable to extract a numeric timestamp and v1 signature from stripe-signature header");
  }

  const signedPayload = `${timestamp}.${rawBody}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload));
  const expectedHex = bufferToHex(sigBuffer);

  if (!v1Signatures.some((sig) => timingSafeEqualHex(expectedHex, sig))) {
    throw new Error("Signature mismatch — payload may have been tampered with, or the wrong signing secret is configured");
  }

  if (toleranceSeconds > 0) {
    const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (ageSeconds > toleranceSeconds) {
      throw new Error("Webhook timestamp is outside the allowed tolerance — possible replay");
    }
  }

  try {
    return JSON.parse(rawBody);
  } catch (e) {
    throw new Error("Webhook body is not valid JSON");
  }
}

function bufferToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
