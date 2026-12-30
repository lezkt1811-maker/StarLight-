/* The chart wheel drawn with real lines and shapes instead of a picture, so it stays
   sharp at any zoom. Every size, color and position copies draw() in index.html
   (W is the wheel picture's width there too); change them together. */
import { rgb } from "pdf-lib";
import { POINT_GLYPH, SIGN_GLYPH } from "./glyphs.js";
import { symbolSpots } from "./wheelmap.js";

// [sign, where it starts on the Sun's path, width] -- the IAU list in index.html
const SIGNS = [["Aries", 29.32], ["Taurus", 53.32], ["Gemini", 91.32], ["Cancer", 118.32], ["Leo", 139.32], ["Virgo", 174.32], ["Libra", 218.32], ["Scorpio", 241.32], ["Ophiuchus", 247.5], ["Sagittarius", 266.32], ["Capricorn", 300.32], ["Aquarius", 328.32], ["Pisces", 352.32]];
const HOUSE_WIDTH = [37, 25, 37, 27, 21, 35, 44, 23, 7, 18, 34, 28, 24];
const WHITE = rgb(1, 1, 1);
const BLACK = rgb(0, 0, 0);
const mod = (x) => ((x % 360) + 360) % 360;
const ca = (cw) => Math.PI - (cw * Math.PI) / 180;

