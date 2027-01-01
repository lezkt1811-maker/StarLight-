// StarChart13 — Reading Sales & Referral Configuration
// This is the ONLY place these values should be edited.
// index.html and thank-you.html both load this file, so a change here updates both pages.
//
// After editing, commit this file directly on GitHub (see the setup instructions
// you were given alongside this file for exact steps).

const READING_SALES_CONFIG = {
  // PAUSE SWITCH: true = buy buttons show "Readings back soon" and no one can check out.
  // Set back to false once Claude API credits are added and the new API key is in Cloudflare.
  readingsPaused: false,

  price: 25,
  priceDisplay: "$25",

  // Stripe Payment Link for the $25 detailed reading purchase button.
  stripePaymentUrl: "https://buy.stripe.com/bJedRb8Yk78ycSsgWOgjC00",

  // After the 1 free chart: $2.99 per extra chart, or $9/month Unlimited (worker/src/accounts.js).
  chartPaymentUrl: "https://buy.stripe.com/8x28wR0rOakKf0AfSKgjC03",
  subscriptionPaymentUrl: "https://buy.stripe.com/6oUaEZ6Qc0Ka2dO4a2gjC04",
  // Stripe's customer page where Unlimited members cancel or change their card.
  subscriptionPortalUrl: "https://billing.stripe.com/p/login/bJedRb8Yk78ycSsgWOgjC00",

  // Base URL of the Cloudflare Worker (see /worker) that stores the chart data before
  // checkout and emails the finished PDF after Stripe confirms payment.
  fulfillmentApiBase: "https://starchart13-fulfillment.lezkt1811.workers.dev",

  // Your Cash App info — already filled in.
  cashAppCashtag: "$StarFort13",
  cashAppPaymentUrl: "https://cash.app/pay/link/au85j9vj",

  // Private form endpoint (Formspree) — configured.
  formEndpoint: "https://formspree.io/f/mqedqbqa",

  // Contact email — configured.
  contactEmail: "katythomas96@yahoo.com",

  // REPLACE this placeholder before going live:
  affiliateApplicationUrl: "REPLACE_WITH_AFFILIATE_APPLICATION_URL", // e.g. a Google Form link for promoter applications

  // Referral tracking settings — safe to leave as-is.
  referralStorageKey: "starchart13_referral",
  referralDurationDays: 30
};
