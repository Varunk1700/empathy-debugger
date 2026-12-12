import React, { useEffect, useRef, useState } from "react";
import "./styles/App.css";

const API_AUDIT = "http://localhost:8000/api/audit";
const LOAD_MESSAGES = [
  "Crawling DOM structure...",
  "Checking color contrast ratios...",
  "Simulating screen reader...",
  "Analyzing keyboard navigation...",
  "Testing touch target sizes...",
  "Scoring against WCAG 2.2...",
];
const RING_LEN = 2 * Math.PI * 42;
const MINI_RING_LEN = 2 * Math.PI * 34;

function normalizeUrl(raw) {
  const t = String(raw || "").trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t}`;
}

function violationImpact(wcag) {
  const s = String(wcag || "");
  if (s.startsWith("1.1") || s.startsWith("4.1")) return "critical";
  if (s.startsWith("2.1") || s.startsWith("2.4") || s.startsWith("3.3")) return "serious";
  return "moderate";
}

function hostnameFromResult(url) {
  if (!url) return "";
  try {
    return new URL(url.startsWith("http") ? url : `https://${url}`).hostname;
  } catch {
    return url;
  }
}

function getSolution(issueTitle) {
  const t = String(issueTitle || "").toLowerCase();
  const solutions = {
    "image missing alt": "Add descriptive alt text to every image.",
    "empty alt": "Use meaningful alt text unless the image is decorative.",
    "link without accessible name": "Add visible link text or an aria-label.",
    "small target sizes": "Increase touch targets to 24x24px minimum.",
    "button without accessible name": "Add button text or aria-label.",
    "duplicate id": "Ensure every id is unique on the page.",
    heading: "Use proper heading hierarchy (h1 -> h2 -> h3).",
    "form controls without labels": "Associate every form control with a label.",
  };
  for (const [key, sol] of Object.entries(solutions)) {
    if (t.includes(key)) return sol;
  }
  return "Address this issue to improve accessibility and reduce user friction.";
}

