/* Where each symbol sits on the wheel picture. The wheel is drawn by draw() in
   index.html with fixed proportions, so the same math gives the same spots here.
   If SC13_WHEEL_DEFAULTS, packAnglesOnRing() or the label positions in draw()
   ever change there, change them here too. Everything is a share of the picture's width. */
const S = { wheelSize: 0.34, planetDistanceSides: 0.101, planetDistanceTopBottom: 0.09, planetSpacing: 10, planetDegreeSize: 0.0275, planetDegreeGap: 0.008, ascMcLabelGap: 0.047 };
// how far a crowded symbol may slide: 28 now, 10 in wheel pictures made before orders carried wheelShift
export const WHEEL_SHIFT = 28;
const OLD_WHEEL_SHIFT = 10;
const mod = (x) => ((x % 360) + 360) % 360;

function packAnglesOnRing(cwAngles, minSepDeg, maxDriftDeg, forbiddenZones) {
  const n = cwAngles.length;
  if (n <= 1) return cwAngles.slice();
  const orig = cwAngles.map(mod);
  const a = [orig[0]];
  for (let i = 1; i < n; i++) {
    let v = orig[i];
    while (v < a[i - 1]) v += 360;
    a.push(v);
  }
  for (let pass = 0; pass < 80; pass++) {
    for (let i = 1; i < n; i++) {
      const gap = a[i] - a[i - 1];
      if (gap < minSepDeg) {
        const push = (minSepDeg - gap) / 2;
        a[i - 1] -= push;
        a[i] += push;
      }
    }
    const wrapGap = a[0] + 360 - a[n - 1];
    if (wrapGap < minSepDeg) {
      const push = (minSepDeg - wrapGap) / 2;
      a[0] += push;
      a[n - 1] -= push;
    }
    for (let i = 0; i < n; i++) {
      for (const fz of forbiddenZones) {
        let rel = mod(a[i] - fz.center);
        if (rel > 180) rel -= 360;
        if (Math.abs(rel) < fz.halfWidth) a[i] += (rel >= 0 ? 1 : -1) * (fz.halfWidth - Math.abs(rel));
      }
    }
    for (let i = 0; i < n; i++) {
      let target = orig[i];
      while (target < a[i] - 180) target += 360;
      while (target > a[i] + 180) target -= 360;
      const drift = a[i] - target;
      if (drift > maxDriftDeg) a[i] = target + maxDriftDeg;
      if (drift < -maxDriftDeg) a[i] = target - maxDriftDeg;
      a[i] += (target - a[i]) * 0.025;
    }
  }
  return a.map(mod);
}

const cwFrom = (asc) => (p) => mod(p.longitude - asc.longitude);

/** Every symbol with its true place (cw) and where it is drawn after crowded ones are nudged apart (disp). */
export function symbolSpots(points, asc, mc, shift = WHEEL_SHIFT) {
  const cwOf = cwFrom(asc);
  const sorted = points.filter((p) => !["Ascendant", "MC", "IC"].includes(p.key)).sort((a, b) => cwOf(a) - cwOf(b));
  const packed = packAnglesOnRing(sorted.map(cwOf), S.planetSpacing, shift, [{ center: 0, halfWidth: 14 }, { center: cwOf(mc), halfWidth: 14 }]);
  return sorted.map((p, i) => ({ p, cw: cwOf(p), disp: packed[i] }));
}

/** [{ key, name, side (-1 left, 1 right), x, y }]: the outside edge of each symbol and its degree. */
export function wheelTargets(points, shift = OLD_WHEEL_SHIFT) {
  const asc = points.find((p) => p.key === "Ascendant");
  const mc = points.find((p) => p.key === "MC");
  if (!asc || !mc) return [];
  const angle = (cw) => Math.PI - (cw * Math.PI) / 180;
  const cwOf = cwFrom(asc);
  const out = symbolSpots(points, asc, mc, shift).map(({ p, disp }) => {
    const c = Math.cos(angle(disp));
    const s = Math.sin(angle(disp));
    const x = 0.5 + c * (S.wheelSize + S.planetDistanceSides);
    const y = 0.5 + s * (S.wheelSize + S.planetDistanceTopBottom);
    const text = (`${Number(p.trueSky?.degree || 0).toFixed(0)}`.length * 0.56 + 0.4 + (p.retrograde ? 1 : 0)) * S.planetDegreeSize;
    const dx = x + c * (0.028 + S.planetDegreeGap);
    const dy = y + s * (0.028 + S.planetDegreeGap);
    const side = c >= 0 ? 1 : -1;
    // the degree is printed past the symbol; near the picture's edge it is pinned to the edge
    const far = side > 0 ? (dx > 0.955 ? 0.992 : dx + text) : dx < 0.045 ? 0.008 : dx - text;
    const tip = side > 0 ? Math.max(far, x + 0.034) : Math.min(far, x - 0.034);
    return { key: p.key, name: p.name, side, x: tip + side * 0.006, y: dy };
  });
  out.push({ key: "Ascendant", name: asc.name, side: -1, x: 0.01, y: 0.482 });
  const m = angle(cwOf(mc));
  const r = S.wheelSize + S.ascMcLabelGap;
  const side = Math.cos(m) >= 0 ? 1 : -1;
  out.push({ key: "MC", name: mc.name, side, x: 0.5 + Math.cos(m) * r + side * 0.055, y: 0.5 + Math.sin(m) * r });
  return out;
}