/** Draws the wheel W wide with its top left corner at (x, top). Returns false when the chart has no Ascendant or Midheaven. */
export function drawBigWheel(page, { x, top, W, payload, font, colors }) {
  const points = payload.points || [];
  const asc = points.find((p) => p.key === "Ascendant");
  const mc = points.find((p) => p.key === "MC");
  if (!asc || !mc) return false;
  const k = W / 620; // line widths
  const c = W / 2;
  const RhO = W * 0.34;
  const RhI = RhO - W * 0.033;
  const RcI = RhI - W * 0.125;
  const at = (r, a) => [c + Math.cos(a) * r, c + Math.sin(a) * r];
  const line = (x1, y1, x2, y2, thickness, color, opacity = 1, dashArray) => page.drawLine({ start: { x: x + x1, y: top - y1 }, end: { x: x + x2, y: top - y2 }, thickness: thickness * k, color, opacity, dashArray });
  const circle = (r, thickness, opacity, fill) => page.drawEllipse({ x: x + c, y: top - c, xScale: r, yScale: r, color: fill, borderColor: WHITE, borderWidth: thickness * k, borderOpacity: opacity });
  const glyph = (path, gx, gy, size, color) => path && page.drawSvgPath(path, { x: x + gx, y: top - gy, scale: size / 100, color });
  const text = (s, tx, ty, size, color, align = "center") => {
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: x + tx - (align === "center" ? w / 2 : align === "right" ? w : 0), y: top - ty - size * 0.36, size, font, color });
  };

  // house ring
  let start = 0;
  HOUSE_WIDTH.forEach((wide, i) => {
    const color = colors.house[i];
    const [a1, a2] = [ca(start), ca(start + wide)];
    const [p1, p2, p3, p4] = [at(RhO, a1), at(RhO, a2), at(RhI, a2), at(RhI, a1)];
    page.drawSvgPath(`M${p1}A${RhO} ${RhO} 0 0 0 ${p2}L${p3}A${RhI} ${RhI} 0 0 1 ${p4}Z`, { x, y: top, color, opacity: 0.94 });
    start += wide;
  });
  start = 0;
  HOUSE_WIDTH.forEach((wide, i) => {
    const color = colors.house[i];
    line(...at(RhI, ca(start)), ...at(RhO, ca(start)), 1.4, BLACK, 0.85);
    const bright = 0.2126 * color.red + 0.7152 * color.green + 0.0722 * color.blue > 0.62;
    text(String(i + 1), ...at((RhO + RhI) / 2, ca(start + wide / 2)), W * 0.024, bright ? BLACK : WHITE);
    start += wide;
  });
  circle(RhO, 1.2, 0.35);
  circle(RhI, 1.2, 0.35);

  // sign ring, with a tick for every degree
  const signAngle = (lon) => ca(mod(lon - asc.longitude));
  for (let d = 0; d < 360; d++) {
    const [len, thick, op] = d % 30 === 0 ? [0.9, 1.5, 0.85] : d % 10 === 0 ? [0.62, 1, 0.65] : d % 5 === 0 ? [0.42, 0.8, 0.5] : [0.26, 0.5, 0.4];
    const a = signAngle(d);
    line(...at(RhI, a), ...at(RhI - W * 0.032 * len, a), thick, WHITE, op);
  }
  SIGNS.forEach(([name, lo], i) => {
    const wide = mod(SIGNS[(i + 1) % 13][1] - lo);
    line(...at(RcI, signAngle(lo)), ...at(RhI, signAngle(lo)), 1.6, WHITE, 0.6);
    glyph(SIGN_GLYPH[name], ...at((RhI + RcI) / 2, signAngle(lo + wide / 2)), W * 0.026, colors.sign[name]);
  });

  // horizon, rising arrow and Midheaven line
  line(c - RhO, c, c - RcI, c, 1.3, WHITE, 0.4);
  line(c + RcI, c, c + RhO, c, 1.3, WHITE, 0.4);
  line(c - RhO + W * 0.012, c - W * 0.008, c - RhO, c, 1.8, WHITE);
  line(c - RhO, c, c - RhO + W * 0.012, c + W * 0.008, 1.8, WHITE);
  const mA = signAngle(mc.longitude);
  line(...at(RcI, mA), ...at(RhO, mA), 1.1, WHITE, 0.45, [3 * k, 3 * k]);

  // aspects in the middle, tighter ones stronger
  circle(RcI, 1.2, 0.3, BLACK);
  const byName = new Map(points.map((p) => [p.name, p]));
  (payload.aspects || []).forEach((a) => {
    const [p, q] = [byName.get(a.point1), byName.get(a.point2)];
    if (!p || !q) return;
    const strength = Math.max(0.3, 1 - (Number(a.orb || 0) / 9) * 0.7);
    line(...at(RcI - 2 * k, signAngle(p.longitude)), ...at(RcI - 2 * k, signAngle(q.longitude)), 0.7 + strength * 0.55, colors.aspect[a.aspect] || WHITE, 0.45 + strength * 0.3);
  });

  // planets and points
  const big = W * 0.05;
  symbolSpots(points, asc, mc).forEach(({ p, cw, disp }) => {
    const color = colors.point[p.key] || WHITE;
    const [eA, dA] = [ca(cw), ca(disp)];
    const [ux, uy] = [Math.cos(dA), Math.sin(dA)];
    const [lx, ly] = [c + ux * (RhO + W * 0.101), c + uy * (RhO + W * 0.09)];
    const dot = at(RhI + (RhO - RhI) * 0.1, eA);
    const bend = at(RhO + W * 0.035, eA);
    const reach = W * (0.0625 * 0.44 + 0.004);
    line(...dot, ...bend, 1.4, color, 0.85);
    line(...bend, lx - ux * reach, ly - uy * reach, 1.4, color, 0.85);
    page.drawEllipse({ x: x + dot[0], y: top - dot[1], xScale: W * 0.005, yScale: W * 0.005, color });
    glyph(POINT_GLYPH[p.key], lx, ly, big, color);
    const size = W * 0.0275;
    const degrees = `${Number(p.trueSky.degree).toFixed(0)}\u00b0${p.retrograde ? " R" : ""}`;
    const dx = lx + ux * W * 0.036;
    const wide = font.widthOfTextAtSize(degrees, size);
    // beside the symbol as on the site; under it when the page edge leaves no room
    const fits = ux >= 0 ? dx + wide < W * 0.997 : dx - wide > W * 0.003;
    if (fits) text(degrees, dx, ly + uy * W * 0.036, size, color, ux >= 0 ? "left" : "right");
    else text(degrees, Math.max(wide / 2 + 2, Math.min(W - wide / 2 - 2, lx)), ly + W * 0.041, size, color);
  });

  // As and Mc
  const cap = W * 0.066;
  const aLx = c - RhO - W * 0.047;
  text("As", aLx, c - W * 0.018, cap, WHITE, "right");
  const degree = `${Math.floor(asc.trueSky.degree)}\u00b0`;
  text(degree, aLx, c + W * 0.031, W * 0.031, WHITE, "right");
  glyph(SIGN_GLYPH[asc.trueSky.constellation], aLx - font.widthOfTextAtSize(degree, W * 0.031) - W * 0.022, c + W * 0.031, W * 0.026, WHITE);
  text("Mc", ...at(RhO + W * 0.047, mA), cap, WHITE);
  text(`${Math.floor(mc.trueSky.degree + 1e-6)}\u00b0`, ...at(RhO + W * 0.1, mA), W * 0.0345, rgb(0.8, 0.8, 0.8));
  text("STARCHART13.COM", c, W * 1.02, W * 0.024, rgb(0.133, 0.827, 0.933));
  return true;
}
