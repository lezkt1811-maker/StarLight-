/* One plain sentence for every aspect in the reading's list. Written here once,
   so it costs nothing per order and never depends on the AI. Each point has a
   short phrase for what it stands for; each aspect type has several ways of
   saying how two points get along, used in turn so the list doesn't repeat. */
const THEME = {
  Sun: "your sense of who you are",
  Moon: "your emotional side",
  Mercury: "the way you think",
  Venus: "the way you love",
  Mars: "your drive",
  Jupiter: "your optimism",
  Saturn: "your discipline",
  Uranus: "your need for freedom",
  Neptune: "your imagination",
  Pluto: "your inner power",
  Chiron: "your gift for healing",
  NorthNode: "your path forward",
  SouthNode: "what you already know by heart",
  Ascendant: "the way people first see you",
  MC: "your public path",
  IC: "your home life",
  BlackMoonLilith: "the part of you that won't bow",
  Eve: "your hunger to know",
  PartOfFortune: "your natural luck",
  PartOfSpirit: "your sense of purpose",
};
const BY_NAME = {
  "North Node": "NorthNode", "South Node": "SouthNode", Midheaven: "MC", "Imum Coeli": "IC",
  "Black Moon Lilith": "BlackMoonLilith", "Part of Fortune": "PartOfFortune", "Part of Spirit": "PartOfSpirit",
};

// These pairs face each other in every chart, so they get their own sentence.
const ALWAYS_OPPOSITE = {
  "NorthNode|SouthNode": "These two always face each other: one is where you're headed, the other is what you bring with you.",
  "BlackMoonLilith|Eve": "These two always face each other: Lilith walks away, Eve reaches out, and you carry both.",
  "IC|MC": "These two always face each other: your private life at one end, your public life at the other.",
};

const SAY = {
  Conjunction: [
    (a, b) => `${a} and ${b} sit together, so when one shows up, so does the other.`,
    (a, b) => `${a} blends with ${b}, and each makes the other stronger.`,
    (a, b) => `${a} and ${b} speak with one voice, and people notice both at once.`,
    (a, b) => `It's hard to tell where ${a} ends and ${b} begins.`,
    (a, b) => `${a} is tied closely to ${b}, for better and for worse.`,
  ],
  Opposition: [
    (a, b) => `${a} and ${b} pull in opposite directions, and you grow by giving each its turn.`,
    (a, b) => `You may swing between ${a} and ${b} until you find the middle.`,
    (a, b) => `Other people often bring out the tug between ${a} and ${b}.`,
    (a, b) => `${a} faces ${b} across the wheel, and each one shows you what the other is missing.`,
  ],
  Trine: [
    (a, b) => `${a} and ${b} get along so easily that you may not even notice the gift.`,
    (a, b) => `${a} supports ${b} without you having to try.`,
    (a, b) => `There's an easy flow between ${a} and ${b}, and you can lean on it.`,
    (a, b) => `${a} brings out the best in ${b}.`,
    (a, b) => `${a} and ${b} understand each other, and that makes hard days easier.`,
    (a, b) => `This is a natural talent: ${a} working hand in hand with ${b}.`,
  ],
  Sextile: [
    (a, b) => `${a} and ${b} help each other when you make the first move.`,
    (a, b) => `There's an open door between ${a} and ${b}, and it's yours to walk through.`,
    (a, b) => `With a little effort, ${a} can strengthen ${b}.`,
    (a, b) => `${a} and ${b} make good partners, especially when you use them on purpose.`,
    (a, b) => `New chances tend to come when you let ${a} work with ${b}.`,
    (a, b) => `${a} gives ${b} a friendly push when you ask for it.`,
  ],
  Square: [
    (a, b) => `${a} and ${b} rub against each other, and that friction gets you moving.`,
    (a, b) => `${a} can clash with ${b}, and working it out makes you stronger.`,
    (a, b) => `There's real tension between ${a} and ${b}, so you learn this one by living it.`,
    (a, b) => `${a} keeps testing ${b}, and that pressure can turn into skill.`,
    (a, b) => `You may feel stuck between ${a} and ${b} until you stop choosing just one.`,
  ],
  Quincunx: [
    (a, b) => `${a} and ${b} don't speak the same language, so you keep making small adjustments.`,
    (a, b) => `${a} and ${b} are an odd match, and balancing them takes patience.`,
  ],
};
const OTHER = [(a, b) => `${a} and ${b} are linked, so a change in one is felt in the other.`];

const keyOf = (name) => BY_NAME[name] || String(name || "").replace(/\s+/g, "");
const themeOf = (name) => THEME[keyOf(name)] || `your ${name}`;

/** nth: this aspect's place in its own group, so neighbors are worded differently. */
export function aspectMeaning(aspect, nth = 0) {
  if (aspect.aspect === "Opposition") {
    const fixed = ALWAYS_OPPOSITE[[keyOf(aspect.point1), keyOf(aspect.point2)].sort().join("|")];
    if (fixed) return fixed;
  }
  const ways = SAY[aspect.aspect] || OTHER;
  const text = ways[nth % ways.length](themeOf(aspect.point1), themeOf(aspect.point2));
  return text[0].toUpperCase() + text.slice(1);
}
