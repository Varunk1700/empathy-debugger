"""
Empathy Debugger — production FastAPI backend for accessibility heuristics,
readability, screen-reader simulation, and persona-based friction scoring.

Run::

    uvicorn main:app --host 0.0.0.0 --port 8000

One-time browser install::

    python -m playwright install chromium
"""

from __future__ import annotations

import asyncio
import html
import logging
import math
import re
from contextlib import asynccontextmanager
from typing import Any
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from lxml import html as lxml_html
from playwright.async_api import Error as PlaywrightError
from playwright.async_api import TimeoutError as PlaywrightTimeoutError
from playwright.async_api import async_playwright
from pydantic import BaseModel, Field, HttpUrl
from readability import Document

# -----------------------------------------------------------------------------
# Logging
# -----------------------------------------------------------------------------

logger = logging.getLogger(__name__)

# -----------------------------------------------------------------------------
# Configuration
# -----------------------------------------------------------------------------

APP_NAME = "Empathy Debugger"
DEFAULT_PAGE_TIMEOUT_MS = 45_000
HYDRATION_WAIT_MS = 2_000
MAX_CONTENT_CHARS = 2_000_000

# Display names for API consumers (persona keys remain stable snake_case).
PERSONA_NAMES = {
    "blind_user": "Blind user",
    "motor_impaired": "Motor impaired",
    "dyslexic": "Dyslexic",
}

