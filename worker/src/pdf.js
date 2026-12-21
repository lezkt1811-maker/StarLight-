import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { SANS_REGULAR_TTF_BASE64, SANS_BOLD_TTF_BASE64 } from "./fonts.js";
import { deriveChartFacts, describeOccupants, describeStelliums } from "./facts.js";
import { LOGO_BADGE_PNG_BASE64 } from "./logo.js";

const PAGE_SIZE = [420, 720]; // narrow, phone-shaped page: the same type reads ~1.5x larger on a phone screen
const MARGIN = 36; // 3/4-inch margins: comfortable for print, more room for larger type on a phone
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
const RX_RED = rgb(1.0, 0.42, 0.42); // retrograde marker — matches the site's "Rx" flag color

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

function colorForPoint(key) {
  return PLANET_COLOR[key] || INK;
}
function colorForSign(name) {
  return SIGN_COLOR[name] || MUTED;
}
function colorForAspect(name) {
  return ASPECT_COLOR[name] || HIGHLIGHT;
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
    this.y = PAGE_SIZE[1] - MARGIN;
    this.drawPageBackground();
    this.drawTopBand();
    this.drawStarBorder();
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
    return MARGIN + (this.inset || 0);
  }
  get width() {
    return PAGE_SIZE[0] - MARGIN * 2 - (this.inset || 0) * 2;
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
    const between = 16;
    const full = PAGE_SIZE[1] - MARGIN * 2;
    const pageTop = PAGE_SIZE[1] - MARGIN;
    const noopPage = { drawText: () => {}, drawRectangle: () => {}, drawLine: () => {}, drawSvgPath: () => {}, drawImage: () => {} };
    // Dry run from a given start y, with real page breaks simulated, to find
    // where the card ends and how many pages it covers -- nothing is drawn.
    const simulate = (startY) => {
      const saved = { page: this.page, y: this.y, newPage: this.newPage };
      let pages = 0;
      let draws = 0;
      let firstPageDraws = -1;
      this.page = { ...noopPage, drawText: () => draws++ };
      this.newPage = () => {
        if (pages === 0) firstPageDraws = draws;
        pages++;
        this.y = pageTop;
      };
      this.inset = pad;
      this.y = startY - pad;
      draw();
      const endY = this.y;
      this.page = saved.page;
      this.y = saved.y;
      this.newPage = saved.newPage;
      return { pages, endY, firstPageDraws };
    };
    // Height of the card if it had unlimited room (no page breaks).
    const unbroken = simulate(1e6);
    const h = 1e6 - unbroken.endY + 16;
    const atTop = pageTop - this.y < 1;
    const room = this.y - MARGIN;
    if (h > room) {
      // Doesn't fit in the space left. A short section moves to the next page
      // whole. A longer one starts right here when a fair part of the page is
      // free and continues on the next page, so pages fill evenly -- unless
      // that would leave only a line or two of it alone on the next page.
      let splitHere = !atTop && h > full * 0.25 && room > full * 0.25;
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
    const lastBottom = run.endY - pad + 16;
    const paint = (top, bottom) => {
      this.page.drawRectangle({ x: MARGIN, y: bottom, width: PAGE_SIZE[0] - MARGIN * 2, height: top - bottom, color: CARD_BG });
      this.page.drawRectangle({ x: MARGIN, y: bottom, width: 3, height: top - bottom, color: MAGENTA });
    };
    // Each page the card covers gets its panel painted first (before the
    // text), so the box looks the same whether or not it continues.
    paint(fillTop, run.pages ? MARGIN - 8 : lastBottom);
    let remaining = run.pages;
    const realNewPage = this.newPage;
    this.newPage = () => {
      realNewPage.call(this);
      remaining--;
      paint(pageTop + 10, remaining > 0 ? MARGIN - 8 : lastBottom);
    };
    this.inset = pad;
    this.y = start - pad;
    draw();
    this.newPage = realNewPage;
    this.inset = 0;
    this.y = lastBottom - between;
  }
  ensureSpace(height) {
    if (this.y - height >= MARGIN) return;
    this.newPage();
  }
  heading(text, size = 18, opts = {}) {
    // a title never sits at the bottom of a page without some content under it
    this.ensureSpace(size * 2 + 60 + 66);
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
  paragraph(text, size = 15.5, lineHeight = 22) {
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
    this.y -= 13;
  }
  /* AI-written sections come back as one string with blank lines between paragraphs
     (the prompt asks for that). paragraph() alone would collapse those -- it only
     wraps on word boundaries -- so this splits on blank lines first and renders each
     paragraph separately, with its own trailing gap, instead of one dense block. */
  sectionText(text, size = 15.5, lineHeight = 22) {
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
  boldDataLine(text, size = 14, lineHeight = 19) {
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
    const rowHeight = size + 10;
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
    const top = PAGE_SIZE[1] - MARGIN;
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
    const full = PAGE_SIZE[1] - MARGIN * 2;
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
  const logoImage = await embedLogoBadge(doc);

  drawCover(cursor, payload, logoImage);

  if (payload.wheelImagePNG) {
    try {
      await drawWheelImage(doc, cursor, payload);
    } catch (e) {
      console.error("Could not embed wheel image", e.message);
    }
  }

  // Right under the wheel, same as the free chart page itself: the full
  // color-coded placements table and major-aspects list, not just the wheel
  // image on its own with no supporting data anywhere near it.
  drawPlacementsTable(cursor, payload);
  drawAspectsTable(cursor, payload);

  cursor.sectionBreak();
  // the written reading starts on a fresh page, after the tables
  if (PAGE_SIZE[1] - MARGIN - cursor.y > 1) cursor.newPage();
  cursor.card(() => {
    cursor.heading("Your True-Sky Chart at a Glance", 18, { kicker: "SECTION 1" });
    // fact line first, like the planet sections, so it never ends up alone on a page
    if (facts.hasStelliums) {
      cursor.boldDataLine(`Stelliums detected: ${describeStelliums(facts.stelliums)}`);
    }
    cursor.sectionText(sections.chartGlance);
  });

  cursor.card(() => {
    cursor.heading("Ophiuchus: The Hidden Thirteenth Sign", 18, { kicker: "SECTION 2" });
    cursor.sectionText(sections.ophiuchusSection);
  });

  cursor.card(() => {
    cursor.heading("The 13th House", 18, { kicker: "SECTION 3" });
    cursor.boldDataLine(`Occupants: ${describeOccupants(facts.house13Occupants)}`);
    cursor.sectionText(sections.house13Section);

    // Every planet and point below gets its own heading and its own section --
    // never two points folded into one paragraph the way "Core Self: Sun &
    // Ascendant" or "Outer Planets: Uranus, Neptune & Pluto" used to.
  });

  cursor.card(() => {
    cursor.heading("Sun", 18, { kicker: "SECTION 4" });
    drawPointDataLine(cursor, payload, "Sun", "Sun");
    cursor.sectionText(sections.sunSection);
  });

  cursor.card(() => {
    cursor.heading("Ascendant", 18, { kicker: "SECTION 5" });
    drawPointDataLine(cursor, payload, "Ascendant", "Ascendant");
    cursor.sectionText(sections.ascendantSection);
  });

  cursor.card(() => {
    cursor.heading("Moon", 18, { kicker: "SECTION 6" });
    drawPointDataLine(cursor, payload, "Moon", "Moon");
    cursor.sectionText(sections.moonSection);
  });

  cursor.card(() => {
    cursor.heading("Mercury", 18, { kicker: "SECTION 7" });
    drawPointDataLine(cursor, payload, "Mercury", "Mercury");
    cursor.sectionText(sections.mercurySection);
  });

  cursor.card(() => {
    cursor.heading("Venus", 18, { kicker: "SECTION 8" });
    drawPointDataLine(cursor, payload, "Venus", "Venus");
    cursor.sectionText(sections.venusSection);
  });

  cursor.card(() => {
    cursor.heading("Mars", 18, { kicker: "SECTION 9" });
    drawPointDataLine(cursor, payload, "Mars", "Mars");
    cursor.sectionText(sections.marsSection);
  });

  cursor.card(() => {
    cursor.heading("Jupiter", 18, { kicker: "SECTION 10" });
    drawPointDataLine(cursor, payload, "Jupiter", "Jupiter");
    cursor.sectionText(sections.jupiterSection);
  });

  cursor.card(() => {
    cursor.heading("Saturn", 18, { kicker: "SECTION 11" });
    drawPointDataLine(cursor, payload, "Saturn", "Saturn");
    cursor.sectionText(sections.saturnSection);
  });

  cursor.card(() => {
    cursor.heading("North Node", 18, { kicker: "SECTION 12" });
    drawPointDataLine(cursor, payload, "NorthNode", "North Node");
    cursor.sectionText(sections.northNodeSection);
  });

  cursor.card(() => {
    cursor.heading("South Node", 18, { kicker: "SECTION 13" });
    drawPointDataLine(cursor, payload, "SouthNode", "South Node");
    cursor.sectionText(sections.southNodeSection);
  });

  cursor.card(() => {
    cursor.heading("Midheaven", 18, { kicker: "SECTION 14" });
    drawPointDataLine(cursor, payload, "MC", "Midheaven");
    cursor.sectionText(sections.midheavenSection);
  });

  cursor.card(() => {
    cursor.heading("Uranus", 18, { kicker: "SECTION 15" });
    drawPointDataLine(cursor, payload, "Uranus", "Uranus");
    cursor.sectionText(sections.uranusSection);
  });

  cursor.card(() => {
    cursor.heading("Neptune", 18, { kicker: "SECTION 16" });
    drawPointDataLine(cursor, payload, "Neptune", "Neptune");
    cursor.sectionText(sections.neptuneSection);
  });

  cursor.card(() => {
    cursor.heading("Pluto", 18, { kicker: "SECTION 17" });
    drawPointDataLine(cursor, payload, "Pluto", "Pluto");
    cursor.sectionText(sections.plutoSection);
  });

  cursor.card(() => {
    cursor.heading("Chiron", 18, { kicker: "SECTION 18" });
    drawPointDataLine(cursor, payload, "Chiron", "Chiron");
    cursor.sectionText(sections.chironSection);
  });

  cursor.card(() => {
    cursor.heading("Lilith and Eve Axis", 18, { kicker: "SECTION 19" });
    cursor.sectionText(sections.lilithEveAxis);
  });

  cursor.card(() => {
    cursor.heading("All 13 Houses", 18, { kicker: "SECTION 20" });
    drawAllHousesTable(cursor, facts);
    cursor.spacer(16);
    cursor.sectionText(sections.allHousesNarrative);
  });

  cursor.card(() => {
    cursor.heading("Major Aspect Patterns", 18, { kicker: "SECTION 21" });
    cursor.sectionText(sections.aspectPatterns);
  });

  cursor.card(() => {
    cursor.heading("Tropical vs. True Sky", 18, { kicker: "SECTION 22" });
    drawTropicalComparisonTable(cursor, payload);
    cursor.spacer(16);
    cursor.sectionText(sections.tropicalDifferential);
  });

  cursor.card(() => {
    cursor.heading("Integrated Synthesis", 18, { kicker: "SECTION 23" });
    cursor.sectionText(sections.integratedSynthesis);
  });

  drawDisclaimer(cursor);

  drawPageNumbers(doc, font);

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
  drawPageNumbers(doc, font);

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
  const { page } = cursor;
  drawCoverLogoBadge(page, logoImage);
  cursor.y = PAGE_SIZE[1] - 220;
  page.drawText("Star Chart 13", { x: MARGIN, y: cursor.y, size: 30, font: cursor.boldFont, color: ACCENT });
  cursor.y -= 10;
  page.drawLine({ start: { x: MARGIN, y: cursor.y }, end: { x: MARGIN + 70, y: cursor.y }, thickness: 2.5, color: MAGENTA });
  cursor.y -= 24;
  page.drawText("Detailed True-Sky Natal Reading", { x: MARGIN, y: cursor.y, size: 15, font: cursor.font, color: INK });
  cursor.y -= 22;
  page.drawText("13 Signs • 13 Houses • Ophiuchus Included", { x: MARGIN, y: cursor.y, size: 10, font: cursor.font, color: MUTED });
  cursor.y -= 40;

  drawCoverInfoBox(cursor, payload);

  cursor.y -= 20;
  page.drawText(
    "Your 13 signs, all 13 houses, major aspects, and your tropical vs. true-sky differential.",
    { x: MARGIN, y: cursor.y, size: 10, font: cursor.font, color: MUTED }
  );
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
function drawCoverLogoBadge(page, logoImage) {
  if (!logoImage) return;
  const x = PAGE_SIZE[0] - MARGIN - LOGO_BADGE_SIZE;
  const y = PAGE_SIZE[1] - 17 - LOGO_BADGE_SIZE;
  page.drawImage(logoImage, { x, y, width: LOGO_BADGE_SIZE, height: LOGO_BADGE_SIZE });
}

async function drawWheelImage(doc, cursor, payload) {
  const base64 = payload.wheelImagePNG.split(",").pop();
  const bytes = base64ToBytes(base64);
  const png = await doc.embedPng(bytes);
  cursor.newPage();
  cursor.heading("Your Natal Wheel");
  const maxWidth = PAGE_SIZE[0] - MARGIN * 2;
  const maxHeight = cursor.y - MARGIN;
  const scale = Math.min(maxWidth / png.width, maxHeight / png.height, 1);
  const w = png.width * scale;
  const h = png.height * scale;
  cursor.page.drawImage(png, { x: MARGIN + (maxWidth - w) / 2, y: cursor.y - h, width: w, height: h });
  cursor.y -= h + 10;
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

/* Mirrors the color-coded placements table shown directly under the free
   chart wheel on the site itself: each point's name in its own planet
   color, its true-sky and tropical sign/constellation in that sign's color,
   and retrograde flagged in red -- not the plain monochrome table this used
   to be. */
/* "Your Planets" -- the simple list first, like the planet list on the site:
   big type, only what you need to read a placement (point, true-sky sign,
   degree, house, Rx). The tropical comparison is left for the 12 vs 13
   section later in the reading. Always starts on its own page. */
function drawPlacementsTable(cursor, payload) {
  const size = 15;
  const points = payload.points || [];
  cursor.newPage();
  cursor.heading("Your Planets", 20);
  const widths = [146, 100, 42, 42, 18];
  cursor.row(["Point", "Sign", "Deg", "House", ""], widths, { bold: true, size: 14 });
  points.forEach((p, i) => {
    cursor.coloredRow(
      [
        { text: p.name, color: colorForPoint(p.key), bold: true },
        { text: p.trueSky.constellation, color: colorForSign(p.trueSky.constellation), bold: true },
        { text: `${Math.floor(p.trueSky.degree)}\u00b0`, color: INK },
        { text: p.house, color: INK },
        { text: p.retrograde ? "Rx" : "", color: RX_RED, bold: true },
      ],
      widths,
      { band: i % 2 === 1, size }
    );
  });
}

function drawAllHousesTable(cursor, facts) {
  cursor.spacer(6);
  const widths = [50, cursor.width - 50];
  // Start the table under its title (header + a few rows); the rest may continue.
  cursor.ensureSpace(4 * 24 + 20);
  cursor.row(["House", "Occupants"], widths, { bold: true, size: 13.5 });
  for (let h = 1; h <= 13; h++) {
    cursor.wrappedRow(h, describeOccupants(facts.houseOccupants[h]), widths, { band: h % 2 === 0 });
  }
}

/* Mirrors the "✦ MAJOR ASPECTS ✦" list shown directly under the placements
   table on the site itself: each point in its own planet color, the aspect
   name in that aspect's color (pink for conjunction/opposition, cyan for
   trine, etc.) -- not a plain monochrome table. */
function drawAspectsTable(cursor, payload) {
  // Same full-width, color-coded table style as the Placements Reference above.
  const size = 13;
  cursor.spacer(14);
  cursor.ensureSpace(20 + 30 + 4 * (size + 10));
  cursor.heading("Your Aspects", 20);
  const colorByName = buildPointColorByName(payload);
  const widths = [118, 80, 120, 30];
  const header = () => cursor.row(["Point 1", "Aspect", "Point 2", "Orb"], widths, { bold: true, size: 13 });
  header();
  (payload.aspects || []).forEach((a, i) => {
    // when the list continues onto a new page, repeat the column labels there
    if (cursor.y - (size + 10) < MARGIN) {
      cursor.newPage();
      cursor.heading("Your Aspects \u2013 continued", 16);
      header();
    }
    cursor.coloredRow(
      [
        { text: a.point1, color: colorByName[a.point1] || INK, bold: true },
        { text: a.aspect, color: colorForAspect(a.aspect), bold: true },
        { text: a.point2, color: colorByName[a.point2] || INK, bold: true },
        { text: `${a.orb}\u00b0` },
      ],
      widths,
      { band: i % 2 === 1, size }
    );
  });
}

function drawTropicalComparisonTable(cursor, payload) {
  cursor.spacer(6);
  const widths = [102, 88, 88, 42];
  // keep the header with at least a few rows; the rest may continue
  cursor.ensureSpace(5 * 23);
  cursor.row(["Point", "Tropical", "True Sky", "Changed"], widths, { bold: true, size: 12.5 });
  (payload.tropicalComparison || []).forEach((c, i) => {
    cursor.row(
      [c.point, `${c.tropicalSign} ${Math.floor(c.tropicalDegree)}°`, `${c.trueSkyConstellation} ${Math.floor(c.trueSkyDegree)}°`, c.changedSign ? "Yes" : ""],
      widths,
      { band: i % 2 === 1, size: 13 }
    );
  });
}

function drawDisclaimer(cursor) {
  cursor.spacer(6);
  cursor.ensureSpace(150); // keep the title and its short paragraph on one page
  cursor.heading("Framework & Disclaimer", 17);
  cursor.paragraph(
    "Star Chart 13 calculates placements against the real astronomical positions of the 13 constellations " +
      "the ecliptic actually passes through (including Ophiuchus), verified against astronomy references " +
      "such as Sky Map and Stellarium — that part is astronomical fact. The interpretations in this reading " +
      "are an astrological framework applied to those facts, offered for reflection and entertainment purposes.",
    9.5,
    13
  );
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
