import { PDFDocument, PDFName, PDFNull, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { SANS_REGULAR_TTF_BASE64, SANS_BOLD_TTF_BASE64 } from "./fonts.js";
import { deriveChartFacts, describeOccupants, describeStelliums } from "./facts.js";
import { LOGO_BADGE_PNG_BASE64 } from "./logo.js";
import { aspectMeaning } from "./aspectmeaning.js";
import { COVER_LOGO_JPG_BASE64 } from "./coverlogo.js";
import { POINT_GLYPH, SIGN_GLYPH } from "./glyphs.js";
import { wheelTargets } from "./wheelmap.js";
import { drawBigWheel } from "./bigwheel.js";

const PAGE_SIZE = [420, 860]; // phone-shaped portrait page (about the shape of a phone screen): type reads large with no side-scrolling
const MARGIN = 36; // side and bottom margin
const TOP_MARGIN = 58; // room for the running header (section name) above the content
// Dark purple page, not white-with-black-text -- matches the live site's own
// cosmic dark theme (body background #070B14, violet/magenta gradient accents)
// instead of reading like a plain printout.
const PAGE_BG = rgb(0.08, 0.035, 0.145); // deeper, darker purple (~#15092A)
const CARD_BG = rgb(0.105, 0.048, 0.18); // section card panel, between the page and BOX_BG
const BOX_BG = rgb(0.125, 0.058, 0.205); // lighter purple panel fill for the cover info box, still deeper than before
const ACCENT = rgb(0.69, 0.149, 1.0); // bright violet (site brand #B026FF) — heading/title text
const MAGENTA = rgb(1.0, 0.18, 0.82); // vivid pink (site brand #FF2ED1) — rules, underlines, top band
const INK = rgb(0.97, 0.97, 0.99); // near-white body text
const MUTED = rgb(0.82, 0.79, 0.92); // light lavender for secondary/table text -- brightened for contrast
const RULE_LIGHT = rgb(0.5, 0.32, 0.68); // mid-violet border, visible against the dark page/box fill
const GOLD_BRIGHT = rgb(1.0, 0.84, 0.25); // bright metallic gold — border stars/sparkles
const GOLD_SOFT = rgb(0.86, 0.68, 0.32); // deeper champagne gold — border stars/sparkles, alternates with GOLD_BRIGHT
const HIGHLIGHT = rgb(1.0, 0.82, 0.45); // warm gold — bolded in-text keywords, echoes the star border
const RX_RED = rgb(1, 0, 0); // retrograde marker -- true red, like Venus and house 3

/* Same per-planet/point color key the live site uses for the chart wheel, the
   placements table, and the aspects list (PLANET_COLOR in index.html) -- kept
   in sync by eye since the two codebases don't share this constant. Keyed by
   the chart engine's internal point key (payload.points[].key), e.g.
   "NorthNode", not the human-readable display name. */
const PLANET_COLOR = {
  Sun: rgb(1, 0.902, 0),
  Moon: rgb(0.302, 0.580, 1),
  Mercury: rgb(1, 0.169, 0.839),
  Venus: rgb(1, 0, 0),
  Mars: rgb(1, 0.478, 0),
  Jupiter: rgb(0, 1, 0),
  Saturn: rgb(0.702, 0.533, 1),
  Uranus: rgb(0, 0.898, 1),
  Neptune: rgb(0.302, 0.580, 1),
  Pluto: rgb(1, 0.169, 0.839),
  NorthNode: rgb(0, 1, 0),
  SouthNode: rgb(1, 0, 0),
  Chiron: rgb(1, 0.902, 0),
  Ascendant: rgb(1, 1, 1),
  MC: rgb(1, 1, 1),
  IC: rgb(1, 1, 1),
  BlackMoonLilith: rgb(0.541, 0.169, 0.886),
  Eve: rgb(1, 0.561, 0.671),
  PartOfFortune: rgb(1, 0.843, 0),
  PartOfSpirit: rgb(0.690, 0.769, 1),
};

/* Same per-sign/constellation color key the live site uses (SIGN_COLOR_MAP in
   index.html, built off the IAU 13-constellation list) -- keyed by sign/
   constellation name as it appears in payload.points[].trueSky.constellation
   and .tropical.sign (e.g. "Ophiuchus", "Scorpio"). */
const SIGN_COLOR = {
  Aries: rgb(1, 0, 0),
  Taurus: rgb(1, 0.333, 0),
  Gemini: rgb(1, 0.667, 0),
  Cancer: rgb(1, 0.867, 0),
  Leo: rgb(0.667, 1, 0),
  Virgo: rgb(0, 1, 0.267),
  Libra: rgb(0, 1, 0.667),
  Scorpio: rgb(0, 0.867, 1),
  Ophiuchus: rgb(0, 0.533, 1),
  Sagittarius: rgb(0.267, 0.533, 1),
  Capricorn: rgb(0.4, 0, 1),
  Aquarius: rgb(0.667, 0, 1),
  Pisces: rgb(1, 0, 0.667),
};

/* Same per-aspect color key the live site uses (ASPECTS in index.html).
   Quincunx has no site-defined color (the site's own ASPECTS array doesn't
   include it either) so it falls back to HIGHLIGHT. */
const ASPECT_COLOR = {
  Conjunction: rgb(1, 0.169, 0.839),
  Opposition: rgb(1, 0.169, 0.839),
  Trine: rgb(0, 0.898, 1),
  Square: rgb(0, 1, 0.533),
  Sextile: rgb(1, 0.902, 0),
};

/* Keeps every colored word readable on the dark page: a color whose contrast
   against the card background is under 4.5:1 is lightened toward white just
   enough to reach it, so it keeps its hue (same color family as the site). */
function luminance(c) {
  const ch = (v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * ch(c.red) + 0.7152 * ch(c.green) + 0.0722 * ch(c.blue);
}
const contrastCache = new Map();
function readable(c) {
  const key = `${c.red},${c.green},${c.blue}`;
  if (contrastCache.has(key)) return contrastCache.get(key);
  const bg = luminance(CARD_BG);
  let out = c;
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const m = rgb(c.red + (1 - c.red) * t, c.green + (1 - c.green) * t, c.blue + (1 - c.blue) * t);
    if ((luminance(m) + 0.05) / (bg + 0.05) >= 4.5) {
      out = m;
      break;
    }
  }
  contrastCache.set(key, out);
  return out;
}
function colorForPoint(key) {
  return readable(PLANET_COLOR[key] || INK);
}
/* The 13 house colors on the chart wheel's outer ring (HCOL in index.html), house 1 first. */
const HOUSE_COLOR = [
  rgb(1, 0.169, 0.839), // 1
  rgb(1, 0.478, 0), // 2
  rgb(1, 0, 0), // 3
  rgb(0, 1, 0), // 4
  rgb(0, 0.357, 1), // 5
  rgb(0.486, 0.302, 1), // 6
  rgb(1, 0.902, 0), // 7
  rgb(1, 0.478, 0), // 8
  rgb(1, 0, 0), // 9
  rgb(0, 1, 0), // 10
  rgb(0, 0.357, 1), // 11
  rgb(0.486, 0.302, 1), // 12
  rgb(1, 0.902, 0), // 13
];
function colorForHouse(house) {
  return readable(HOUSE_COLOR[Number(house) - 1] || INK);
}
function colorForSign(name) {
  return readable(SIGN_COLOR[name] || MUTED);
}
function colorForAspect(name) {
  return readable(ASPECT_COLOR[name] || HIGHLIGHT);
}

/* Chart terms worth bolding inline so a dense paragraph has scan anchors
   instead of reading as one uniform block -- planets/points, signs, and
   aspect names, longest phrase first so "Black Moon Lilith" matches whole
   rather than just grabbing "Moon" out of the middle of it. Matching is
   case-insensitive (the AI sometimes writes "house 6" lowercase inside a
   sentence) and never touches the actual words, only how they're drawn. */
const BOLD_TERMS = [
  "Black Moon Lilith",
  "North Node",
  "South Node",
  "Sun",
  "Moon",
  "Mercury",
  "Venus",
  "Mars",
  "Jupiter",
  "Saturn",
  "Uranus",
  "Neptune",
  "Pluto",
  "Chiron",
  "Ascendant",
  "Midheaven",
  "Eve",
  "Aries",
  "Taurus",
  "Gemini",
  "Cancer",
  "Leo",
  "Virgo",
  "Libra",
  "Scorpio",
  "Ophiuchus",
  "Sagittarius",
  "Capricorn",
  "Aquarius",
  "Pisces",
  "Conjunction",
  "Conjunct",
  "Opposition",
  "Trine",
  "Sextile",
  "Square",
  "Quincunx",
].sort((a, b) => b.length - a.length);
const BOLD_TERM_REGEX = new RegExp(
  `\\b(${BOLD_TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b|\\bHouse\\s+\\d+\\b`,
  "gi"
);

/* Splits text into {word, bold} tokens for word-by-word rendering with mixed
   fonts on the same line. Each token is a whole whitespace-delimited word
   straight from the original text -- punctuation attached to it (a comma,
   period, or parenthesis with no space) stays part of that same token and
   inherits its boldness by range overlap, rather than being sliced off into
   its own token at the exact match boundary. Slicing at the match boundary
   was the earlier bug: "Sun" matches as bold but the comma right after it
   doesn't, so it became a separate non-bold token -- and every token gets a
   space drawn before it, so "Sun," rendered as "Sun ,". Keeping punctuation
   glued to its word (bold and all) avoids ever creating a token that wasn't
   actually separated by whitespace in the source text. */
function tokenizeRich(text) {
  const str = String(text || "");
  const boldRanges = [];
  for (const m of str.matchAll(BOLD_TERM_REGEX)) boldRanges.push([m.index, m.index + m[0].length]);
  const tokens = [];
  const wordRe = /\S+/g;
  let m;
  while ((m = wordRe.exec(str))) {
    const start = m.index;
    const end = start + m[0].length;
    const bold = boldRanges.some(([bs, be]) => start < be && end > bs);
    tokens.push({ word: m[0], bold });
  }
  return tokens;
}

/* A 5-point star and a 4-point glitter sparkle, both centered on (0,0) at a
   fixed base size -- scaled per-instance via drawSvgPath's `scale` option
   instead of regenerating path strings per star, since the border scatters
   dozens of these on every page. */
function starSvgPath(outerR, innerR) {
  const points = 5;
  let d = "";
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / points) * i - Math.PI / 2;
    d += `${i === 0 ? "M" : "L"}${(r * Math.cos(angle)).toFixed(2)} ${(r * Math.sin(angle)).toFixed(2)} `;
  }
  return d + "Z";
}
function sparkleSvgPath(outerR, innerR) {
  const points = 4;
  let d = "";
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / points) * i;
    d += `${i === 0 ? "M" : "L"}${(r * Math.cos(angle)).toFixed(2)} ${(r * Math.sin(angle)).toFixed(2)} `;
  }
  return d + "Z";
}
const STAR_PATH = starSvgPath(5, 2);
const SPARKLE_PATH = sparkleSvgPath(6, 1.3);