# -----------------------------------------------------------------------------
# Lifespan: shared Playwright + browser (one process, many audits)
# ---------------------------------------------------------------------------


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Application lifespan: start Playwright once and reuse a single Chromium
    instance for all audit requests (lower latency, fewer process spikes).
    """
    logger.info("Starting Playwright and launching shared Chromium browser…")
    pw = await async_playwright().start()
    try:
        browser = await pw.chromium.launch(headless=True)
    except Exception as e:
        await pw.stop()
        logger.exception("Failed to launch Chromium: %s", e)
        raise RuntimeError(
            "Failed to launch Chromium. Run: python -m playwright install chromium "
            "(if install is still running or the binary is locked on Windows, wait and retry)."
        ) from e

    app.state.playwright = pw
    app.state.browser = browser
    logger.info("Shared Chromium browser ready.")
    try:
        yield
    finally:
        logger.info("Shutting down browser and Playwright…")
        await browser.close()
        await pw.stop()
        logger.info("Playwright stopped.")


app = FastAPI(title=APP_NAME, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# -----------------------------------------------------------------------------
# Request / response models
# ---------------------------------------------------------------------------


class AuditRequest(BaseModel):
    """JSON body for ``POST /api/audit``."""

    url: HttpUrl = Field(..., description="Absolute URL to audit")


class HealthResponse(BaseModel):
    """Response for ``GET /health``."""

    status: str
    service: str


# -----------------------------------------------------------------------------
# Text normalization & Flesch–Kincaid grade level
# ---------------------------------------------------------------------------


def _strip_noise(text: str) -> str:
    """Collapse whitespace and trim."""
    return re.sub(r"\s+", " ", text or "").strip()


def _count_syllables_in_word(word: str) -> int:
    """Heuristic English syllable count for Flesch–Kincaid."""
    word = re.sub(r"[^a-zA-Z]", "", word).lower()
    if not word:
        return 0
    vowels = "aeiouy"
    count = 0
    prev_is_vowel = False
    for ch in word:
        is_vowel = ch in vowels
        if is_vowel and not prev_is_vowel:
            count += 1
        prev_is_vowel = is_vowel
    if word.endswith("e") and count > 1:
        count -= 1
    return max(count, 1)


def flesch_kincaid_grade_level(text: str) -> float:
    """
    Compute Flesch–Kincaid grade level on plain text.

    Formula: 0.39 * (words/sentences) + 11.8 * (syllables/words) - 15.59
    """
    text = _strip_noise(text)
    if not text:
        return 0.0

    sentences = re.split(r"[.!?]+", text)
    sentences = [s for s in (s.strip() for s in sentences) if s]
    words = re.findall(r"\b[\w']+\b", text.lower())
    if not words:
        return 0.0
    if not sentences:
        sentences = [text]

    n_words = len(words)
    n_sentences = max(len(sentences), 1)
    syllables = sum(_count_syllables_in_word(w) for w in words)
    if syllables == 0:
        syllables = n_words

    grade = 0.39 * (n_words / n_sentences) + 11.8 * (syllables / n_words) - 15.59
    if math.isnan(grade) or math.isinf(grade):
        return 0.0
    return round(float(grade), 2)


def extract_article_text_from_html(full_html: str) -> tuple[str, str]:
    """
    Extract main article HTML and plain text using readability-lxml.

    Uses ``Document.summary(html_partial=True)``. If the extracted text is
    very short, falls back to the full document ``<body>`` text content.

    Returns:
        Tuple of ``(summary_html, plain_text)``.
    """
    try:
        doc = Document(full_html)
        summary_html = doc.summary(html_partial=True)
    except Exception:
        logger.debug("readability-lxml summary failed; using raw HTML fallback.", exc_info=True)
        summary_html = full_html

    try:
        tree = lxml_html.fromstring(summary_html)
        plain = _strip_noise(tree.text_content() or "")
    except Exception:
        plain = ""

    if len(plain) < 50:
        try:
            tree = lxml_html.fromstring(full_html)
            body = tree.find(".//body")
            if body is not None:
                plain = _strip_noise(body.text_content() or plain)
        except Exception:
            logger.debug("Body text fallback failed.", exc_info=True)

    return summary_html, plain


def analyze_text_density_and_complexity(text: str) -> dict[str, Any]:
    """
    Heuristics for dyslexic / cognitive load: paragraph length and long-word ratio.

    Returns:
        Dict with ``avg_words_per_paragraph``, ``long_word_ratio``, ``paragraph_count``.
    """
    text = (text or "").strip()
    if not text:
        return {
            "avg_words_per_paragraph": 0.0,
            "long_word_ratio": 0.0,
            "paragraph_count": 0,
        }

    raw_paras = re.split(r"\n\s*\n+", text)
    paragraphs = [p.strip() for p in raw_paras if p.strip()]
    if not paragraphs:
        paragraphs = [text]

    word_lists = [re.findall(r"\b[\w']+\b", p.lower()) for p in paragraphs]
    sizes = [len(wl) for wl in word_lists]
    avg_words = sum(sizes) / max(len(sizes), 1)

    all_words = [w for wl in word_lists for w in wl]
    long_words = sum(1 for w in all_words if len(w) > 10)
    long_ratio = (long_words / len(all_words)) if all_words else 0.0

    return {
        "avg_words_per_paragraph": round(avg_words, 2),
        "long_word_ratio": round(long_ratio, 3),
        "paragraph_count": len(paragraphs),
    }


# -----------------------------------------------------------------------------
# WCAG-style static HTML checks (no axe-core)
# ---------------------------------------------------------------------------


def run_wcag_checks(full_html: str, page_metrics: dict[str, Any]) -> list[dict[str, Any]]:
    """
    Run parser-based WCAG-oriented heuristics on HTML.

    ``page_metrics`` holds live-DOM violations from Playwright; they are
    appended after static analysis.

    Returns:
        List of violation dicts: wcag, title, detail, count, nodes.
    """
    violations: list[dict[str, Any]] = []

    def add(
        wcag_ref: str,
        title: str,
        detail: str,
        *,
        count: int = 1,
        nodes: list[str] | None = None,
    ) -> None:
        violations.append(
            {
                "wcag": wcag_ref,
                "title": title,
                "detail": detail,
                "count": count,
                "nodes": nodes or [],
            }
        )

    try:
        root = lxml_html.fromstring(full_html)
    except Exception:
        add("4.1.1", "Parsing", "HTML could not be parsed for static analysis.")
        return violations

    # 3.1.1 Language of Page
    html_el = root if root.tag.lower() == "html" else root.find(".//html")
    if html_el is not None:
        lang = (html_el.get("lang") or "").strip()
        if not lang:
            add("3.1.1", "Missing lang on html", "The <html> element has no lang attribute.")
    else:
        add("3.1.1", "Missing html element", "No <html> element found.")

    # 2.4.2 Page titled
    title_el = root.find(".//title")
    title_text = (title_el.text or "").strip() if title_el is not None else ""
    if not title_text:
        add("2.4.2", "Missing document title", "No non-empty <title> element.")

    # 1.1.1 Images — aggregate alt issues
    missing_alt = 0
    empty_alt_informative = 0
    sample_srcs: list[str] = []
    for img in root.iter("img"):
        alt = img.get("alt")
        role = (img.get("role") or "").lower()
        if alt is None and role not in ("presentation", "none"):
            missing_alt += 1
            if len(sample_srcs) < 5:
                sample_srcs.append((img.get("src") or "")[:100])
        elif alt is not None and not str(alt).strip() and role not in ("presentation", "none"):
            empty_alt_informative += 1
    if missing_alt:
        add(
            "1.1.1",
            "Image missing alt",
            "<img> elements lack alt and are not marked presentation/none.",
            count=missing_alt,
            nodes=sample_srcs,
        )
    if empty_alt_informative:
        add(
            "1.1.1",
            "Empty alt on informative image",
            'Some <img> elements use alt="" without decorative role.',
            count=empty_alt_informative,
        )

    # 2.4.4 Unnamed links
    unnamed_links = 0
    sample_hrefs: list[str] = []
    for a in root.iter("a"):
        href = a.get("href")
        if href is None:
            continue
        text = _strip_noise("".join(a.itertext()))
        aria_label = (a.get("aria-label") or "").strip()
        title_attr = (a.get("title") or "").strip()
        if not text and not aria_label and not title_attr:
            unnamed_links += 1
            if len(sample_hrefs) < 5:
                sample_hrefs.append(href[:100])
    if unnamed_links:
        add(
            "2.4.4",
            "Link without accessible name",
            "Anchors with href but no visible text, aria-label, or title.",
            count=unnamed_links,
            nodes=sample_hrefs,
        )

    # 3.3.2 Unlabeled form controls
    unlabeled_inputs = 0
    for inp in root.iter("input"):
        t = (inp.get("type") or "text").lower()
        if t in ("hidden", "submit", "button", "image"):
            continue
        inp_id = inp.get("id")
        aria_label = (inp.get("aria-label") or "").strip()
        aria_labelledby = (inp.get("aria-labelledby") or "").strip()
        has_label = False
        if inp_id:
            for lab in root.iter("label"):
                if lab.get("for") == inp_id:
                    has_label = True
                    break
        if not has_label and not aria_label and not aria_labelledby:
            unlabeled_inputs += 1

    unlabeled_selects = 0
    for sel in root.iter("select"):
        sel_id = sel.get("id")
        aria_label = (sel.get("aria-label") or "").strip()
        aria_labelledby = (sel.get("aria-labelledby") or "").strip()
        has_label = False
        if sel_id:
            for lab in root.iter("label"):
                if lab.get("for") == sel_id:
                    has_label = True
                    break
        if not has_label and not aria_label and not aria_labelledby:
            unlabeled_selects += 1

    unlabeled_textareas = 0
    for ta in root.iter("textarea"):
        ta_id = ta.get("id")
        aria_label = (ta.get("aria-label") or "").strip()
        aria_labelledby = (ta.get("aria-labelledby") or "").strip()
        has_label = False
        if ta_id:
            for lab in root.iter("label"):
                if lab.get("for") == ta_id:
                    has_label = True
                    break
        if not has_label and not aria_label and not aria_labelledby:
            unlabeled_textareas += 1

    uc = unlabeled_inputs + unlabeled_selects + unlabeled_textareas
    if uc:
        add(
            "3.3.2",
            "Form controls without labels",
            "Inputs, selects, or textareas lack <label>, aria-label, or aria-labelledby.",
            count=uc,
        )

    # 4.1.1 Duplicate ids
    ids: dict[str, int] = {}
    for el in root.iter():
        eid = el.get("id")
        if eid:
            ids[eid] = ids.get(eid, 0) + 1
    dupes = [i for i, c in ids.items() if c > 1]
    if dupes:
        add(
            "4.1.1",
            "Duplicate id attributes",
            "Duplicate id values break relationships and ARIA references.",
            count=len(dupes),
            nodes=dupes[:20],
        )

    # 2.4.6 Skipped heading levels
    headings: list[tuple[int, str]] = []
    for h in root.iter():
        if not isinstance(h.tag, str):
            continue
        m = re.match(r"^h([1-6])$", h.tag.lower())
        if m:
            headings.append((int(m.group(1)), _strip_noise(h.text_content())[:200]))
    for i in range(1, len(headings)):
        prev, cur = headings[i - 1][0], headings[i][0]
        if cur > prev + 1:
            add(
                "2.4.6",
                "Skipped heading level",
                f"Heading level jumps from h{prev} to h{cur}.",
            )

    # 2.1.1 Positive tabindex
    for el in root.iter():
        tab = el.get("tabindex")
        if tab is not None and tab.isdigit() and int(tab) > 0:
            add(
                "2.1.1",
                "Positive tabindex",
                "Positive tabindex values can disrupt logical tab order.",
            )
            break

    # 4.1.2 Unnamed buttons
    unnamed_buttons = 0
    for b in root.iter("button"):
        text = _strip_noise("".join(b.itertext()))
        aria_label = (b.get("aria-label") or "").strip()
        aria_labelledby = (b.get("aria-labelledby") or "").strip()
        if not text and not aria_label and not aria_labelledby:
            unnamed_buttons += 1
    if unnamed_buttons:
        add(
            "4.1.2",
            "Button without accessible name",
            "<button> elements with no text or ARIA label.",
            count=unnamed_buttons,
        )

    for v in page_metrics.get("violations", []):
        violations.append(v)

    return violations


# -----------------------------------------------------------------------------
# Playwright: in-page metrics, timed interactions, screen reader simulation
# ---------------------------------------------------------------------------

PAGE_EVALUATE_SCRIPT = r"""
(() => {
  const violations = [];

  function textOf(el) {
    return (el.innerText || "").replace(/\s+/g, " ").trim();
  }

  const lang = document.documentElement.getAttribute("lang");
  if (!lang || !lang.trim()) {
    violations.push({
      wcag: "3.1.1",
      title: "Missing lang (DOM)",
      detail: "document.documentElement has no lang in live DOM.",
      count: 1,
      nodes: [],
    });
  }

  const title = document.title || "";
  if (!title.trim()) {
    violations.push({
      wcag: "2.4.2",
      title: "Empty document.title",
      detail: "document.title is empty in live DOM.",
      count: 1,
      nodes: [],
    });
  }

  const landmarks = document.querySelectorAll(
    "main, [role='main'], nav, [role='navigation'], header, [role='banner'], footer, [role='contentinfo'], aside, [role='complementary'], form, [role='search']"
  );
  if (landmarks.length === 0) {
    violations.push({
      wcag: "1.3.1",
      title: "No major landmarks",
      detail: "No main/nav/header/footer/aside/form landmarks detected.",
      count: 1,
      nodes: [],
    });
  }

  const h1s = document.querySelectorAll("h1");
  if (h1s.length === 0) {
    violations.push({
      wcag: "2.4.6",
      title: "No h1 heading",
      detail: "Page has no level-1 heading.",
      count: 1,
      nodes: [],
    });
  } else if (h1s.length > 1) {
    violations.push({
      wcag: "2.4.6",
      title: "Multiple h1 headings",
      detail: "More than one h1 can confuse screen reader outline mode.",
      count: h1s.length,
      nodes: [],
    });
  }

  const mv = document.querySelector("meta[name='viewport']");
  if (mv) {
    const c = (mv.getAttribute("content") || "").toLowerCase();
    if (/\bmaximum-scale\s*=\s*1\b/.test(c) || /\buser-scalable\s*=\s*no\b/.test(c)) {
      violations.push({
        wcag: "1.4.4",
        title: "Viewport restricts zoom",
        detail: "Meta viewport may prevent pinch-zoom (low vision / motor).",
        count: 1,
        nodes: [],
      });
    }
  }

  // Timed interactions / insufficient time (heuristic)
  const metaRefresh = document.querySelector('meta[http-equiv="refresh" i]');
  if (metaRefresh) {
    violations.push({
      wcag: "2.2.1",
      title: "Meta refresh / timed redirect",
      detail: "Page may reload or redirect on a timer without explicit user control.",
      count: 1,
      nodes: [],
    });
  }

  const autoVideos = document.querySelectorAll("video[autoplay]");
  if (autoVideos.length) {
    violations.push({
      wcag: "2.2.2",
      title: "Autoplaying media",
      detail: "Autoplay can impose time pressure and disorient users.",
      count: autoVideos.length,
      nodes: [],
    });
  }

  // Carousels with data-interval / ride suggest timed advance
  let carouselTimed = 0;
  document.querySelectorAll("[data-bs-ride], [data-ride], .carousel").forEach((el) => {
    const ride = (el.getAttribute("data-bs-ride") || el.getAttribute("data-ride") || "").toLowerCase();
    const interval = el.getAttribute("data-interval") || el.getAttribute("data-bs-interval");
    if (ride === "carousel" || (interval && parseInt(interval, 10) > 0)) carouselTimed++;
  });
  if (carouselTimed > 0) {
    violations.push({
      wcag: "2.2.2",
      title: "Possible timed carousel",
      detail: "Carousels with automatic advance can reduce time to read/act.",
      count: carouselTimed,
      nodes: [],
    });
  }

  const minPx = 24;
  const interactive = document.querySelectorAll(
    "a[href], button, input, select, textarea, [role='button'], [role='link'], [tabindex]:not([tabindex='-1'])"
  );
  let smallTargets = 0;
  const smallSamples = [];
  interactive.forEach((el) => {
    const r = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || r.width === 0 || r.height === 0)
      return;
    if (r.width < minPx || r.height < minPx) {
      smallTargets++;
      if (smallSamples.length < 8) {
        smallSamples.push(el.tagName.toLowerCase() + (el.id ? "#" + el.id : ""));
      }
    }
  });
  if (smallTargets > 0) {
    violations.push({
      wcag: "2.5.8",
      title: "Small target sizes",
      detail: `Interactive targets smaller than ${minPx}px (getBoundingClientRect).`,
      count: smallTargets,
      nodes: smallSamples,
    });
  }

  const lines = [];
  lines.push("Screen reader simulation (simplified DOM order):");
  lines.push(`Page title: ${title || "(empty)"}`);
  if (lang) lines.push(`Language: ${lang}`);

  document.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((h) => {
    const level = parseInt(h.tagName.substring(1), 10);
    const t = textOf(h);
    if (t) lines.push(`Heading ${level}: ${t}`);
  });

  document.querySelectorAll("a[href]").forEach((a) => {
    const t = textOf(a) || a.getAttribute("aria-label") || a.getAttribute("title") || "(unnamed link)";
    const href = a.getAttribute("href") || "";
    lines.push(`Link: ${t} — ${href.substring(0, 120)}`);
  });

  document.querySelectorAll("img").forEach((img) => {
    const alt = img.getAttribute("alt");
    const src = (img.getAttribute("src") || "").substring(0, 80);
    if (alt === null) lines.push(`Image: no alt — ${src}`);
    else lines.push(`Image: alt "${alt}" — ${src}`);
  });

  document.querySelectorAll("button, [role='button']").forEach((b) => {
    const name =
      textOf(b) ||
      b.getAttribute("aria-label") ||
      b.getAttribute("title") ||
      "(unnamed button)";
    lines.push(`Button: ${name}`);
  });

  document.querySelectorAll("input, select, textarea").forEach((f) => {
    const type = f.getAttribute("type") || f.tagName.toLowerCase();
    let labelled = f.getAttribute("aria-label") || f.getAttribute("aria-labelledby") || "";
    if (!labelled && f.id && typeof CSS !== "undefined" && CSS.escape) {
      const lab = document.querySelector(`label[for="${CSS.escape(f.id)}"]`);
      labelled = lab ? lab.innerText : "";
    }
    lines.push(`Form control: ${type}${labelled ? " — " + labelled.trim() : " — (no label detected)"}`);
  });

  return { violations, screen_reader_lines: lines.slice(0, 500) };
})()
"""


async def fetch_page_bundle(browser: Any, url: str) -> dict[str, Any]:
    """
    Open a new page, navigate, wait for hydration, return HTML and metrics.

    Uses ``wait_until=\"domcontentloaded\"`` plus a fixed post-load wait for
    client-side hydration (SPAs).
    """
    page = await browser.new_page()
    try:
        await page.goto(
            url,
            wait_until="domcontentloaded",
            timeout=DEFAULT_PAGE_TIMEOUT_MS,
        )
        await page.wait_for_timeout(HYDRATION_WAIT_MS)

        html = await page.content()
        if len(html) > MAX_CONTENT_CHARS:
            logger.warning("Truncating HTML from %d to %d chars.", len(html), MAX_CONTENT_CHARS)
            html = html[:MAX_CONTENT_CHARS]

        body_text = await page.inner_text("body", timeout=10_000)
        metrics = await page.evaluate(PAGE_EVALUATE_SCRIPT)
        return {"html": html, "body_text": body_text, "metrics": metrics}
    finally:
        await page.close()


# -----------------------------------------------------------------------------
# Violation merge & persona scoring
# ---------------------------------------------------------------------------


def merge_violations(violations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Merge violations that share the same WCAG ref and title (sum counts, merge nodes).
    """
    merged: dict[tuple[str, str], dict[str, Any]] = {}
    for v in violations:
        key = (str(v.get("wcag", "")), str(v.get("title", "")))
        if key not in merged:
            merged[key] = dict(v)
            continue
        cur = merged[key]
        cur["count"] = int(cur.get("count", 1)) + int(v.get("count", 1))
        nodes_cur = list(cur.get("nodes") or [])
        nodes_new = list(v.get("nodes") or [])
        cur["nodes"] = (nodes_cur + nodes_new)[:30]
    return list(merged.values())


