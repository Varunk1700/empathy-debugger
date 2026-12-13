// Pure scoring: turns raw axe results + page text into the report the UI renders.

export const PERSONAS = {
  blind_user: "Blind / screen reader",
  motor_impaired: "Motor impaired / keyboard",
  dyslexic: "Dyslexia & low vision",
};

const IMPACT_WEIGHT = { critical: 12, serious: 8, moderate: 4, minor: 2 };

const PERSONA_TAGS = {
  blind_user: [
    "cat.text-alternatives", "cat.name-role-value", "cat.aria", "cat.semantics",
    "cat.structure", "cat.forms", "cat.language", "cat.parsing", "cat.tables", "cat.keyboard",
  ],
  motor_impaired: ["cat.keyboard", "cat.time-and-media"],
  dyslexic: ["cat.color", "cat.time-and-media"],
};
const PERSONA_RULES = {
  motor_impaired: ["target-size", "meta-viewport", "meta-viewport-large", "scrollable-region-focusable", "autoplay-video"],
  dyslexic: ["meta-viewport", "meta-viewport-large", "html-has-lang", "html-lang-valid"],
};

/** axe tag "wcag1412" -> "1.4.12" */
export function wcagFromTags(tags = []) {
  const refs = tags
    .map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t))
    .filter(Boolean)
    .map(([, p, g, c]) => `${p}.${g}.${c}`);
  if (refs.length) return [...new Set(refs)].join(", ");
  return tags.includes("best-practice") ? "Best practice" : "—";
}

export function personasFor(v) {
  const keys = Object.keys(PERSONAS).filter(
    (k) => (PERSONA_TAGS[k] || []).some((t) => v.tags?.includes(t)) || (PERSONA_RULES[k] || []).includes(v.id)
  );
  return keys.length ? keys : ["blind_user"];
}

export function issuePoints(v) {
  const w = IMPACT_WEIGHT[v.impact] ?? IMPACT_WEIGHT.moderate;
  return Math.min(30, w * (1 + Math.log2(Math.max(1, v.count))));
}

function countSyllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  const groups = w.match(/[aeiouy]+/g)?.length ?? 1;
  return Math.max(1, w.endsWith("e") && groups > 1 ? groups - 1 : groups);
}

/** Flesch–Kincaid grade, average words per paragraph and share of long words. */
export function readability(text = "", paragraphWordCounts = []) {
  const words = text.toLowerCase().match(/[a-z][a-z']*/g) || [];
  if (words.length < 30) return { grade_level: null, avg_words_per_paragraph: null, long_word_ratio: null, word_count: words.length };
  const sentences = Math.max(1, text.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim()).length);
  const syllables = words.reduce((n, w) => n + countSyllables(w), 0);
  const grade = 0.39 * (words.length / sentences) + 11.8 * (syllables / words.length) - 15.59;
  const paras = paragraphWordCounts.filter((n) => n > 0);
  return {
    grade_level: Math.max(0, Math.round(grade * 10) / 10),
    avg_words_per_paragraph: paras.length ? Math.round(paras.reduce((a, b) => a + b, 0) / paras.length) : null,
    long_word_ratio: Math.round((words.filter((w) => w.length > 10).length / words.length) * 1000) / 1000,
    word_count: words.length,
  };
}

function readingIssues(r) {
  const out = [];
  if (r.grade_level >= 12) out.push([20, `Reading level is high (grade ${r.grade_level}). Aim for grade 8–9.`]);
  else if (r.grade_level >= 9) out.push([10, `Reading level is elevated (grade ${r.grade_level}).`]);
  if (r.avg_words_per_paragraph > 120) out.push([15, `Very long paragraphs (~${r.avg_words_per_paragraph} words on average).`]);
  else if (r.avg_words_per_paragraph > 80) out.push([8, `Paragraphs are fairly long (~${r.avg_words_per_paragraph} words on average).`]);
  if (r.long_word_ratio > 0.18) out.push([12, `Many long words (${Math.round(r.long_word_ratio * 100)}%) increase decoding effort.`]);
  else if (r.long_word_ratio > 0.12) out.push([6, `Elevated share of long words (${Math.round(r.long_word_ratio * 100)}%).`]);
  return out;
}

/** Builds the API response from raw page data. */
export function buildReport({ url, finalUrl, httpStatus = null, axeViolations, text, paragraphWordCounts, screenReader, screenshot }) {
  const violations = axeViolations
    .map((v) => ({
      id: v.id,
      wcag: wcagFromTags(v.tags),
      title: v.help,
      detail: v.description,
      impact: v.impact || "moderate",
      count: v.count,
      nodes: v.nodes,
      help_url: v.helpUrl,
      personas: personasFor(v),
    }))
    .map((v) => ({ ...v, points: Math.round(issuePoints(v) * 10) / 10 }))
    .sort((a, b) => b.points - a.points);

  const reading = readability(text, paragraphWordCounts);
  const personas = {};
  for (const [key, name] of Object.entries(PERSONAS)) {
    const mine = violations.filter((v) => v.personas.includes(key));
    let penalty = mine.reduce((n, v) => n + v.points, 0);
    const issues = mine.map((v) => `${v.title} (${v.count} element${v.count === 1 ? "" : "s"})`);
    if (key === "dyslexic") {
      for (const [p, msg] of readingIssues(reading)) {
        penalty += p;
        issues.push(msg);
      }
    }
    // Diminishing returns: a handful of serious issues already means real friction, without hard-capping at 100.
    personas[key] = { name, friction_score: Math.round(100 * (1 - Math.exp(-penalty / 50))), issues };
  }

  const frictions = Object.values(personas).map((p) => p.friction_score);
  const overall = Math.round(100 - frictions.reduce((a, b) => a + b, 0) / frictions.length);

  return {
    url,
    final_url: finalUrl,
    http_status: httpStatus,
    scanned_at: new Date().toISOString(),
    overall_score: overall,
    personas,
    violations,
    readability: reading,
    screen_reader: { simulation: screenReader },
    screenshot,
  };
}