function jitter(n) {
  return (Math.random() - 0.5) * n;
}

// Reading text size as a share of 15.5pt, largest first (14pt down to 12.4pt)
const TEXT_SCALES = [0.9, 0.88, 0.86, 0.84, 0.82, 0.8];
const LONG_TEXT_SCALE = 0.86; // for sections longer than a page
const READING_MARGIN = 22; // the reading sections run a little wider than the page's other text

class Cursor {
  constructor(doc, font, boldFont) {
    this.doc = doc;
    this.font = font;
    this.boldFont = boldFont;
    this.page = null;
    this.y = 0;
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage(PAGE_SIZE);
    this.y = PAGE_SIZE[1] - TOP_MARGIN;
    this.drawPageBackground();
    // the cover keeps its gold stars; reading pages stay calm (header rule only)
    if (!this.pageLabels) {
      this.pageLabels = [];
      this.drawTopBand();
      this.drawStarBorder();
    }
    this.pageLabels.push(this.label || "");
    this.pageHasContent = false;
    if (this.repeatHeader) this.repeatHeader();
  }
  /* A scattered gold star/sparkle accent along the top and bottom edges of
     every page only -- no longer runs down the left/right sides, since those
     columns sat directly beside the body text for the entire height of every
     page and visually competed with it rather than framing it. Confined to
     the margin band outside the content area (and clear of the top band and
     the bottom-right page-number corner) so it never overlaps real text. */
  drawStarBorder() {
    const w = PAGE_SIZE[0];
    const h = PAGE_SIZE[1];
    const spacing = 50;
    const positions = [];
    // Top row sits tucked just under the 7px top band (785-792) instead of
    // fanning down toward y=758 -- at the old range, a large-scaled star's
    // bottom tip could reach to within a few points of the "SECTION N"
    // heading that starts at y=738, reading as the star and the title
    // merging together. This keeps a clear gap even at max star size.
    for (let x = 20; x < w - 20; x += spacing) positions.push({ x: x + jitter(10), y: h - 10 - Math.random() * 8 });
    for (let x = 20; x < w - 110; x += spacing) positions.push({ x: x + jitter(10), y: 10 + Math.random() * 8 });

    positions.forEach((p, i) => {
      const isSparkle = i % 3 === 0;
      this.page.drawSvgPath(isSparkle ? SPARKLE_PATH : STAR_PATH, {
        x: p.x,
        y: p.y,
        scale: 0.5 + Math.random() * 0.65,
        color: i % 2 === 0 ? GOLD_BRIGHT : GOLD_SOFT,
        opacity: 0.55 + Math.random() * 0.45,
        borderWidth: 0,
      });
    });
  }
  /* Every new page is blank white by default in pdf-lib regardless of what the
     rest of the document looks like, so the dark purple theme has to be painted
     fresh on each page before any other content is drawn on it. */
  drawPageBackground() {
    this.page.drawRectangle({ x: 0, y: 0, width: PAGE_SIZE[0], height: PAGE_SIZE[1], color: PAGE_BG });
  }
  /* A thin two-tone brand bar across the top of every page -- the one piece of
     consistent visual identity that was previously completely absent; the rest
     of the page was plain white with no color except headings and the cover. */
  drawTopBand() {
    const bandHeight = 7;
    const y = PAGE_SIZE[1] - bandHeight;
    const half = PAGE_SIZE[0] / 2;
    this.page.drawRectangle({ x: 0, y, width: half, height: bandHeight, color: ACCENT });
    this.page.drawRectangle({ x: half, y, width: half, height: bandHeight, color: MAGENTA });
  }
  get x() {
    if (this.leftEdge != null) return this.leftEdge;
    return (this.side || MARGIN) + (this.inset || 0);
  }
  get width() {
    return PAGE_SIZE[0] - (this.side || MARGIN) * 2 - (this.inset || 0) * 2;
  }
  /* One reading section as a self-contained card: a lighter panel with a
     magenta edge, its title, fact line, text (and table, if any) inside, in
     a single full-width column. The card is measured first with a dry run;
     if it fits on a page but not in the space left, it starts on a new page,
     so a short section is never split. A long section may start in a large
     free space and continue on the next page, with its panel painted on
     every page it covers. */
  card(draw) {
    const pad = 14;
    const between = this.side ? 9 : 16;
    const under = this.side ? 6 : 16; // panel below the last line
    const full = PAGE_SIZE[1] - TOP_MARGIN - MARGIN;
    const pageTop = PAGE_SIZE[1] - TOP_MARGIN;
    const simulate = (startY) => this.simulateCard(draw, startY);
    // Height of the card if it had unlimited room (no page breaks).
    const unbroken = simulate(1e6);
    const h = 1e6 - unbroken.endY + under;
    const atTop = pageTop - this.y < 1;
    const room = this.y - MARGIN;
    if (h > room) {
      // Doesn't fit in the space left. A short section moves to the next page
      // whole. A longer one starts right here when a fair part of the page is
      // free and continues on the next page, so pages fill evenly -- unless
      // that would leave only a line or two of it alone on the next page.
      // short sections (under ~180 words) are never split
      let splitHere = !atTop && h > full * 0.25 && room > full * (this.side ? 0.3 : 0.25) && (h > full || unbroken.words >= (this.side ? 90 : 180));
      if (splitHere && h <= full) {
        const trial = simulate(this.y);
        const tail = pageTop - trial.endY;
        if (trial.pages > 0 && tail < 3 * 22 + 13) splitHere = false;
      }
      // never paint an empty box: the title must actually start on this page
      if (splitHere && simulate(this.y).firstPageDraws === 0) splitHere = false;
      if (!splitHere && !atTop) this.newPage();
    }
    const start = this.y;
    const run = simulate(start);
    const fillTop = start + 4;
    const lastBottom = run.endY - pad + under;
    const side = this.side || MARGIN;
    const paint = (top, bottom) => {
      this.page.drawRectangle({ x: side, y: bottom, width: PAGE_SIZE[0] - side * 2, height: top - bottom, color: CARD_BG });
      this.page.drawRectangle({ x: side, y: bottom, width: 2, height: top - bottom, color: MAGENTA });
    };
    // Each page the card covers gets its panel painted first (before the
    // text), so the box looks the same whether or not it continues.
    paint(fillTop, run.pages ? MARGIN - 8 : lastBottom);
    let remaining = run.pages;
    const realNewPage = this.newPage;
    this.newPage = () => {
      const hook = this.repeatHeader;
      this.repeatHeader = null;
      realNewPage.call(this);
      this.repeatHeader = hook;
      this.y -= 12; // keeps the first line clear of the top of its panel
      remaining--;
      paint(pageTop + 10, remaining > 0 ? MARGIN - 8 : lastBottom);
      if (hook) hook();
    };
    this.inset = pad;
    this.y = start - pad;
    draw();
    this.newPage = realNewPage;
    this.inset = 0;
    this.y = lastBottom - between;
  }
  /* Dry run of a card from a given start y, with real page breaks simulated,
     to find where it ends and how many pages it covers. Nothing is drawn. */
  simulateCard(draw, startY) {
    const pad = 14;
    const saved = { page: this.page, y: this.y, newPage: this.newPage };
    let pages = 0;
    let draws = 0;
    let firstPageDraws = -1;
    this.simulating = true;
    this.page = { drawText: () => draws++, drawRectangle: () => {}, drawLine: () => {}, drawSvgPath: () => {}, drawImage: () => {} };
    this.newPage = () => {
      if (pages === 0) firstPageDraws = draws;
      pages++;
      this.y = PAGE_SIZE[1] - TOP_MARGIN - 12;
      if (this.repeatHeader) this.repeatHeader();
    };
    this.inset = pad;
    this.y = startY - pad;
    draw();
    const endY = this.y;
    this.page = saved.page;
    this.y = saved.y;
    this.newPage = saved.newPage;
    this.simulating = false;
    return { pages, endY, firstPageDraws, words: draws };
  }
  /* Reading sections wait here until all are known, so short ones can share a
     page: as many whole sections as fit go on each page, at the largest text
     size that lets them. A section longer than a page starts where the last one
     ended and runs on. ownPage: always start a page (sections with a full table). */
  fillCard(draw, opts = {}) {
    (this.waiting = this.waiting || []).push({ draw, ...opts });
  }
  drawWaitingCards() {
    const list = this.waiting || [];
    this.waiting = [];
    this.side = READING_MARGIN;
    const pageTop = PAGE_SIZE[1] - TOP_MARGIN;
    const small = TEXT_SCALES[TEXT_SCALES.length - 1];
    // do these sections all fit whole, one under the other, from here down?
    const fits = (sections, from, scale) => {
      this.textScale = scale;
      let y = from;
      return sections.every(({ draw, reserve = 0 }) => {
        const run = this.simulateCard(draw, y);
        y = run.endY - 17; // where card() leaves off
        return !run.pages && run.endY - reserve >= MARGIN + 6;
      });
    };
    const put = (sections, scale) => {
      this.textScale = scale;
      sections.forEach(({ draw }) => this.card(draw));
    };
    while (list.length) {
      const next = list[0];
      const atTop = () => pageTop - this.y < 1;
      if (next.ownPage || !fits([next], pageTop, small)) {
        if (next.ownPage && !atTop()) this.newPage();
        put([list.shift()], next.scale || LONG_TEXT_SCALE);
        continue;
      }
      if (!atTop()) {
        const whole = (section) => TEXT_SCALES.find((s) => fits([section], this.y, s));
        const scale = whole(next) || whole({ draw: next.draw });
        // no room for all of it: run it on to the next page only if a fair part of this one is free
        if (scale || this.y - MARGIN > (pageTop - MARGIN) * 0.3) {
          put([list.shift()], scale || LONG_TEXT_SCALE);
          continue;
        }
        this.newPage();
      }
      let count = 1;
      while (list[count] && !list[count].ownPage && fits(list.slice(0, count + 1), pageTop, small)) count++;
      const group = list.splice(0, count);
      put(group, TEXT_SCALES.find((s) => fits(group, pageTop, s)));
    }
    this.textScale = 1;
    this.side = undefined;
  }
  ensureSpace(height) {
    if (this.y - height >= MARGIN) return;
    this.newPage();
  }
  smallHeading(text) {
    this.ensureSpace(110); // stays with the short paragraph under it
    this.label = text;
    (this.toc = this.toc || []).push({ title: text, kicker: "", page: this.page, pageIndex: this.pageLabels.length - 1, y: this.y + 20 });
    this.page.drawText(text, { x: this.x, y: this.y - 6, size: 14, font: this.boldFont, color: ACCENT });
    this.y -= 24;
  }
  heading(text, size = 18, opts = {}) {
    // a title never sits at the bottom of a page without some content under it
    this.ensureSpace(size * 2 + 60 + 66);
    if (!this.simulating && opts.toc !== false) {
      const atTop = PAGE_SIZE[1] - TOP_MARGIN - this.y < 30;
      this.label = text;
      if (atTop) this.pageLabels[this.pageLabels.length - 1] = text;
      (this.toc = this.toc || []).push({ title: text, kicker: opts.kicker || "", page: this.page, pageIndex: this.pageLabels.length - 1, y: this.y + size + 14 });
    }
    if (opts.kicker) {
      this.page.drawText(opts.kicker, { x: this.x, y: this.y, size: 10, font: this.boldFont, color: MUTED });
      // leave room for the heading's capital letters under the small label
      this.y -= Math.round(size * 0.8) + 6;
    }
    // wrap long titles so they fit a column
    const lines = [];
    let cur = "";
    String(text).split(" ").forEach((w) => {
      const t = cur ? cur + " " + w : w;
      if (cur && this.boldFont.widthOfTextAtSize(t, size) > this.width) {
        lines.push(cur);
        cur = w;
      } else cur = t;
    });
    lines.push(cur);
    lines.forEach((l, i) => {
      if (i) this.y -= size + 4;
      this.page.drawText(l, { x: this.x, y: this.y, size, font: this.boldFont, color: ACCENT });
    });
    this.y -= 12;
    this.page.drawLine({ start: { x: this.x, y: this.y }, end: { x: this.x + 46, y: this.y }, thickness: 2, color: MAGENTA });
    this.y -= 22;
  }
  /* Wraps word-by-word (not a single string draw) so a line can mix the
     regular and bold fonts -- chart terms detected by tokenizeRich() render
     in gold/bold as scan anchors, instead of every paragraph being one
     uniform wall of same-weight text. Default size/lineHeight bumped (10.5/16
     -> 11.5/17) for comfortable mobile reading without constant zooming. */
  paragraph(text, size = 15.5, lineHeight = 23) {
    const maxWidth = this.width;
    const spaceWidth = this.font.widthOfTextAtSize(" ", size);
    const tokens = tokenizeRich(text);
    const lines = [];
    let line = [];
    let lineWidth = 0;
    for (const tok of tokens) {
      const f = tok.bold ? this.boldFont : this.font;
      const w = f.widthOfTextAtSize(tok.word, size);
      const addWidth = (line.length ? spaceWidth : 0) + w;
      if (lineWidth + addWidth > maxWidth && line.length) {
        lines.push(line);
        line = [tok];
        lineWidth = w;
      } else {
        line.push(tok);
        lineWidth += addWidth;
      }
    }
    if (line.length) lines.push(line);
    // No lonely lines: a paragraph of 4 lines or fewer stays together, and a
    // longer one never leaves just 1-2 lines at the bottom or top of a page.
    const n = lines.length;
    if (n <= 4) this.ensureSpace(n * lineHeight);
    else this.ensureSpace(2 * lineHeight);
    lines.forEach((l, i) => {
      const left = n - i;
      if (n > 4 && left === 3 && this.y - 3 * lineHeight < MARGIN) this.newPage();
      this.drawLine(l, size, lineHeight);
    });
    this.y -= this.side ? 9 : 13;
  }
  /* AI-written sections come back as one string with blank lines between paragraphs
     (the prompt asks for that). paragraph() alone would collapse those -- it only
     wraps on word boundaries -- so this splits on blank lines first and renders each
     paragraph separately, with its own trailing gap, instead of one dense block. */
  sectionText(text, size = 15.5 * (this.textScale || 1), lineHeight = this.side ? size * 1.37 : 23) {
    if (this.columnText) {
      this.sectionColumns(text, size, lineHeight);
      return;
    }
    const paragraphs = String(text || "")
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!paragraphs.length) {
      this.paragraph(text, size, lineHeight);
      return;
    }
    paragraphs.forEach((p) => this.paragraph(p, size, lineHeight));
  }
  /* A fully-bold, gold "data chip" line (not just keyword highlighting) with
     a thin left accent bar, for pure-fact lines that should read as a
     quick-reference island above the prose rather than part of it -- the
     per-planet sign/degree/house/aspect line, the stellium callout, and
     house-occupant lines all use this instead of a plain paragraph. */
  boldDataLine(text, size = 14 * (this.textScale || 1), lineHeight = this.side ? size * 1.28 : 19) {
    const indent = 14;
    const maxWidth = this.width - indent;
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const spaceWidth = this.boldFont.widthOfTextAtSize(" ", size);
    const lines = [];
    let line = "";
    let lineWidth = 0;
    for (const word of words) {
      const w = this.boldFont.widthOfTextAtSize(word, size);
      const addWidth = (line ? spaceWidth : 0) + w;
      if (lineWidth + addWidth > maxWidth && line) {
        lines.push(line);
        line = word;
        lineWidth = w;
      } else {
        line = line ? line + " " + word : word;
        lineWidth += addWidth;
      }
    }
    if (line) lines.push(line);
    if (!lines.length) return;

    // Keep short lines together; a long list (e.g. stelliums) may continue on
    // the next page instead of leaving a big empty gap at the bottom of this one.
    // a short fact line stays with the first lines of text under it
    this.ensureSpace(lines.length <= 6 ? lines.length * lineHeight + 8 + 3 * 22 : 3 * lineHeight + 8);
    let barTop = this.y + 3;
    const drawBar = () => {
      const barBottom = this.y + lineHeight - 3;
      this.page.drawRectangle({ x: this.x, y: barBottom, width: 2.5, height: barTop - barBottom, color: MAGENTA });
    };
    lines.forEach((l, i) => {
      if (i && this.y < MARGIN) {
        drawBar();
        this.newPage();
        barTop = this.y + 3;
      }
      this.page.drawText(l, { x: this.x + indent, y: this.y, size, font: this.boldFont, color: HIGHLIGHT });
      this.y -= lineHeight;
    });
    drawBar();
    this.y -= 8;
  }
  /* Draws one wrapped line as a sequence of words rather than a single
     drawText call, since a line can mix the regular font (plain text) and
     bold font (highlighted chart terms, drawn in gold) token by token. */
  drawLine(tokens, size, lineHeight) {
    this.ensureSpace(lineHeight);
    const spaceWidth = this.font.widthOfTextAtSize(" ", size);
    let x = this.x;
    tokens.forEach((tok) => {
      const f = tok.bold ? this.boldFont : this.font;
      this.page.drawText(tok.word, { x, y: this.y, size, font: f, color: tok.bold ? HIGHLIGHT : INK });
      x += f.widthOfTextAtSize(tok.word, size) + spaceWidth;
    });
    this.y -= lineHeight;
  }
  row(cells, widths, opts = {}) {
    const size = opts.size || 13;
    const rowHeight = size + 10;
    this.ensureSpace(rowHeight);
    // Light zebra banding on alternating data rows (never the header) --
    // gives each row a clear edge to scan against instead of a flat grid.
    if (opts.band) {
      const tableWidth = widths.reduce((a, b) => a + b, 0);
      this.page.drawRectangle({ x: this.x - 4, y: this.y - rowHeight + size + 4, width: tableWidth + 8, height: rowHeight, color: BOX_BG });
    }
    let x = this.x;
    cells.forEach((c, i) => {
      this.page.drawText(String(c ?? ""), {
        x,
        y: this.y,
        size,
        font: opts.bold ? this.boldFont : this.font,
        color: opts.bold ? INK : MUTED,
      });
      x += widths[i];
    });
    this.y -= rowHeight;
  }
  /* Like row(), but each cell can carry its own color/boldness -- {text,
     color, bold} instead of a plain string -- so a single row can mix the
     per-planet and per-sign color coding the live site uses (a plain string
     cell still works and falls back to opts.bold/MUTED, same as row()). */
  coloredRow(cells, widths, opts = {}) {
    const size = opts.size || 13;
    const rowHeight = opts.rowHeight || size + 10;
    this.ensureSpace(rowHeight);
    if (opts.band) {
      const tableWidth = widths.reduce((a, b) => a + b, 0);
      this.page.drawRectangle({ x: this.x - 4, y: this.y - rowHeight + size + 4, width: tableWidth + 8, height: rowHeight, color: BOX_BG });
    }
    let x = this.x;
    cells.forEach((c, i) => {
      const cell = c && typeof c === "object" ? c : { text: c };
      this.page.drawText(String(cell.text ?? ""), {
        x,
        y: this.y,
        size,
        font: cell.bold || opts.bold ? this.boldFont : this.font,
        color: cell.color || (opts.bold ? INK : MUTED),
      });
      x += widths[i];
    });
    this.y -= rowHeight;
  }
  /* A two-cell table row whose second cell wraps onto extra lines instead of
     running off the page (long house-occupant lists at the larger type size). */
  wrappedRow(label, text, widths, opts = {}) {
    const size = opts.size || 13;
    const lineHeight = size + 5;
    const maxW = widths[1] - 6;
    const words = String(text ?? "").split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    words.forEach((w) => {
      const tryLine = line ? line + " " + w : w;
      if (line && this.font.widthOfTextAtSize(tryLine, size) > maxW) {
        lines.push(line);
        line = w;
      } else line = tryLine;
    });
    lines.push(line);
    const rowHeight = lines.length * lineHeight + 5;
    this.ensureSpace(rowHeight);
    if (opts.band) {
      const tableWidth = widths.reduce((a, b) => a + b, 0);
      this.page.drawRectangle({ x: this.x - 4, y: this.y - rowHeight + size + 4, width: tableWidth + 8, height: rowHeight, color: BOX_BG });
    }
    this.page.drawText(String(label ?? ""), { x: this.x, y: this.y, size, font: this.font, color: MUTED });
    lines.forEach((l, i) => {
      this.page.drawText(l, { x: this.x + widths[0], y: this.y - i * lineHeight, size, font: this.font, color: MUTED });
    });
    this.y -= rowHeight;
  }
  /* Start the next section on the same page when there is room for its heading
     and a good few lines of text; otherwise move to a new page. Replaces the old
     fixed page breaks that left many pages half empty. */
  sectionBreak() {
    const top = PAGE_SIZE[1] - TOP_MARGIN;
    if (top - this.y < 40) return; // already at the top of a page
    this.ensureSpace(200);
    if (top - this.y > 40) this.y -= 22;
  }
  /* One section's text in two side-by-side columns, split evenly so the
     section stays together as a block under its own title. If the section is
     longer than the room left on the page, both columns are filled and the
     rest continues the same way on the next page. */
  columnItems(text, size, lineHeight) {
    const colW = (PAGE_SIZE[0] - MARGIN * 2 - 22) / 2;
    const paraGap = 13;
    const spaceWidth = this.font.widthOfTextAtSize(" ", size);
    const paragraphs = String(text || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    const items = [];
    paragraphs.forEach((p, pi) => {
      if (pi) items.push({ gap: true, h: paraGap });
      let line = [];
      let lw = 0;
      for (const tok of tokenizeRich(p)) {
        const w = (tok.bold ? this.boldFont : this.font).widthOfTextAtSize(tok.word, size);
        const add = (line.length ? spaceWidth : 0) + w;
        if (lw + add > colW && line.length) {
          items.push({ tokens: line, h: lineHeight });
          line = [tok];
          lw = w;
        } else {
          line.push(tok);
          lw += add;
        }
      }
      if (line.length) items.push({ tokens: line, h: lineHeight });
    });
    while (items.length && items[items.length - 1].gap) items.pop();
    return items;
  }
  /* Height a section's text will take as two balanced columns (no page break). */
  measureColumns(text, size = 14, lineHeight = 21.5) {
    const items = this.columnItems(text, size, lineHeight);
    const total = items.reduce((a, it) => a + it.h, 0);
    let h = 0;
    let k = 0;
    while (k < items.length && h + items[k].h <= total / 2) h += items[k++].h;
    if (k < items.length && Math.abs(h + items[k].h - total / 2) < Math.abs(h - total / 2)) h += items[k].h;
    return Math.max(h, total - h) + 13;
  }
  measureHeading(text, size, kicker = true) {
    let lines = 1;
    let cur = "";
    String(text).split(" ").forEach((w) => {
      const t = cur ? cur + " " + w : w;
      if (cur && this.boldFont.widthOfTextAtSize(t, size) > PAGE_SIZE[0] - MARGIN * 2) {
        lines++;
        cur = w;
      } else cur = t;
    });
    return (kicker ? Math.round(size * 0.8) + 6 : 0) + (lines - 1) * (size + 4) + 34;
  }
  measureDataLine(text, size = 13, lineHeight = 18) {
    const maxWidth = PAGE_SIZE[0] - MARGIN * 2 - 14;
    let lines = 1;
    let lw = 0;
    const sp = this.boldFont.widthOfTextAtSize(" ", size);
    String(text || "").split(/\s+/).filter(Boolean).forEach((word) => {
      const w = this.boldFont.widthOfTextAtSize(word, size);
      if (lw && lw + sp + w > maxWidth) {
        lines++;
        lw = w;
      } else lw += (lw ? sp : 0) + w;
    });
    return lines * lineHeight + 8;
  }
  /* Start a new page first if a whole section (title, fact line, text, table)
     would not fit in the space left -- so each section stays together. A
     section taller than a full page just starts where it is. */
  keepTogether(height) {
    const full = PAGE_SIZE[1] - TOP_MARGIN - MARGIN;
    if (height + 10 <= full && this.y - height - 10 < MARGIN) this.newPage();
  }
  sectionColumns(text, size, lineHeight) {
    const gap = 22;
    const colW = (PAGE_SIZE[0] - MARGIN * 2 - gap) / 2;
    const paraGap = 13;
    const spaceWidth = this.font.widthOfTextAtSize(" ", size);
    const items = this.columnItems(text, size, lineHeight);
    const height = (list) => list.reduce((a, it) => a + it.h, 0);
    const trimGaps = (list) => {
      while (list.length && list[0].gap) list.shift();
      while (list.length && list[list.length - 1].gap) list.pop();
      return list;
    };
    const take = (list, room) => {
      const out = [];
      let h = 0;
      while (list.length && h + list[0].h <= room) {
        h += list[0].h;
        out.push(list.shift());
      }
      return trimGaps(out);
    };
    const drawCol = (list, x) => {
      let y = this.y;
      list.forEach((it) => {
        if (!it.gap) {
          let cx = x;
          it.tokens.forEach((tok) => {
            const f = tok.bold ? this.boldFont : this.font;
            this.page.drawText(tok.word, { x: cx, y, size, font: f, color: tok.bold ? HIGHLIGHT : INK });
            cx += f.widthOfTextAtSize(tok.word, size) + spaceWidth;
          });
        }
        y -= it.h;
      });
      return height(list);
    };
    let rest = trimGaps(items);
    while (rest.length) {
      let room = this.y - MARGIN;
      if (room < lineHeight * 3) {
        this.newPage();
        room = this.y - MARGIN;
      }
      const total = height(rest);
      let left;
      let right;
      if (total <= room * 2) {
        // fits: split at the line nearest the middle so both columns end level
        let h = 0;
        let k = 0;
        while (k < rest.length && h + rest[k].h <= total / 2) h += rest[k++].h;
        if (k < rest.length && Math.abs(h + rest[k].h - total / 2) < Math.abs(h - total / 2)) k++;
        left = trimGaps(rest.slice(0, k));
        right = trimGaps(rest.slice(k));
        if (height(left) > room || height(right) > room) {
          left = take(rest, room);
          right = take(rest, room);
        } else rest = [];
      } else {
        left = take(rest, room);
        right = take(rest, room);
      }
      rest = trimGaps(rest);
      const h1 = drawCol(left, MARGIN);
      const h2 = drawCol(right, MARGIN + colW + gap);
      this.y -= Math.max(h1, h2);
      if (rest.length) this.newPage();
    }
    this.y -= paraGap;
  }
  spacer(h = 10) {
    this.y -= h;
  }
}