def _violation_weight(v: dict[str, Any]) -> int:
    """Rough severity weight for overall_score."""
    wcag = v.get("wcag", "")
    if wcag.startswith("1.1") or wcag.startswith("4.1"):
        return 5
    if wcag.startswith("2.1") or wcag.startswith("2.4") or wcag.startswith("3.3"):
        return 4
    if wcag.startswith("1.3") or wcag.startswith("1.4") or wcag.startswith("2.2"):
        return 3
    if wcag.startswith("2.5"):
        return 3
    return 2


def score_personas(
    violations: list[dict[str, Any]],
    grade_level: float,
    page_metrics: dict[str, Any],
    density: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    """
    Compute friction scores (0 = best, 100 = worst) and human-readable issues.

    - **blind_user**: WCAG issues affecting non-visual use + screen reader simulation.
    - **motor_impaired**: Small targets, zoom lock, timed interactions, keyboard/tab order.
    - **dyslexic**: Reading grade level, long words, dense paragraphs + related WCAG.

    Returns:
        Mapping persona_key -> ``{name, friction_score, issues}``.
    """
    blind_issues: list[str] = []
    motor_issues: list[str] = []
    dyslexic_issues: list[str] = []

    blind_penalty = 0
    motor_penalty = 0
    dys_penalty = 0

    for v in violations:
        wcag = str(v.get("wcag", ""))
        title = str(v.get("title", "Issue"))
        detail = str(v.get("detail", ""))
        msg = f"{title} ({wcag}): {detail}"
        w = _violation_weight(v) * max(int(v.get("count", 1)), 1)

        if wcag.startswith(("1.1", "2.4", "4.1", "1.3", "3.3")):
            blind_issues.append(msg)
            blind_penalty += min(w * 3, 25)

        if wcag.startswith(("2.1", "2.5", "1.4", "2.2")):
            motor_issues.append(msg)
            motor_penalty += min(w * 3, 25)

        if wcag.startswith(("1.4", "2.4", "3.3", "3.1", "2.2")):
            dyslexic_issues.append(msg)
            dys_penalty += min(w * 2, 20)

    # Readability grade level
    if grade_level >= 12:
        dyslexic_issues.append(
            f"Main content Flesch–Kincaid grade level is high ({grade_level}), increasing reading load."
        )
        dys_penalty += 20
    elif grade_level >= 9:
        dyslexic_issues.append(f"Main content reading level is elevated (grade {grade_level}).")
        dys_penalty += 10

    # Text density / complexity
    avg_wp = float(density.get("avg_words_per_paragraph") or 0)
    long_ratio = float(density.get("long_word_ratio") or 0)
    if avg_wp > 120:
        dyslexic_issues.append(
            f"Very long paragraphs (avg ~{avg_wp:.0f} words) — dense blocks are harder to scan."
        )
        dys_penalty += 15
    elif avg_wp > 80:
        dyslexic_issues.append(f"Paragraphs are fairly long (avg ~{avg_wp:.0f} words).")
        dys_penalty += 8

    if long_ratio > 0.18:
        dyslexic_issues.append(
            f"High proportion of long words ({long_ratio:.0%}) — increases decoding effort."
        )
        dys_penalty += 12
    elif long_ratio > 0.12:
        dyslexic_issues.append(f"Elevated long-word ratio ({long_ratio:.0%}).")
        dys_penalty += 6

    sr_lines = page_metrics.get("screen_reader_lines") or []
    unnamed_links = sum(1 for line in sr_lines if isinstance(line, str) and line.startswith("Link: (unnamed link)"))
    if unnamed_links:
        blind_issues.append(
            f"{unnamed_links} links appear without a clear name in the screen reader simulation."
        )
        blind_penalty += min(unnamed_links * 4, 30)

    for v in violations:
        if v.get("title") == "Small target sizes":
            n = int(v.get("count", 0))
            motor_issues.append(
                f"Detected {n} interactive targets under minimum size heuristic (getBoundingClientRect)."
            )
            motor_penalty += min(n, 40)
            if n > 5:
                dyslexic_issues.append("Many small click targets increase effort and mis-taps.")

    def clamp_score(penalty: int) -> int:
        return int(max(0, min(100, penalty)))

    return {
        "blind_user": {
            "name": PERSONA_NAMES["blind_user"],
            "friction_score": clamp_score(blind_penalty),
            "issues": blind_issues[:50],
        },
        "motor_impaired": {
            "name": PERSONA_NAMES["motor_impaired"],
            "friction_score": clamp_score(motor_penalty),
            "issues": motor_issues[:50],
        },
        "dyslexic": {
            "name": PERSONA_NAMES["dyslexic"],
            "friction_score": clamp_score(dys_penalty),
            "issues": dyslexic_issues[:50],
        },
    }


def overall_accessibility_score(
    violations: list[dict[str, Any]],
    personas: dict[str, dict[str, Any]],
) -> float:
    """
    Single 0–100 score (higher is better) from violation weight and persona friction.
    """
    total_weight = sum(_violation_weight(v) * max(int(v.get("count", 1)), 1) for v in violations)
    viol_component = min(60, total_weight * 2)

    frictions = [
        personas["blind_user"]["friction_score"],
        personas["motor_impaired"]["friction_score"],
        personas["dyslexic"]["friction_score"],
    ]
    avg_friction = sum(frictions) / len(frictions)
    persona_component = avg_friction * 0.4

    raw = 100.0 - viol_component * 0.5 - persona_component
    return round(max(0.0, min(100.0, raw)), 2)


def apply_all_fixes_and_guide(full_html: str) -> tuple[str, str]:
    """Applies common WCAG fixes and generates a Fix Guide HTML document."""
    try:
        root = lxml_html.fromstring(full_html.encode("utf-8"))
    except Exception:
        return full_html, "<html><body><p>Could not parse HTML for fixes.</p></body></html>"

    fixes_applied = []

    def record_fix(el, before_html, title, description):
        after_html = lxml_html.tostring(el, encoding='unicode', pretty_print=False)
        fixes_applied.append({
            "title": title,
            "description": description,
            "before": before_html,
            "after": after_html
        })

    # 1. Missing lang
    html_el = root if root.tag.lower() == "html" else root.find(".//html")
    if html_el is not None:
        if not html_el.get("lang"):
            before = lxml_html.tostring(html_el, encoding='unicode').split(">")[0] + ">"
            html_el.set("lang", "en")
            after = lxml_html.tostring(html_el, encoding='unicode').split(">")[0] + ">"
            fixes_applied.append({
                "title": "Add lang attribute",
                "description": "The <html> element was missing a language. Added lang='en'.",
                "before": before,
                "after": after
            })

    # 2. Missing title
    head_el = root.find(".//head")
    if head_el is not None:
        title_el = head_el.find(".//title")
        if title_el is None or not str(title_el.text or "").strip():
            before = lxml_html.tostring(head_el, encoding='unicode').split(">")[0] + ">\n  ...\n</head>"
            if title_el is None:
                new_title = lxml_html.Element("title")
                new_title.text = "Fixed Accessibility Page"
                head_el.append(new_title)
            else:
                title_el.text = "Fixed Accessibility Page"
            after = lxml_html.tostring(head_el, encoding='unicode').split(">")[0] + ">\n  <title>Fixed Accessibility Page</title>\n  ...\n</head>"
            fixes_applied.append({
                "title": "Add Page Title",
                "description": "Page lacked a title, which is critical for screen readers.",
                "before": before,
                "after": after
            })

    # 3. Missing or empty Alt on images
    for img in root.iter("img"):
        alt = img.get("alt")
        role = (img.get("role") or "").lower()
        if alt is None and role not in ("presentation", "none"):
            before = lxml_html.tostring(img, encoding='unicode')
            img.set("alt", "Descriptive text for image")
            record_fix(img, before, "Add missing alt text", "Image was missing an alt attribute, making it invisible to screen readers.")
        elif alt is not None and not str(alt).strip() and role not in ("presentation", "none"):
            before = lxml_html.tostring(img, encoding='unicode')
            img.set("alt", "Descriptive text for image")
            record_fix(img, before, "Fix empty alt text", "Informative image had empty alt text.")
            
    # 4. Unnamed buttons
    for b in root.iter("button"):
        text = _strip_noise("".join(b.itertext()))
        aria_label = (b.get("aria-label") or "").strip()
        aria_labelledby = (b.get("aria-labelledby") or "").strip()
        if not text and not aria_label and not aria_labelledby:
            before = lxml_html.tostring(b, encoding='unicode')
            b.set("aria-label", "Submit action")
            record_fix(b, before, "Add aria-label to button", "Button had no text or accessible name.")

    # 5. Unnamed inputs without labels
    for inp in root.iter("input"):
        t = (inp.get("type") or "text").lower()
        if t in ("hidden", "submit", "button", "image"):
            continue
        inp_id = inp.get("id")
        aria_label = (inp.get("aria-label") or "").strip()
        aria_labelledby = (inp.get("aria-labelledby") or "").strip()
        has_label = False
        if inp_id:
            for lab in root.iter("label"):
                if lab.get("for") == inp_id:
                    has_label = True
                    break
        if not has_label and not aria_label and not aria_labelledby:
            before = lxml_html.tostring(inp, encoding='unicode')
            inp.set("aria-label", "Input field")
            record_fix(inp, before, "Add aria-label to input", "Form input had no associated label.")

    # Generate guide
    guide_html = [
        "<!DOCTYPE html>",
        "<html lang='en'>",
        "<head>",
        "<meta charset='utf-8'>",
        "<title>Accessibility Fix Guide</title>",
        "<style>",
        "body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.5; color: #111; max-width: 800px; margin: 40px auto; padding: 0 20px; background: #fafafa; }",
        ".header { margin-bottom: 40px; }",
        ".header h1 { font-size: 28px; margin-bottom: 8px; }",
        ".header p { color: #555; }",
        ".fix-card { background: #fff; border: 1px solid #ddd; border-radius: 8px; padding: 24px; margin-bottom: 24px; box-shadow: 0 2px 4px rgba(0,0,0,0.02); }",
        ".fix-card h3 { margin-top: 0; padding-bottom: 12px; border-bottom: 1px solid #eee; margin-bottom: 16px; font-size: 18px; }",
        ".fix-desc { color: #444; margin-bottom: 16px; }",
        ".code-block { background: #1e1e1e; color: #d4d4d4; padding: 16px; border-radius: 6px; overflow-x: auto; font-family: monospace; font-size: 14px; position: relative; margin-bottom: 16px; }",
        ".code-label { font-size: 12px; text-transform: uppercase; font-weight: 600; color: #888; margin-bottom: 8px; letter-spacing: 0.05em; }",
        ".copy-btn { position: absolute; top: 12px; right: 12px; background: rgba(255,255,255,0.1); border: none; color: #fff; padding: 6px 12px; border-radius: 4px; cursor: pointer; font-size: 12px; transition: background 0.2s; }",
        ".copy-btn:hover { background: rgba(255,255,255,0.2); }",
        ".before { border-left: 3px solid #d9534f; }",
        ".after { border-left: 3px solid #5cb85c; }",
        ".success { color: #5cb85c !important; }",
        "</style>",
        "</head>",
        "<body>",
        "<div class='header'>",
        "<h1>Accessibility Fix Guide</h1>",
        f"<p>We've automatically generated {len(fixes_applied)} copy-paste fixes for your code.</p>",
        "</div>"
    ]

    for i, fix in enumerate(fixes_applied):
        before_escaped = html.escape(fix['before'])
        after_escaped = html.escape(fix['after'])
        guide_html.append(f"""
        <div class="fix-card">
            <h3>{i+1}. {fix['title']}</h3>
            <p class="fix-desc">{fix['description']}</p>
            <div class="code-label">Original Issue Code</div>
            <div class="code-block before">
               {before_escaped}
            </div>
            <div class="code-label" style="color:#5cb85c">Fixed Solution Code</div>
            <div class="code-block after">
                <button class="copy-btn" onclick="navigator.clipboard.writeText(this.nextElementSibling.innerText); this.innerText='Copied!'; setTimeout(()=>this.innerText='Copy Code', 2000);">Copy Code</button>
                <code>{after_escaped}</code>
            </div>
        </div>
        """)

    if not fixes_applied:
        guide_html.append("<div class='fix-card'><p>No automated fixes were generated for this page.</p></div>")

    guide_html.append("</body></html>")

    fixed_html_str = lxml_html.tostring(root, encoding='unicode')
    return fixed_html_str, "\n".join(guide_html)


def build_audit_response(
    url_str: str,
    full_html: str,
    body_text: str,
    page_metrics: dict[str, Any],
) -> dict[str, Any]:
    """
    Pure CPU pipeline: extract text, WCAG checks, personas, overall score.

    Intended to run in a thread pool via ``asyncio.to_thread`` so parsing does
    not block other requests.
    """
    _, article_text = extract_article_text_from_html(full_html)
    if not article_text.strip():
        article_text = _strip_noise(body_text)

    grade_level = flesch_kincaid_grade_level(article_text)
    density = analyze_text_density_and_complexity(article_text)

    violations = merge_violations(run_wcag_checks(full_html, page_metrics))
    personas = score_personas(violations, grade_level, page_metrics, density)
    overall = overall_accessibility_score(violations, personas)

    fixed_html_str, fix_guide_html_str = apply_all_fixes_and_guide(full_html)

    return {
        "url": url_str,
        "wcag": {"violations": violations},
        "readability": {"grade_level": grade_level},
        "screen_reader": {"simulation": page_metrics.get("screen_reader_lines", [])},
        "personas": personas,
        "overall_score": overall,
        "fixed_html": fixed_html_str,
        "fix_guide_html": fix_guide_html_str,
    }


# -----------------------------------------------------------------------------
# HTTP routes
# ---------------------------------------------------------------------------


@app.get("/health", response_model=HealthResponse, tags=["system"])
async def health() -> HealthResponse:
    """Liveness probe for orchestrators and smoke tests."""
    return HealthResponse(status="ok", service=APP_NAME)


@app.post("/api/audit", tags=["audit"])
async def audit(request: Request, body: AuditRequest) -> dict[str, Any]:
    """
    Audit a single URL: load with Playwright, analyze HTML/DOM, return JSON report.

    Raises:
        HTTPException: 400, 502, 503, 504, or 500 per contract.
    """
    browser = getattr(request.app.state, "browser", None)
    if browser is None:
        logger.error("Audit requested but browser is not initialized.")
        raise HTTPException(status_code=503, detail="Browser not initialized.")

    url_str = str(body.url)
    parsed = urlparse(url_str)
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http and https URLs are supported.")

    logger.info("Audit started url=%s", url_str)

    try:
        bundle = await asyncio.wait_for(
            fetch_page_bundle(browser, url_str),
            timeout=DEFAULT_PAGE_TIMEOUT_MS / 1000 + HYDRATION_WAIT_MS / 1000 + 20,
        )
    except PlaywrightTimeoutError:
        logger.warning("Playwright page load timeout url=%s", url_str)
        raise HTTPException(status_code=504, detail="Page load timed out.")
    except PlaywrightError as e:
        logger.warning("Playwright error url=%s err=%s", url_str, e)
        raise HTTPException(status_code=502, detail=f"Playwright error: {e}")
    except asyncio.TimeoutError:
        logger.warning("Audit asyncio timeout url=%s", url_str)
        raise HTTPException(status_code=504, detail="Audit operation timed out.")
    except Exception as e:
        logger.exception("Unexpected error while loading page url=%s", url_str)
        raise HTTPException(status_code=500, detail=f"Unexpected error while loading page: {e}")

    page_metrics = bundle.get("metrics") or {"violations": [], "screen_reader_lines": []}

    try:
        result = await asyncio.to_thread(
            build_audit_response,
            url_str,
            bundle["html"],
            bundle.get("body_text") or "",
            page_metrics,
        )
    except Exception:
        logger.exception("Unexpected error during audit analysis url=%s", url_str)
        raise HTTPException(status_code=500, detail="Unexpected error during audit analysis.")

    logger.info(
        "Audit complete url=%s violations=%d overall_score=%s",
        url_str,
        len(result.get("wcag", {}).get("violations", [])),
        result.get("overall_score"),
    )
    return result


if __name__ == "__main__":
    import uvicorn

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