function LandingSections() {
  return (
    <>
      <section className="why-section">
        <div className="why-inner">
          <div className="why-copy">
            <h2>Why should you check your site&apos;s accessibility?</h2>
            <p>
              A web accessibility failure is an invasion of your users&apos; experience - people with disabilities are
              silently blocked from your product, your content, and your service. We check, score, and give you a
              concrete path forward.
            </p>
            <div className="why-stats">
              <div className="why-stat">
                <div className="why-stat-num">1 in 4</div>
                <div className="why-stat-label">US adults live with a disability</div>
              </div>
              <div className="why-stat">
                <div className="why-stat-num">96.3%</div>
                <div className="why-stat-label">of home pages have WCAG failures</div>
              </div>
              <div className="why-stat">
                <div className="why-stat-num">$13B</div>
                <div className="why-stat-label">in e-commerce lost to inaccessible sites</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="cards-section">
        <div className="cards-inner">
          <div className="cards-copy reveal">
            <h2>Every site gets a severity rating.</h2>
            <p>
              After scanning, your site lands in one of four tiers based on how many users are blocked or frustrated.
              The goal: reach Good, and stay there.
            </p>
            <div className="built-by">
              <span>Checks against WCAG 2.2</span>
              <div className="built-by-sep" />
              <span>Updated weekly</span>
              <div className="built-by-sep" />
              <span>5 user groups</span>
            </div>
            <a href="#wcag" className="cta-link">
              See all checks →
            </a>
          </div>
          <div className="card-stack">
            <div className="sev-card" id="cHeads">
              <div>
                <div className="c-label">Heads-up.</div>
                <div className="c-sub">No critical failures, but some users will hit friction.</div>
              </div>
              <div className="c-detail">
                Minor issues on <strong>2 checks</strong>
              </div>
              <div className="c-footer">Severity level 01</div>
              <div className="c-date">EMPATHY-DEBUGGER</div>
            </div>
            <div className="sev-card" id="cMedium">
              <div>
                <div className="c-label">Medium.</div>
                <div className="c-sub">Multiple user groups experience real friction.</div>
              </div>
              <div className="c-detail">
                Issues on <strong>1-3 criteria</strong>
              </div>
              <div className="c-footer">Severity level 02</div>
              <div className="c-date">EMPATHY-DEBUGGER</div>
            </div>
            <div className="sev-card" id="cHigh">
              <div>
                <div className="c-label">High!</div>
                <div className="c-sub">You are at high risk of excluding significant user groups entirely.</div>
              </div>
              <div className="c-detail">
                Failing <strong>7+ key checks</strong>
              </div>
              <div className="c-footer">Severity level 03</div>
              <div className="c-date">EMPATHY-DEBUGGER</div>
            </div>
            <div className="sev-card" id="cUgh">
              <div>
                <div className="c-label">Ugh.</div>
                <div className="c-sub">This site is inaccessible to many users.</div>
              </div>
              <div className="c-detail">
                Found on <strong>7 websites</strong>
              </div>
              <div className="c-footer">Severity level 04</div>
              <div className="c-date">EMPATHY-DEBUGGER</div>
            </div>
          </div>
        </div>
      </section>

      <section className="info-section" id="how">
        <div className="info-inner">
          <div className="info-eyebrow reveal">How it works</div>
          <h2 className="reveal">Three steps to a more inclusive site.</h2>
          <p className="reveal">
            Empathy Debugger runs automated checks across the full WCAG 2.2 checklist, simulates real users with
            disabilities, and gives you a prioritised fix list you can act on immediately.
          </p>
          <div className="info-grid">
            <div className="info-card reveal">
              <div className="info-card-bar" style={{ background: "#3B6D11" }} />
              <div className="info-card-num">01</div>
              <h3>Paste your URL</h3>
              <p>
                Drop any public URL in. We crawl the live page including rendered JavaScript, iframes, and dynamic
                content - no extension needed.
              </p>
            </div>
            <div className="info-card reveal">
              <div className="info-card-bar" style={{ background: "#185FA5" }} />
              <div className="info-card-num">02</div>
              <h3>We simulate 5 user groups</h3>
              <p>
                Our engine checks your page through the lens of blind, motor-impaired, dyslexic, deaf, and
                cognitively-diverse users - all at once.
              </p>
            </div>
            <div className="info-card reveal">
              <div className="info-card-bar" style={{ background: "#A32D2D" }} />
              <div className="info-card-num">03</div>
              <h3>Get a ranked fix list</h3>
              <p>
                Every issue is ranked by how many users it blocks and how easy it is to fix. Your score updates as you
                ship changes.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="wcag-section" id="wcag">
        <div className="wcag-inner">
          <h2 className="reveal">What we check</h2>
          <div className="wcag-list">
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#185FA5" }} />
              <div>
                <h4>Image alternative text</h4>
                <p>Every non-decorative image needs an alt attribute. WCAG 1.1.1.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#A32D2D" }} />
              <div>
                <h4>Color contrast ratio</h4>
                <p>Text must achieve 4.5:1 contrast against its background. WCAG 1.4.3.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#BA7517" }} />
              <div>
                <h4>Keyboard navigability</h4>
                <p>All interactive elements must be operable by keyboard alone. WCAG 2.1.1, 2.4.7.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#3B6D11" }} />
              <div>
                <h4>Touch target size</h4>
                <p>Clickable elements must be at least 24x24 CSS pixels. WCAG 2.5.5.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#853f7f" }} />
              <div>
                <h4>Video captions</h4>
                <p>All pre-recorded video with audio must include synchronized captions. WCAG 1.2.2.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#0e6b6b" }} />
              <div>
                <h4>Reading level</h4>
                <p>Content should be understandable at a lower-secondary education level. WCAG 3.1.5.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#5a3a9e" }} />
              <div>
                <h4>Form labels and errors</h4>
                <p>Every input needs a label. Errors must be described in text. WCAG 1.3.1, 3.3.2.</p>
              </div>
            </div>
            <div className="wcag-item reveal">
              <div className="wcag-bullet" style={{ background: "#8a5f0a" }} />
              <div>
                <h4>Semantic structure</h4>
                <p>Pages must use correct heading hierarchy and landmark regions. WCAG 1.3.1.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

export default function App() {
  const [url, setUrl] = useState("");
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadMsg, setLoadMsg] = useState(LOAD_MESSAGES[0]);
  const [loadBar, setLoadBar] = useState(false);
  const [error, setError] = useState(null);
  const [showDetailedReport, setShowDetailedReport] = useState(false);
  const [severityFilter, setSeverityFilter] = useState("all");
  const [openIssueIndex, setOpenIssueIndex] = useState(null);
  const msgIntervalRef = useRef(null);

  useEffect(() => {
    return () => {
      if (msgIntervalRef.current) clearInterval(msgIntervalRef.current);
    };
  }, []);

  useEffect(() => {
    if (results) return;
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) e.target.classList.add("in");
        });
      },
      { threshold: 0.1 }
    );
    document.querySelectorAll(".reveal").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [results]);

  const runScan = async () => {
    const target = normalizeUrl(url);
    if (!target) return;

    setError(null);
    setLoading(true);
    setLoadMsg(LOAD_MESSAGES[0]);
    setLoadBar(false);
    setTimeout(() => setLoadBar(true), 50);

    let i = 0;
    if (msgIntervalRef.current) clearInterval(msgIntervalRef.current);
    msgIntervalRef.current = setInterval(() => {
      i = (i + 1) % LOAD_MESSAGES.length;
      setLoadMsg(LOAD_MESSAGES[i]);
    }, 380);

    try {
      const response = await fetch(API_AUDIT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: target }),
      });

      let data = null;
      try {
        data = await response.json();
      } catch {
        /* ignore */
      }

      if (!response.ok) {
        const msg = (data && data.detail) || `Audit failed (${response.status})`;
        throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
      }

      setResults(data);
      setShowDetailedReport(false);
      setOpenIssueIndex(null);
      setSeverityFilter("all");
    } catch (err) {
      setError(err.message || "Failed to audit. Try another URL.");
    } finally {
      if (msgIntervalRef.current) {
        clearInterval(msgIntervalRef.current);
        msgIntervalRef.current = null;
      }
      setLoading(false);
      setLoadBar(false);
    }
  };

  const resetScan = () => {
    setResults(null);
    setShowDetailedReport(false);
    setOpenIssueIndex(null);
    setSeverityFilter("all");
    setUrl("");
    setError(null);
  };

  const generatePDF = () => {
    if (!results) return;
    const domain = hostnameFromResult(results.url);
    const score = Math.round(results.overall_score ?? 0);
    const violations = results.wcag?.violations ?? [];

    let content = `EMPATHY DEBUGGER — ACCESSIBILITY AUDIT REPORT
=============================================

Website: ${results.url}
Domain: ${domain}
Overall Score: ${score}/100
Date: ${new Date().toLocaleDateString()}

EXECUTIVE SUMMARY
=================
${score >= 80 ? "Your site is accessible for most users." : score >= 60 ? "Your site needs accessibility improvements." : "Your site has critical accessibility issues."}

${violations.length} issues found.

ISSUES & SOLUTIONS
==================

`;
    violations.forEach((v, i) => {
      const imp = violationImpact(v.wcag);
      content += `${i + 1}. [${v.wcag}] ${v.title}
Severity: ${imp}
Problem: ${v.detail}
Solution: ${getSolution(v.title)}

`;
    });
    const a = document.createElement("a");
    a.href = "data:text/plain;charset=utf-8," + encodeURIComponent(content);
    a.download = `accessibility-report-${domain.replace(/[^a-z0-9.-]/gi, "_")}.txt`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const downloadFixGuide = () => {
    if (!results?.fix_guide_html) return;
    const blob = new Blob([results.fix_guide_html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fix-guide-${hostnameFromResult(results.url).replace(/[^a-z0-9.-]/gi, "_")}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadFixedHtml = () => {
    if (!results?.fixed_html) return;
    const blob = new Blob([results.fixed_html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fixed-${hostnameFromResult(results.url).replace(/[^a-z0-9.-]/gi, "_")}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") runScan();
  };

  const personas = results?.personas || {};
  const violations = results?.wcag?.violations || [];
  const score = Math.round(results?.overall_score ?? 0);
  const domain = hostnameFromResult(results?.url);
  const ringStroke = score >= 80 ? "#3B6D11" : score >= 60 ? "#BA7517" : "#A32D2D";
  const dashOffset = RING_LEN - (score / 100) * RING_LEN;

  const filteredViolations =
    severityFilter === "all" ? violations : violations.filter((v) => violationImpact(v.wcag) === severityFilter);
  const critCount = violations.filter((v) => violationImpact(v.wcag) === "critical").length;
  const seriousCount = violations.filter((v) => violationImpact(v.wcag) === "serious").length;
  const moderateCount = violations.filter((v) => violationImpact(v.wcag) === "moderate").length;
  const reportDate = new Date().toLocaleDateString();

  return (
    <div className="app-container">
      <nav>
        <div className="nav-brand">
          Empathy <span>Debugger</span>
        </div>
        <div className="nav-links">
          <a href="#how" onClick={(e) => { e.preventDefault(); document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }); }}>How it works</a>
          <a href="#wcag" onClick={(e) => { e.preventDefault(); document.getElementById("wcag")?.scrollIntoView({ behavior: "smooth" }); }}>WCAG Guide</a>
          <a href="#">API</a>
        </div>
        <span className="nav-chip">Free Beta</span>
      </nav>

      {!results ? (
        <>
          <div className="hero">
            <div className="hero-eyebrow">
              <span className="eyebrow-dot" />
              Accessibility Scanner
            </div>
            <h1>
              Debug your site through{" "}
              <span className="hero-every" aria-label="every">
                EVERY
              </span>{" "}
              user&apos;s eyes.
            </h1>
            <p>
              Scan any URL and see exactly how accessible your site is for blind, motor-impaired, dyslexic, and other
              users — with fixes ranked by real-world impact.
            </p>
          </div>

          <div className="scan-wrap-large">
            <div className="scan-input-container">
              <input
                className="scan-input-large"
                type="text"
                inputMode="url"
                placeholder="https://yoursite.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={loading}
                aria-label="Website URL"
              />
              <button type="button" className="scan-btn-large" onClick={runScan} disabled={loading}>
                {loading ? "Scanning..." : "Scan →"}
              </button>
            </div>
          </div>
          <p className="scan-note">Free · No sign-up · Results in seconds</p>

          {error ? <div className="scan-error">{error}</div> : null}

          <main>
            {loading ? (
              <div className="loading-state show">
                <div className="loading-dots">
                  <div className="dot" />
                  <div className="dot" />
                  <div className="dot" />
                </div>
                <div className="loading-msg">{loadMsg}</div>
                <div className="loading-track">
                  <div className={`loading-fill${loadBar ? " active" : ""}`} />
                </div>
              </div>
            ) : (
              <div className="empty">
                <div className="empty-icon-wrap">
                  <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden>
                    <circle cx="13" cy="13" r="9" stroke="#18181660" strokeWidth="1.8" />
                    <path d="M13 8.5v5.5" stroke="#18181660" strokeWidth="1.8" strokeLinecap="round" />
                    <circle cx="13" cy="17" r="1" fill="#18181660" />
                  </svg>
                </div>
                <h3>Paste a URL above to start scanning</h3>
                <p>
                  We check against WCAG 2.2 and score your site across
                  <br />
                  5 different user groups with disabilities.
                </p>
              </div>
            )}
          </main>
          <LandingSections />
        </>
      ) : !showDetailedReport ? (
        <main className="results-main">
          <div className="results show">
            <div className="results-section score-header">
              <div className="score-ring-wrap">
                <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden>
                  <circle cx="48" cy="48" r="42" fill="none" strokeWidth="7" style={{ stroke: "var(--surface2)" }} />
                  <circle
                    cx="48"
                    cy="48"
                    r="42"
                    fill="none"
                    strokeWidth="7"
                    strokeLinecap="round"
                    stroke={ringStroke}
                    strokeDasharray={RING_LEN}
                    strokeDashoffset={dashOffset}
                    style={{ transition: "stroke-dashoffset 1.2s cubic-bezier(0.4,0,0.2,1)" }}
                  />
                </svg>
                <div className="score-center">
                  <span className="score-num">{score}</span>
                  <span className="score-den">/100</span>
                </div>
              </div>
              <div className="score-info">
                <div className="score-grade">
                  {score >= 80 ? "Looking good!" : score >= 60 ? "Needs work" : "Critical issues"}
                </div>
                <div className="score-url">{domain}</div>
                <div className="score-tags">
                  {score >= 80 ? <span className="stag stag-g">Good start</span> : null}
                  {results.wcag?.violations?.length > 0 ? (
                    <span className="stag stag-d">{results.wcag.violations.length} issues</span>
                  ) : (
                    <span className="stag stag-g">No violations flagged</span>
                  )}
                </div>
              </div>
            </div>

            <div className="results-section">
              <div className="section-label">Accessibility by user group</div>
              {Object.entries(personas).map(([key, persona]) => {
                const friction = Math.round(persona.friction_score ?? 0);
                const ease = Math.max(0, Math.min(100, 100 - friction));
                let barClass = "bf-g";
                if (friction >= 60) barClass = "bf-d";
                else if (friction >= 30) barClass = "bf-w";
                let statusClass = "stag-g";
                let statusText = "Good";
                if (friction >= 60) {
                  statusClass = "stag-d";
                  statusText = "High friction";
                } else if (friction >= 30) {
                  statusClass = "stag-w";
                  statusText = "Needs work";
                }
                const icons = { blind_user: "👁️", motor_impaired: "🖱️", dyslexic: "📖" };
                const icon = icons[key] || "✓";
                return (
                  <div key={key} className="metric-row">
                    <div className="m-label">
                      <span style={{ fontSize: "16px", marginRight: "6px" }}>{icon}</span>
                      {(persona.name || key).split("(")[0].trim()}
                    </div>
                    <div className="bar-track">
                      <div className={`bar-fill ${barClass}`} style={{ width: `${ease}%` }} />
                    </div>
                    <div className="m-pct">{ease}%</div>
                    <div className="m-status">
                      <span className={`stag ${statusClass}`}>{statusText}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="results-section">
              <div className="section-label">Quick fixes — ranked by impact</div>
              {violations.slice(0, 5).map((violation, i) => {
                const impact = violationImpact(violation.wcag);
                const fb = impact === "critical" ? "h" : impact === "serious" ? "m" : "l";
                return (
                  <div key={i} className="fix-item">
                    <div className="fix-num">{i + 1}</div>
                    <div className="fix-body">
                      <div className="fix-title">
                        [{violation.wcag}] {violation.title}
                      </div>
                      <div className="fix-sub">{violation.detail}</div>
                    </div>
                    <span className={`fix-badge fb-${fb}`}>{impact}</span>
                  </div>
                );
              })}
              {violations.length === 0 && (
                <p style={{ fontSize: 13, color: "var(--text-muted)" }}>No issues matched our heuristics on this page.</p>
              )}
            </div>

            <div className="results-section results-footer">
              <button type="button" className="btn-ghost" onClick={resetScan}>
                ← New scan
              </button>
              <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
                <button type="button" className="btn-ghost" onClick={generatePDF}>
                  Export report
                </button>
                <button type="button" className="btn-ghost" onClick={downloadFixedHtml}>
                  Fixed HTML
                </button>
                <button type="button" className="btn-solid" onClick={downloadFixGuide} style={{ background: "var(--accent)" }}>
                  Download Fix Guide
                </button>
                <button type="button" className="btn-ghost" onClick={() => setShowDetailedReport(true)}>
                  Detailed report →
                </button>
              </div>
            </div>
          </div>
        </main>
      ) : (
        <div className="report-wrap">
          <aside className="sidebar">
            <div className="score-card">
              <div className="score-top">
                <div className="rring-wrap">
                  <svg width="80" height="80" viewBox="0 0 80 80" aria-hidden>
                    <circle cx="40" cy="40" r="34" fill="none" stroke="#eeedea" strokeWidth="6" />
                    <circle
                      cx="40"
                      cy="40"
                      r="34"
                      fill="none"
                      strokeWidth="6"
                      strokeLinecap="round"
                      stroke={ringStroke}
                      strokeDasharray={MINI_RING_LEN}
                      strokeDashoffset={MINI_RING_LEN - (score / 100) * MINI_RING_LEN}
                    />
                  </svg>
                  <div className="rring-center">
                    <span className="rring-num">{score}</span>
                    <span className="rring-den">/100</span>
                  </div>
                </div>
                <div className="score-meta">
                  <div className="rtitle">{score >= 80 ? "Looking good" : score >= 60 ? "Needs work" : "Critical issues"}</div>
                  <div className="rurl">{domain}</div>
                  <div className="rdate">Scanned {new Date().toLocaleDateString()}</div>
                </div>
              </div>
              <div className="score-stats">
                <div className="ss"><div className="ss-label">Total</div><div className="ss-val">{violations.length}</div></div>
                <div className="ss"><div className="ss-label">Critical</div><div className="ss-val">{critCount}</div></div>
                <div className="ss"><div className="ss-label">Serious</div><div className="ss-val">{seriousCount}</div></div>
                <div className="ss"><div className="ss-label">Moderate</div><div className="ss-val">{moderateCount}</div></div>
              </div>
            </div>

            <div className="filter-card">
              <div className="card-label">Filter by severity</div>
              <div className="filter-row">
                <button type="button" className={`filt-btn ${severityFilter === "all" ? "active" : ""}`} onClick={() => setSeverityFilter("all")}>All <span className="fcount">{violations.length}</span></button>
                <button type="button" className={`filt-btn ${severityFilter === "critical" ? "active" : ""}`} onClick={() => setSeverityFilter("critical")}>Critical <span className="fcount">{critCount}</span></button>
                <button type="button" className={`filt-btn ${severityFilter === "serious" ? "active" : ""}`} onClick={() => setSeverityFilter("serious")}>Serious <span className="fcount">{seriousCount}</span></button>
                <button type="button" className={`filt-btn ${severityFilter === "moderate" ? "active" : ""}`} onClick={() => setSeverityFilter("moderate")}>Moderate <span className="fcount">{moderateCount}</span></button>
              </div>
            </div>

            <div className="groups-card">
              <div className="card-label">Accessibility by user group</div>
              {Object.entries(personas).map(([key, persona]) => {
                const friction = Math.round(persona.friction_score ?? 0);
                const ease = Math.max(0, Math.min(100, 100 - friction));
                const badgeClass = friction >= 60 ? "gb-r" : friction >= 30 ? "gb-w" : "gb-g";
                const badgeText = friction >= 60 ? "High friction" : friction >= 30 ? "Needs work" : "Good";
                const color = friction >= 60 ? "#A32D2D" : friction >= 30 ? "#BA7517" : "#3B6D11";
                return (
                  <div key={key} className="group-row">
                    <div className="gdot" style={{ background: color }} />
                    <div className="gname">{(persona.name || key).split("(")[0].trim()}</div>
                    <div className="gtrack">
                      <div className="gfill" style={{ background: color, width: `${ease}%` }} />
                    </div>
                    <div className="gpct">{ease}%</div>
                    <span className={`gbadge ${badgeClass}`}>{badgeText}</span>
                  </div>
                );
              })}
            </div>
          </aside>

          <div className="issues-col">
            <div className="issues-hdr">
              <h1>Full accessibility report</h1>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button type="button" className="btn-ghost" onClick={() => setShowDetailedReport(false)}>← Back</button>
                <button type="button" className="btn-ghost" onClick={generatePDF}>Export</button>
                <button type="button" className="btn-ghost" onClick={downloadFixedHtml}>Fixed HTML</button>
                <button type="button" className="btn-solid" onClick={downloadFixGuide}>Download Fix Guide</button>
              </div>
            </div>

            {filteredViolations.map((v, i) => {
              const impact = violationImpact(v.wcag);
              const issueKey = `${v.wcag}-${v.title}-${i}`;
              const isOpen = openIssueIndex === issueKey;
              return (
                <div key={issueKey} className={`issue-card${isOpen ? " is-open" : ""}`}>
                  <div className="issue-hdr" onClick={() => setOpenIssueIndex(isOpen ? null : issueKey)}>
                    <div className="inum">{i + 1}</div>
                    <div className="ititle-wrap">
                      <div className="iwcag">[{v.wcag}]</div>
                      <div className="ititle">{v.title}</div>
                      <div className="idesc">{v.detail}</div>
                    </div>
                    <span className={`fix-badge ${impact === "critical" ? "fb-h" : impact === "serious" ? "fb-m" : "fb-l"}`}>{impact}</span>
                    <button type="button" className={`expand-btn ${isOpen ? "open" : ""}`} aria-label="Expand issue">
                      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M2 4.5L7 9.5L12 4.5" />
                      </svg>
                    </button>
                  </div>
                  <div className={`issue-body ${isOpen ? "open" : ""}`}>
                    <div className="issue-body-inner">
                      <div className="issue-panes">
                        <div className="ipane">
                          <div className="pane-label">Problem</div>
                          <p>{v.detail}</p>
                        </div>
                        <div className="ipane">
                          <div className="pane-label">Solution</div>
                          <p>{getSolution(v.title)}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredViolations.length === 0 ? <p>No issues in this filter.</p> : null}
          </div>
        </div>
      )}

      {results && showDetailedReport ? (
        <div className="export-bar">
          <div className="export-info">
            <strong>{domain}</strong> · {violations.length} issues · Score: {score}/100 · {reportDate}
          </div>
          <div className="export-actions" style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button type="button" className="btn-ghost" onClick={resetScan}>
              ← New scan
            </button>
            <button type="button" className="btn-ghost" onClick={generatePDF}>
              Export
            </button>
            <button type="button" className="btn-ghost" onClick={downloadFixedHtml}>
              Fixed HTML
            </button>
            <button type="button" className="btn-solid" onClick={downloadFixGuide}>
              Download Fix Guide
            </button>
          </div>
        </div>
      ) : null}

      <footer>
        <div className="footer-brand">Empathy Debugger</div>
        <div className="footer-links">
          <a href="#">Privacy</a>
          <a href="#">Terms</a>
          <a href="#">API docs</a>
          <a href="#">GitHub</a>
        </div>
        <div>WCAG 2.2 · Built for inclusive web design</div>
      </footer>
    </div>
  );
}
