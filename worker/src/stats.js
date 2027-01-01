/* Private visitor counter. Stores only daily totals -- never a name, email, birth
   detail, IP address or any other personal information -- under stat:YYYY-MM-DD.
   Read on the admin Reading Log page (bearer-token protected).

   KV writes are limited per day on Cloudflare's free plan and orders share that
   budget, so the counter stops writing once a day reaches DAILY_WRITE_CAP. Orders
   are never affected by it. Increments are read-modify-write, so two hits in the
   same instant can occasionally count as one; fine for a rough daily trend. */

export const STAT_EVENTS = ["visit", "chart", "offer_click", "buy", "free_chart", "paywall", "chart_credit", "sub_start"];
const DAILY_WRITE_CAP = 400;
const STAT_TTL_SECONDS = 60 * 60 * 24 * 400;

function dayKey(date = new Date()) {
  // Central time, so a "day" matches the owner's day rather than UTC.
  const d = new Date(date.toLocaleString("en-US", { timeZone: "America/Chicago" }));
  const p = (n) => String(n).padStart(2, "0");
  return `stat:${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function countEvent(env, event) {
  if (!STAT_EVENTS.includes(event)) return false;
  try {
    const key = dayKey();
    const raw = await env.ORDERS.get(key);
    const day = raw ? JSON.parse(raw) : {};
    const total = STAT_EVENTS.reduce((s, e) => s + (day[e] || 0), 0);
    if (total >= DAILY_WRITE_CAP) return false;
    day[event] = (day[event] || 0) + 1;
    await env.ORDERS.put(key, JSON.stringify(day), { expirationTtl: STAT_TTL_SECONDS });
    return true;
  } catch (e) {
    console.warn(JSON.stringify({ stats: "count_failed", error: String(e && e.message || e) }));
    return false;
  }
}

export async function readStats(env, days = 45) {
  const out = [];
  const now = Date.now();
  for (let i = 0; i < days; i++) {
    const key = dayKey(new Date(now - i * 86400000));
    if (out.length && out[out.length - 1].key === key) continue;
    const raw = await env.ORDERS.get(key);
    out.push({ key, date: key.slice(5), ...(raw ? JSON.parse(raw) : {}) });
  }
  return out;
}