/* Embeds the bundled Liberation Sans fonts (see fonts.js for why they are embedded
   rather than using pdf-lib's non-embedded standard Helvetica). */
async function embedSansFonts(doc) {
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(base64ToBytes(SANS_REGULAR_TTF_BASE64));
  const boldFont = await doc.embedFont(base64ToBytes(SANS_BOLD_TTF_BASE64));
  return { font, boldFont };
}

export async function buildReadingPdf(payload, interpretation) {
  const doc = await PDFDocument.create();
  const { font, boldFont } = await embedSansFonts(doc);
  const facts = deriveChartFacts(payload);
  const sections = interpretation || fallbackSections(payload, facts);
  const cursor = new Cursor(doc, font, boldFont);
  const logoImage = await embedCoverLogo(doc);

  drawCover(cursor, payload, logoImage);
  // page 2: table of contents, filled in at the end once page numbers are known
  cursor.label = "Contents";
  cursor.newPage();
  const tocPage = cursor.page;

  drawFullWheelPage(cursor, payload);
  // The wheel with a name and arrow for every symbol, and the planet list under
  // it, all on one page; the aspects follow on their own page.
  await drawChartPage(doc, cursor, payload);
  drawAspectsTable(cursor, payload);

  cursor.sectionBreak();
  cursor.fillCard(() => {
    cursor.heading("Your True-Sky Chart at a Glance", 18, { kicker: "SECTION 1" });
    // fact line first, like the planet sections, so it never ends up alone on a page
    if (facts.hasStelliums) {
      cursor.boldDataLine(`Stelliums detected: ${describeStelliums(facts.stelliums)}`);
    }
    cursor.sectionText(sections.chartGlance);
  });

  cursor.fillCard(() => {
    cursor.heading("Ophiuchus: The Hidden Thirteenth Sign", 18, { kicker: "SECTION 2" });
    cursor.sectionText(sections.ophiuchusSection);
  });

  cursor.fillCard(() => {
    cursor.heading("The 13th House", 18, { kicker: "SECTION 3" });
    cursor.boldDataLine(`Occupants: ${describeOccupants(facts.house13Occupants)}`);
    cursor.sectionText(sections.house13Section);

    // Every planet and point below gets its own heading and its own section --
    // never two points folded into one paragraph the way "Core Self: Sun &
    // Ascendant" or "Outer Planets: Uranus, Neptune & Pluto" used to.
  });

  cursor.fillCard(() => {
    cursor.heading("Sun", 18, { kicker: "SECTION 4" });
    drawPointDataLine(cursor, payload, "Sun", "Sun");
    cursor.sectionText(sections.sunSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Ascendant", 18, { kicker: "SECTION 5" });
    drawPointDataLine(cursor, payload, "Ascendant", "Ascendant");
    cursor.sectionText(sections.ascendantSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Moon", 18, { kicker: "SECTION 6" });
    drawPointDataLine(cursor, payload, "Moon", "Moon");
    cursor.sectionText(sections.moonSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Mercury", 18, { kicker: "SECTION 7" });
    drawPointDataLine(cursor, payload, "Mercury", "Mercury");
    cursor.sectionText(sections.mercurySection);
  });

  cursor.fillCard(() => {
    cursor.heading("Venus", 18, { kicker: "SECTION 8" });
    drawPointDataLine(cursor, payload, "Venus", "Venus");
    cursor.sectionText(sections.venusSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Mars", 18, { kicker: "SECTION 9" });
    drawPointDataLine(cursor, payload, "Mars", "Mars");
    cursor.sectionText(sections.marsSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Jupiter", 18, { kicker: "SECTION 10" });
    drawPointDataLine(cursor, payload, "Jupiter", "Jupiter");
    cursor.sectionText(sections.jupiterSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Saturn", 18, { kicker: "SECTION 11" });
    drawPointDataLine(cursor, payload, "Saturn", "Saturn");
    cursor.sectionText(sections.saturnSection);
  });

  cursor.fillCard(() => {
    cursor.heading("North Node", 18, { kicker: "SECTION 12" });
    drawPointDataLine(cursor, payload, "NorthNode", "North Node");
    cursor.sectionText(sections.northNodeSection);
  });

  cursor.fillCard(() => {
    cursor.heading("South Node", 18, { kicker: "SECTION 13" });
    drawPointDataLine(cursor, payload, "SouthNode", "South Node");
    cursor.sectionText(sections.southNodeSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Midheaven", 18, { kicker: "SECTION 14" });
    drawPointDataLine(cursor, payload, "MC", "Midheaven");
    cursor.sectionText(sections.midheavenSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Uranus", 18, { kicker: "SECTION 15" });
    drawPointDataLine(cursor, payload, "Uranus", "Uranus");
    cursor.sectionText(sections.uranusSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Neptune", 18, { kicker: "SECTION 16" });
    drawPointDataLine(cursor, payload, "Neptune", "Neptune");
    cursor.sectionText(sections.neptuneSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Pluto", 18, { kicker: "SECTION 17" });
    drawPointDataLine(cursor, payload, "Pluto", "Pluto");
    cursor.sectionText(sections.plutoSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Chiron", 18, { kicker: "SECTION 18" });
    drawPointDataLine(cursor, payload, "Chiron", "Chiron");
    cursor.sectionText(sections.chironSection);
  });

  cursor.fillCard(() => {
    cursor.heading("Lilith and Eve Axis", 18, { kicker: "SECTION 19" });
    cursor.sectionText(sections.lilithEveAxis);
  });

  cursor.fillCard(() => {
    cursor.heading("All 13 Houses", 18, { kicker: "SECTION 20" });
    drawAllHousesTable(cursor, facts);
    cursor.spacer(16);
    cursor.sectionText(sections.allHousesNarrative);
  }, { ownPage: true });

  cursor.fillCard(() => {
    cursor.heading("Major Aspect Patterns", 18, { kicker: "SECTION 21" });
    cursor.sectionText(sections.aspectPatterns);
  });

  cursor.fillCard(() => {
    cursor.heading("Tropical vs. True Sky", 18, { kicker: "SECTION 22" });
    drawTropicalComparisonTable(cursor, payload);
    cursor.spacer(16);
    cursor.sectionText(sections.tropicalDifferential);
  }, { ownPage: true, scale: 0.82 });

  cursor.fillCard(() => {
    cursor.heading("Integrated Synthesis", 18, { kicker: "SECTION 23" });
    cursor.sectionText(sections.integratedSynthesis);
  }, { reserve: 135 }); // the short disclaimer goes under it
  cursor.drawWaitingCards();

  drawDisclaimer(cursor, true);

  drawTableOfContents(doc, cursor, tocPage);
  drawRunningHeaders(doc, cursor);

  return doc.save();
}

/* Short-form counterpart to buildReadingPdf() for the $7 "Lilith & Eve Placement
   Reading" — same Cursor/PDF plumbing, a fraction of the pages, since this
   product is scoped to Black Moon Lilith, Eve, and the axis between them. */
export async function buildMiniReadingPdf(payload, interpretation) {
  const doc = await PDFDocument.create();
  const { font, boldFont } = await embedSansFonts(doc);
  const facts = deriveChartFacts(payload);
  const sections = interpretation || fallbackMiniSections(facts);
  const cursor = new Cursor(doc, font, boldFont);
  const logoImage = await embedLogoBadge(doc);

  drawMiniCover(cursor, payload, logoImage);

  cursor.newPage();
  cursor.heading("Black Moon Lilith", 20, { kicker: "SECTION 1" });
  cursor.boldDataLine(
    facts.lilithPoint
      ? `Placement: ${facts.lilithPoint.trueSky.constellation} ${Math.floor(facts.lilithPoint.trueSky.degree)}°, House ${facts.lilithPoint.house}`
      : "Not calculated for this chart."
  );
  cursor.sectionText(sections.lilithSection);

  cursor.heading("Eve", 20, { kicker: "SECTION 2" });
  cursor.boldDataLine(
    facts.evePoint
      ? `Placement: ${facts.evePoint.trueSky.constellation} ${Math.floor(facts.evePoint.trueSky.degree)}°, House ${facts.evePoint.house}`
      : "Not calculated for this chart."
  );
  cursor.sectionText(sections.eveSection);

  cursor.heading("The Lilith–Eve Axis", 20, { kicker: "SECTION 3" });
  cursor.sectionText(sections.axisSynthesis);

  drawDisclaimer(cursor);
  drawRunningHeaders(doc, cursor);

  return doc.save();
}

function drawMiniCover(cursor, payload, logoImage) {
  const { page } = cursor;
  drawCoverLogoBadge(page, logoImage);
  cursor.y = PAGE_SIZE[1] - 220;
  page.drawText("Star Chart 13", { x: MARGIN, y: cursor.y, size: 30, font: cursor.boldFont, color: ACCENT });
  cursor.y -= 10;
  page.drawLine({ start: { x: MARGIN, y: cursor.y }, end: { x: MARGIN + 70, y: cursor.y }, thickness: 2.5, color: MAGENTA });
  cursor.y -= 24;
  page.drawText("Lilith & Eve Placement Reading", { x: MARGIN, y: cursor.y, size: 15, font: cursor.font, color: INK });
  cursor.y -= 22;
  page.drawText("Black Moon Lilith • Eve • The Axis Between Them", { x: MARGIN, y: cursor.y, size: 10, font: cursor.font, color: MUTED });
  cursor.y -= 40;

  drawCoverInfoBox(cursor, payload);
}

function fallbackMiniSections(facts) {
  const note =
    " (The full written interpretation couldn't be generated automatically this time — " +
    "the data above is complete and accurate, and Star Chart 13 will follow up with the full narrative.)";
  return {
    lilithSection:
      (facts.lilithPoint
        ? `Black Moon Lilith is in ${facts.lilithPoint.trueSky.constellation}, house ${facts.lilithPoint.house}.`
        : "Black Moon Lilith was not calculated for this chart.") + note,
    eveSection:
      (facts.evePoint
        ? `Eve is in ${facts.evePoint.trueSky.constellation}, house ${facts.evePoint.house}.`
        : "Eve was not calculated for this chart.") + note,
    axisSynthesis: note.trim(),
  };
}

function drawCover(cursor, payload, logoImage) {
  const { page, font, boldFont } = cursor;
  const who = payload.customer || {};
  const [W, H] = PAGE_SIZE;
  const wide = W - 56;
  // centered, and only made smaller when a long name or city needs it
  const center = (value, y, biggest, face, color, room = wide) => {
    const text = String(value || "");
    let size = biggest;
    while (size > 11 && face.widthOfTextAtSize(text, size) > room) size -= 0.5;
    page.drawText(text, { x: (W - face.widthOfTextAtSize(text, size)) / 2, y, size, font: face, color });
  };
  // the logo already says Star Chart 13, so the name is only written out if the logo is missing
  if (logoImage) page.drawImage(logoImage, { x: (W - 310) / 2, y: H - 336, width: 310, height: 310 });
  else center("Star Chart 13", H - 200, 54, boldFont, ACCENT);
  center("Detailed True-Sky", H - 368, 32, boldFont, INK);
  center("Natal Reading", H - 405, 32, boldFont, INK);
  center("13 Signs \u2022 13 Houses", H - 442, 22, font, HIGHLIGHT);
  center("Ophiuchus Included", H - 470, 22, font, HIGHLIGHT);

  const top = H - 498;
  const height = 192;
  page.drawRectangle({ x: 28, y: top - height, width: wide, height, color: BOX_BG, borderColor: RULE_LIGHT, borderWidth: 1.5 });
  page.drawRectangle({ x: 28, y: top - height, width: 5, height, color: MAGENTA });
  const inside = wide - 36;
  center("Prepared for", top - 32, 18, font, MUTED);
  center(who.name || "You", top - 72, 38, boldFont, INK, inside);
  center(longDate(who.birthDate), top - 108, 24, font, INK, inside);
  center(clockTime(who.birthTime24h), top - 139, 24, font, INK, inside);
  center(who.birthLocation, top - 171, 24, font, INK, inside);

  center("Your 13 signs, 13 houses, aspects,", top - height - 38, 21, font, INK);
  center("and tropical vs. true-sky comparison", top - height - 65, 21, font, INK);
  center(`Made ${longDate(new Date().toISOString().slice(0, 10))}`, 46, 15, font, MUTED);
}

/* "1989-01-18" -> "January 18, 1989", "04:18" -> "4:18 AM" */
function longDate(value) {
  const [year, month, date] = String(value || "").split("-").map(Number);
  return date ? `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1]} ${date}, ${year}` : "";
}
function clockTime(value) {
  const [hour, minute] = String(value || "").split(":");
  return minute ? `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}` : "";
}

/* A bordered info box for the customer's birth details, instead of plain stacked
   text lines -- gives the cover page some actual visual structure rather than
   reading as a plain white page with a title and a list. */
function drawCoverInfoBox(cursor, payload) {
  const { page } = cursor;
  const c = payload.customer || {};
  const lines = [
    c.name ? `Prepared for: ${c.name}` : null,
    c.birthDate ? `Birth date: ${c.birthDate}` : null,
    c.birthTime24h ? `Birth time: ${c.birthTime24h}` : null,
    c.birthLocation ? `Birth location: ${c.birthLocation}` : null,
  ].filter(Boolean);
  const boxWidth = PAGE_SIZE[0] - MARGIN * 2;
  const boxHeight = lines.length * 20 + 24;
  const boxTop = cursor.y;
  page.drawRectangle({
    x: MARGIN,
    y: boxTop - boxHeight,
    width: boxWidth,
    height: boxHeight,
    borderColor: RULE_LIGHT,
    borderWidth: 1,
    color: BOX_BG,
  });
  page.drawRectangle({ x: MARGIN, y: boxTop - boxHeight, width: 4, height: boxHeight, color: MAGENTA });
  let y = boxTop - 20;
  lines.forEach((l) => {
    page.drawText(l, { x: MARGIN + 18, y, size: 12, font: cursor.font, color: INK });
    y -= 20;
  });
  cursor.y = boxTop - boxHeight - 14;
  page.drawText(`Generated: ${new Date().toISOString().slice(0, 10)}`, { x: MARGIN, y: cursor.y, size: 9, font: cursor.font, color: MUTED });
}

const LOGO_BADGE_SIZE = 110;

/* Embeds the Star Chart 13 badge logo once per document (not once per page --
   it only ever appears on the cover), returning null instead of throwing if
   the embed somehow fails, so a bad asset can never break PDF generation for
   a paying customer. */
async function embedLogoBadge(doc) {
  try {
    return await doc.embedPng(base64ToBytes(LOGO_BADGE_PNG_BASE64));
  } catch (e) {
    console.error("Could not embed logo badge", e.message);
    return null;
  }
}

/* Sits in the empty top-right of the cover page, clear of the title (top-left)
   and the info box (which starts well below it) -- decorative only, draws
   nothing and shifts no other cover content if the embed above failed. */
async function embedCoverLogo(doc) {
  try {
    return await doc.embedJpg(base64ToBytes(COVER_LOGO_JPG_BASE64));
  } catch (e) {
    console.error("Could not embed cover logo", e.message);
    return null;
  }
}

function drawCoverLogoBadge(page, logoImage) {
  if (!logoImage) return;
  const x = PAGE_SIZE[0] - MARGIN - LOGO_BADGE_SIZE;
  const y = PAGE_SIZE[1] - 17 - LOGO_BADGE_SIZE;
  page.drawImage(logoImage, { x, y, width: LOGO_BADGE_SIZE, height: LOGO_BADGE_SIZE });
}

/* A bold "data chip" line before a planet section's prose -- sign, degree,
   house, retrograde, and now every aspect involving that point with its
   orb, e.g. "Mercury in Ophiuchus at 14° in House 5 (conjunct Sun, orb
   6.4°; sextile Pluto, orb 2°)". displayName must match payload.aspects'
   point1/point2 naming (the human-readable name, e.g. "North Node") --
   key is the internal chart-engine name used on payload.points (e.g.
   "NorthNode") since the two don't always match. */
function drawPointDataLine(cursor, payload, key, displayName) {
  const line = pointDataLineText(payload, key, displayName);
  if (line) cursor.boldDataLine(line);
}

function pointDataLineText(payload, key, displayName) {
  const p = (payload.points || []).find((point) => point.key === key);
  if (!p) return "";
  const aspectBits = (payload.aspects || [])
    .filter((a) => a.point1 === displayName || a.point2 === displayName)
    .map((a) => {
      const other = a.point1 === displayName ? a.point2 : a.point1;
      return `${String(a.aspect || "").toLowerCase()} ${other}, orb ${a.orb}°`;
    });
  const retro = p.retrograde ? ", Retrograde" : "";
  const aspectsText = aspectBits.length ? ` (${aspectBits.join("; ")})` : "";
  return `${displayName} in ${p.trueSky.constellation} at ${Math.floor(p.trueSky.degree)}° in House ${p.house}${retro}${aspectsText}`;
}

/* Builds a point-name -> color lookup from payload.points for the aspects
   table below, since payload.aspects references points by their human-
   readable display name (e.g. "North Node") while PLANET_COLOR is keyed by
   the chart engine's internal key (e.g. "NorthNode") -- this avoids guessing
   a name-to-key transform and just reads both off the same point record. */
function buildPointColorByName(payload) {
  const map = {};
  (payload.points || []).forEach((p) => {
    map[p.name] = colorForPoint(p.key);
  });
  return map;
}

const CHART_MARGIN = 14; // this one page runs wider than the rest so the wheel and list both fit

/* The wheel alone on its own page, as wide as the page, drawn as shapes so it
   stays sharp when zoomed in. The customer's name and birth details sit big at the top. */
function drawFullWheelPage(cursor, payload) {
  cursor.newPage();
  const page = cursor.page;
  const W = PAGE_SIZE[0] - 4;
  const roof = PAGE_SIZE[1] - 38;
  page.drawRectangle({ x: 0, y: 0, width: PAGE_SIZE[0], height: roof, color: rgb(0, 0, 0) });
  cursor.label = "Your Chart";
  cursor.pageLabels[cursor.pageLabels.length - 1] = "Your Chart";
  (cursor.toc = cursor.toc || []).push({ title: "Your Chart", kicker: "", page, pageIndex: cursor.pageLabels.length - 1, y: roof });

  const who = payload.customer || {};
  const center = (value, y, biggest, font, color) => {
    const text = String(value);
    let size = biggest;
    while (size > 9 && font.widthOfTextAtSize(text, size) > PAGE_SIZE[0] - 36) size -= 0.5;
    page.drawText(text, { x: (PAGE_SIZE[0] - font.widthOfTextAtSize(text, size)) / 2, y, size, font, color });
  };
  const day = longDate(who.birthDate);
  const time = clockTime(who.birthTime24h);
  center(who.name || "Your Chart", roof - 44, 34, cursor.boldFont, INK);
  center([day, time].filter(Boolean).join(" at ") || " ", roof - 74, 18, cursor.font, HIGHLIGHT);
  center(who.birthLocation || " ", roof - 99, 18, cursor.font, HIGHLIGHT);

  const room = roof - 112 - 34;
  try {
    drawBigWheel(page, { x: 2, top: 34 + room - (room - W * 1.05) * 0.35, W, payload, font: cursor.boldFont, colors: { house: HOUSE_COLOR, sign: SIGN_COLOR, point: PLANET_COLOR, aspect: ASPECT_COLOR } });
  } catch (e) {
    console.error("Could not draw the full-size wheel", e.message);
  }
}

/* One page: the customer's wheel, a name beside it for every planet and point
   with an arrow to its symbol, and the planet list underneath. */
async function drawChartPage(doc, cursor, payload) {
  cursor.newPage();
  cursor.heading("Your Chart and Planets", 20);
  let png = null;
  if (payload.wheelImagePNG) {
    try {
      png = await doc.embedPng(base64ToBytes(payload.wheelImagePNG.split(",").pop()));
    } catch (e) {
      console.error("Could not embed wheel image", e.message);
    }
  }
  if (png) {
    cursor.y += 6;
    cursor.page.drawText("Follow each arrow to find that planet on your wheel.", { x: cursor.x, y: cursor.y, size: 11, font: cursor.font, color: MUTED });
    cursor.y -= 10;
    try {
      drawLabeledWheel(cursor, payload, png);
    } catch (e) {
      console.error("Could not label the wheel", e.message);
    }
  }
  drawPlacementsTable(cursor, payload);
}

function drawLabeledWheel(cursor, payload, png) {
  const page = cursor.page;
  const full = PAGE_SIZE[0] - CHART_MARGIN * 2;
  const w = Math.min(276, (300 * png.width) / png.height);
  const h = (png.height * w) / png.width;
  const left = CHART_MARGIN + (full - w) / 2;
  const top = cursor.y;
  page.drawRectangle({ x: CHART_MARGIN, y: top - h, width: full, height: h, color: rgb(0, 0, 0) });
  page.drawImage(png, { x: left, y: top - h, width: w, height: h });
  // the wheel's small corner text (name, city, date) is already on the cover; hide it so arrows stay clear
  const who = payload.customer || {};
  const corner = 0.03 + 0.0085 * Math.max(16, String(who.name || "").length, String(who.birthLocation || "").length);
  page.drawRectangle({ x: left, y: top - 0.064 * w, width: Math.min(0.4, corner) * w, height: 0.064 * w, color: rgb(0, 0, 0) });
  cursor.y = top - h - 20;

  const size = 9;
  const line = 10;
  const font = cursor.boldFont;
  const targets = wheelTargets(payload.points || [], payload.wheelShift).map((t) => {
    const words = t.name.split(" ");
    const tx = left + t.x * w;
    let lines = words.length < 2 ? [t.name] : [words.slice(0, -1).join(" "), words[words.length - 1]];
    // a symbol near the edge leaves little room for its arrow: one word per line
    const room = t.side < 0 ? tx - CHART_MARGIN : CHART_MARGIN + full - tx;
    if (Math.max(...lines.map((l) => font.widthOfTextAtSize(l, size))) + 18 > room) lines = words;
    return { ...t, lines, tall: lines.length * line + 3, tx, ty: top - t.y * w };
  });
  for (const side of [-1, 1]) {
    // top to bottom in the same order as the symbols, so arrows never cross
    const list = targets.filter((t) => t.side === side).sort((a, b) => b.ty - a.ty);
    let ceiling = top - 4;
    list.forEach((t) => {
      t.cy = Math.min(t.ty, ceiling - t.tall / 2);
      ceiling = t.cy - t.tall / 2;
    });
    let floor = top - h + 4;
    [...list].reverse().forEach((t) => {
      t.cy = Math.max(t.cy, floor + t.tall / 2);
      floor = t.cy + t.tall / 2;
    });
    list.forEach((t) => {
      const color = colorForPoint(t.key);
      const edge = side < 0 ? CHART_MARGIN + 3 : CHART_MARGIN + full - 3;
      const widest = Math.max(...t.lines.map((l) => font.widthOfTextAtSize(l, size)));
      t.lines.forEach((l, n) => {
        const x = side < 0 ? edge : edge - font.widthOfTextAtSize(l, size);
        page.drawText(l, { x, y: t.cy + ((t.lines.length - 1) * line) / 2 - n * line - size * 0.36, size, font, color });
      });
      const from = { x: edge - side * (widest + 3), y: t.cy };
      const dx = t.tx - from.x;
      const dy = t.ty - from.y;
      const len = Math.hypot(dx, dy) || 1;
      const [ux, uy] = [dx / len, dy / len];
      const base = { x: t.tx - ux * 4, y: t.ty - uy * 4 };
      page.drawLine({ start: from, end: base, thickness: 0.45, color });
      // arrowhead (SVG y runs down)
      page.drawSvgPath(`M${ux * 4} ${-uy * 4}L${-uy * 1.8} ${-ux * 1.8}L${uy * 1.8} ${ux * 1.8}Z`, { x: base.x, y: base.y, color });
    });
  }
}

const GRID_LINE = rgb(0.46, 0.33, 0.66); // the lines between the boxes of a table
const GRID_HEAD = rgb(0.2, 0.09, 0.33); // title boxes

/* One row of boxes, its top edge at `top`. A cell is { text, glyph, color, align, bold, size }. */
function gridRow(cursor, x, top, widths, cells, { height, size = 12, fill, glyphScale = 0.12, line = GRID_LINE }) {
  const page = cursor.page;
  const mid = top - height / 2;
  cells.forEach((cell, n) => {
    const w = widths[n];
    page.drawRectangle({ x, y: top - height, width: w, height, color: cell.fill || fill, borderColor: line, borderWidth: 0.8 });
    const s = cell.size || size;
    const font = cell.bold === false ? cursor.font : cursor.boldFont;
    const text = String(cell.text ?? "");
    let at = x + 5;
    if (cell.glyph) {
      if (cell.glyph.length <= 2) page.drawText(cell.glyph, { x: at - 1, y: mid - s * 0.3, size: s * 0.8, font, color: cell.color });
      else page.drawSvgPath(cell.glyph, { x: at + 6, y: mid, scale: glyphScale, color: cell.color });
      at += 16;
    } else if (cell.align === "center") at = x + (w - font.widthOfTextAtSize(text, s)) / 2;
    if (text) page.drawText(text, { x: at, y: mid - s * 0.36, size: s, font, color: cell.color || INK });
    x += w;
  });
  return top - height;
}
const pointGlyph = (key) => POINT_GLYPH[key] || (key === "Ascendant" ? "As" : key === "MC" ? "Mc" : key === "IC" ? "Ic" : "");

/* The planet list: symbol, name, sign, degree, house (in the wheel's house
   colors) and a red Rx under "Retrograde". */
// 31.99 -> 31°59' -- cut, not rounded, like the table on the site
function degreeMinutes(value) {
  const minutes = Math.floor(Number(value) * 60 + 1e-6);
  return `${Math.floor(minutes / 60)}\u00b0${String(minutes % 60).padStart(2, "0")}'`;
}
function drawPlacementsTable(cursor, payload) {
  const points = payload.points || [];
  const widths = [43, 135, 103, 47, 64];
  let top = cursor.y + 12;
  const height = Math.max(16, Math.min(24, (top - MARGIN + 4) / (points.length + 1)));
  const head = (text, align) => ({ text, align, size: 10.5 });
  top = gridRow(cursor, CHART_MARGIN, top, widths, [head("House", "center"), head("Point"), head("Sign"), head("Degree", "center"), head("Retrograde", "center")], { height, fill: GRID_HEAD });
  points.forEach((p, i) => {
    const sign = p.trueSky.constellation;
    top = gridRow(
      cursor,
      CHART_MARGIN,
      top,
      widths,
      [
        { text: p.house, align: "center", color: colorForHouse(p.house) },
        { glyph: pointGlyph(p.key), text: p.name, color: colorForPoint(p.key) },
        { glyph: SIGN_GLYPH[sign], text: sign, color: colorForSign(sign) },
        { text: degreeMinutes(p.trueSky.degree), align: "center", bold: false },
        { text: p.retrograde ? "Rx" : "", align: "center", color: RX_RED },
      ],
      { height, size: 12.5, fill: i % 2 ? BOX_BG : PAGE_BG, glyphScale: 0.128 }
    );
  });
  cursor.y = top - 22;
}

function drawAllHousesTable(cursor, facts) {
  // One row for each planet or point, with its house number in one tall box
  // beside all the rows of that house. Sized so all 13 houses stay on one page.
  const houses = Array.from({ length: 13 }, (_, i) => ({ number: i + 1, points: facts.houseOccupants[i + 1] || [] }));
  const rows = houses.reduce((sum, h) => sum + Math.max(1, h.points.length), 0);
  const widths = [56, 146, 118, 72];
  let top = cursor.y + 10;
  const height = Math.max(16, Math.min(27, (top - MARGIN) / (rows + 1)));
  const head = (text, align) => ({ text, align, size: 11.5 });
  top = gridRow(cursor, CHART_MARGIN, top, widths, [head("House", "center"), head("Point"), head("Sign"), head("Degree", "center")], { height, fill: GRID_HEAD });
  const rest = widths.slice(1);
  houses.forEach(({ number, points }, i) => {
    const fill = i % 2 ? BOX_BG : PAGE_BG;
    const tall = height * Math.max(1, points.length);
    gridRow(cursor, CHART_MARGIN, top, [widths[0]], [{ text: number, align: "center", color: colorForHouse(number), size: points.length > 1 ? 24 : 16 }], { height: tall, fill });
    if (!points.length) {
      top = gridRow(cursor, CHART_MARGIN + widths[0], top, [rest[0] + rest[1] + rest[2]], [{ text: "Empty", color: MUTED, bold: false }], { height, size: 12.5, fill });
      return;
    }
    points.forEach((p) => {
      const sign = p.trueSky.constellation;
      const cells = [
        { glyph: pointGlyph(p.key), text: p.name, color: colorForPoint(p.key) },
        { glyph: SIGN_GLYPH[sign], text: sign, color: colorForSign(sign) },
        { text: degreeMinutes(p.trueSky.degree), align: "center", bold: false },
      ];
      top = gridRow(cursor, CHART_MARGIN + widths[0], top, rest, cells, { height, size: 13, fill, glyphScale: 0.13 });
    });
  });
  cursor.y = top - 24;
}

// Same order as the aspects list on the site; any other type goes after these.
const ASPECT_ORDER = ["Conjunction", "Opposition", "Trine", "Sextile", "Square", "Quincunx"];

/* Grouped by aspect, like the "MAJOR ASPECTS" list on the site: all the
   conjunctions, then oppositions, trines, sextiles and squares, each under its
   own title in that aspect's color, closest orb first. */
function drawAspectsTable(cursor, payload) {
  const groups = new Map();
  (payload.aspects || []).forEach((a) => groups.set(a.aspect, [...(groups.get(a.aspect) || []), a]));
  const rank = (name) => (ASPECT_ORDER.includes(name) ? ASPECT_ORDER.indexOf(name) : ASPECT_ORDER.length);
  const types = [...groups.keys()].sort((a, b) => rank(a) - rank(b));

  if (!types.length) return;

  // Starts its own page, never sharing with the planets. Under each pair is one
  // sentence on what it means, so the list runs over as many pages as it needs.
  cursor.newPage();
  cursor.heading("Your Aspects", 20);
  const GAP = 8;
  const colorByName = buildPointColorByName(payload);
  const keyByName = { "Imum Coeli": "IC", ...Object.fromEntries((payload.points || []).map((p) => [p.name, p.key])) };
  const widths = [170, 170, 52];
  const wide = widths[0] + widths[1] + widths[2];
  const height = 19;
  const size = 12; // the sentence
  const line = 14.5;
  const x = CHART_MARGIN;
  let top = cursor.y + 12;
  const title = (type, more) => {
    const text = `${type === "Quincunx" ? "Quincunxes" : `${type}s`}${more ? ", continued" : ""}`;
    top = gridRow(cursor, x, top, [wide - 52, 52], [{ text, color: colorForAspect(type), size: 13.5 }, { text: "Orb", align: "center", size: 10.5 }], { height: 21, fill: GRID_HEAD });
  };
  const nextPage = () => {
    cursor.newPage();
    cursor.heading("Your Aspects \u2013 continued", 16, { toc: false });
    top = cursor.y + 12;
  };
  const wrap = (text) => {
    const lines = [""];
    text.split(" ").forEach((word) => {
      const longer = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (cursor.font.widthOfTextAtSize(longer, size) > wide - 16) lines.push(word);
      else lines[lines.length - 1] = longer;
    });
    return lines;
  };
  types.forEach((type, n) => {
    const list = groups.get(type).sort((a, b) => Number(a.orb) - Number(b.orb));
    const rows = list.map((a, i) => ({ a, lines: wrap(aspectMeaning(a, i)) }));
    const tall = ({ lines }) => height + lines.length * line + 7;
    if (n) top -= GAP;
    if (top - 21 - tall(rows[0]) < MARGIN - 6) nextPage(); // a title never sits alone at the bottom
    title(type);
    rows.forEach((row, i) => {
      if (top - tall(row) < MARGIN - 6) {
        nextPage();
        title(type, true);
      }
      const { a, lines } = row;
      const fill = i % 2 ? BOX_BG : PAGE_BG;
      const point = (name) => ({ glyph: pointGlyph(keyByName[name]), text: name, color: colorByName[name] || INK });
      top = gridRow(cursor, x, top, widths, [point(a.point1), point(a.point2), { text: `${a.orb}\u00b0`, align: "center", bold: false }], { height, size: 12.5, fill });
      const under = lines.length * line + 7;
      gridRow(cursor, x, top, [wide], [{ text: "" }], { height: under, fill });
      lines.forEach((text, k) => cursor.page.drawText(text, { x: x + 8, y: top - 14 - k * line, size, font: cursor.font, color: INK }));
      top -= under;
    });
  });
  cursor.y = top - 22;
}

/* Side by side, with the symbols and colors from the wheel: each point's sign
   and house on a usual 12-sign, 12-house chart, then in the true sky with 13.
   The 12 houses are equal 30-degree houses from the Ascendant, the same as the
   12 vs 13 comparison on the site (sc13CompareTropicalHouseOfCW in compare.js). */
function drawTropicalComparisonTable(cursor, payload) {
  const points = payload.points || [];
  const asc = points.find((p) => p.key === "Ascendant");
  const house12 = (p) => (asc ? Math.floor(((((p.longitude - asc.longitude) % 360) + 360) % 360) / 30) + 1 : "");
  const signs = points.filter((p) => p.trueSky.constellation !== p.tropical.sign).length;
  const houses = asc ? points.filter((p) => house12(p) !== Number(p.house)).length : 0;
  cursor.boldDataLine(`Changed: ${signs} of ${points.length} signs${asc ? `, ${houses} of ${points.length} houses` : ""}`);
  const height = 20;
  const line = rgb(0.62, 0.6, 0.68); // soft white between the cells
  cursor.ensureSpace((points.length + 2) * height + 10);

  // boxes run wider than the card so both charts fit side by side
  const widths = [114, 103, 36, 103, 36];
  const start = cursor.y + 10;
  const cyan = readable(rgb(0, 0.941, 1));
  const [goldTint, cyanTint] = [rgb(0.25, 0.17, 0.12), rgb(0.03, 0.19, 0.25)]; // title boxes of the two charts
  let top = gridRow(
    cursor,
    CHART_MARGIN,
    start,
    [114, 139, 139],
    [{ text: "", fill: GRID_HEAD }, { text: "Tropical: 12 signs", align: "center", color: HIGHLIGHT, fill: goldTint }, { text: "True Sky: 13 signs", align: "center", color: cyan, fill: cyanTint }],
    { height, size: 11.5, line }
  );
  const head = (text, fill, align) => ({ text, fill, align, size: 10 });
  top = gridRow(cursor, CHART_MARGIN, top, widths, [head("Point", GRID_HEAD), head("Sign", goldTint), head("House", goldTint, "center"), head("Sign", cyanTint), head("House", cyanTint, "center")], { height, line });
  points.forEach((p, i) => {
    const [was, now] = [p.tropical.sign, p.trueSky.constellation];
    top = gridRow(
      cursor,
      CHART_MARGIN,
      top,
      widths,
      [
        { glyph: pointGlyph(p.key), text: p.name, color: colorForPoint(p.key) },
        { glyph: SIGN_GLYPH[was], text: `${was} ${Math.floor(p.tropical.degree)}\u00b0`, color: colorForSign(was) },
        { text: house12(p), align: "center", color: colorForHouse(house12(p)) },
        { glyph: SIGN_GLYPH[now], text: `${now} ${Math.floor(p.trueSky.degree)}\u00b0`, color: colorForSign(now) },
        { text: p.house, align: "center", color: colorForHouse(p.house) },
      ],
      { height, size: 10.5, fill: i % 2 ? BOX_BG : PAGE_BG, glyphScale: 0.11, line }
    );
  });
  // bright white boxes: one around the points, one around each chart, one around their titles
  const box = (dx, width, from, to) => cursor.page.drawRectangle({ x: CHART_MARGIN + dx, y: to, width, height: from - to, borderColor: rgb(1, 1, 1), borderWidth: 1.8 });
  [[0, 114], [114, 139], [253, 139]].forEach(([dx, width]) => {
    box(dx, width, start, top);
    box(dx, width, start, start - height * 2);
  });
  cursor.y = top - 24;
}

function drawDisclaimer(cursor, small = false) {
  cursor.spacer(6);
  if (!small) cursor.ensureSpace(150); // keep the title and its short paragraph on one page
  if (small) cursor.smallHeading("Framework & Disclaimer");
  else cursor.heading("Framework & Disclaimer", 17);
  cursor.paragraph(
    "Star Chart 13 calculates placements against the real astronomical positions of the 13 constellations " +
      "the ecliptic actually passes through (including Ophiuchus), verified against astronomy references " +
      "such as Sky Map and Stellarium — that part is astronomical fact. The interpretations in this reading " +
      "are an astrological framework applied to those facts, offered for reflection and entertainment purposes.",
    small ? 11 : 12,
    small ? 15 : 17
  );
}

/* Running header (section name) and footer (Page X of Y) on every page but the
   cover, with a thin accent rule -- the calm replacement for the old neon band. */
function drawRunningHeaders(doc, cursor) {
  const pages = doc.getPages();
  const labels = cursor.pageLabels || [];
  let last = "";
  pages.forEach((page, i) => {
    const label = labels[i] || last;
    last = label;
    if (i === 0) return;
    const size = 9;
    let text = label;
    while (text.length > 4 && cursor.font.widthOfTextAtSize(text, size) > PAGE_SIZE[0] - MARGIN * 2 - 90) text = text.slice(0, -2) + "…";
    page.drawText(text, { x: MARGIN, y: PAGE_SIZE[1] - 30, size, font: cursor.font, color: MUTED });
    const brand = "Star Chart 13";
    page.drawText(brand, { x: PAGE_SIZE[0] - MARGIN - cursor.boldFont.widthOfTextAtSize(brand, size), y: PAGE_SIZE[1] - 30, size, font: cursor.boldFont, color: MUTED });
    page.drawLine({ start: { x: MARGIN, y: PAGE_SIZE[1] - 38 }, end: { x: PAGE_SIZE[0] - MARGIN, y: PAGE_SIZE[1] - 38 }, thickness: 0.6, color: RULE_LIGHT });
    const foot = `Page ${i + 1} of ${pages.length}`;
    page.drawText(foot, { x: PAGE_SIZE[0] - MARGIN - cursor.font.widthOfTextAtSize(foot, size), y: 16, size, font: cursor.font, color: MUTED });
  });
}

/* One-page table of contents after the cover; every row is a tap target that
   jumps to that section. */
function drawTableOfContents(doc, cursor, page) {
  const entries = cursor.toc || [];
  const titleSize = 22;
  let y = PAGE_SIZE[1] - TOP_MARGIN - 6;
  page.drawText("Contents", { x: MARGIN, y, size: titleSize, font: cursor.boldFont, color: readable(ACCENT) });
  y -= 12;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + 46, y }, thickness: 2, color: MAGENTA });
  y -= 26;
  const avail = y - MARGIN;
  const rowH = Math.min(24, Math.floor(avail / Math.max(entries.length, 1)));
  const size = Math.min(13.5, rowH - 7);
  entries.forEach((e, i) => {
    const num = String(e.pageIndex + 1);
    const label = e.kicker ? `${e.kicker.replace("SECTION ", "")}. ${e.title}` : e.title;
    if (i % 2 === 1) page.drawRectangle({ x: MARGIN - 4, y: y - 6, width: PAGE_SIZE[0] - MARGIN * 2 + 8, height: rowH, color: CARD_BG });
    page.drawText(label, { x: MARGIN, y, size, font: e.kicker ? cursor.font : cursor.boldFont, color: INK });
    page.drawText(num, { x: PAGE_SIZE[0] - MARGIN - cursor.font.widthOfTextAtSize(num, size), y, size, font: cursor.font, color: HIGHLIGHT });
    const link = doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [MARGIN - 4, y - 6, PAGE_SIZE[0] - MARGIN + 4, y - 6 + rowH],
      Border: [0, 0, 0],
      Dest: [e.page.ref, PDFName.of("XYZ"), PDFNull, Math.min(e.y, PAGE_SIZE[1]), PDFNull],
    });
    page.node.addAnnot(doc.context.register(link));
    y -= rowH;
  });
}

function drawPageNumbers(doc, font) {
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    const size = 9;
    const width = font.widthOfTextAtSize(label, size);
    page.drawText(label, { x: PAGE_SIZE[0] - MARGIN - width, y: 28, size, font, color: MUTED });
  });
}

/* Used only when the AI call fails entirely (network/API outage). Every field is
   built directly from the deterministic chart facts so the customer still gets a
   complete, factually-correct — if less literary — PDF instead of nothing. */
function fallbackSections(payload, facts) {
  const note =
    " (The full written interpretation for this section couldn't be generated automatically this time — " +
    "the data above is complete and accurate, and Star Chart 13 will follow up with the full narrative.)";
  const asc = facts.ascendant;
  return {
    chartGlance: (asc ? `Your Ascendant is in ${asc.constellation} ${Math.floor(asc.degree)}°.` : "") + note,
    ophiuchusSection: facts.hasOphiuchus
      ? `Ophiuchus placements: ${describeOccupants(facts.ophiuchusPlacements)}.` + note
      : "None of your calculated placements fall within Ophiuchus in this chart.",
    house13Section: `13th house occupants: ${describeOccupants(facts.house13Occupants)}.` + note,
    sunSection: note.trim(),
    ascendantSection: note.trim(),
    moonSection: note.trim(),
    mercurySection: note.trim(),
    venusSection: note.trim(),
    marsSection: note.trim(),
    jupiterSection: note.trim(),
    saturnSection: note.trim(),
    northNodeSection: note.trim(),
    southNodeSection: note.trim(),
    midheavenSection: note.trim(),
    uranusSection: note.trim(),
    neptuneSection: note.trim(),
    plutoSection: note.trim(),
    chironSection: note.trim(),
    lilithEveAxis: facts.hasLilithOrEve ? note.trim() : "Lilith and Eve were not calculated for this chart.",
    allHousesNarrative: note.trim(),
    aspectPatterns: note.trim(),
    tropicalDifferential: `${facts.changedSignPlacements.length} placement(s) changed sign between tropical and true sky.` + note,
    integratedSynthesis: note.trim(),
  };
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
