import { existsSync } from "node:fs";
import axe from "axe-core";
import { assertPublicUrl, isPublicHost } from "./ssrf.mjs";
import { buildReport } from "./scoring.mjs";

const NAV_TIMEOUT_MS = 25_000;
const AXE_TIMEOUT_MS = 20_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 EmpathyDebugger";
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const LOCAL_CHROME = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

let browserPromise = null;

async function launchBrowser() {
  const puppeteer = (await import("puppeteer-core")).default;
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const chromium = (await import("@sparticuz/chromium")).default;
    return puppeteer.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true,
    });
  }
  const executablePath = LOCAL_CHROME.find((p) => existsSync(p));
  if (!executablePath) throw new Error("No local Chrome found. Set CHROME_PATH to a Chrome/Chromium executable.");
  return puppeteer.launch({ executablePath, headless: true });
}

/** One browser per warm function instance; relaunch if it died. */
async function getBrowser() {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b?.connected) return b;
  }
  browserPromise = launchBrowser();
  return browserPromise;
}

/** Flattens the browser's accessibility tree into what a screen reader would announce. */
function screenReaderLines(tree, limit = 300) {
  const lines = [];
  const skip = new Set(["generic", "none", "StaticText", "InlineTextBox", "LineBreak", "paragraph", "RootWebArea"]);
  (function walk(node) {
    if (!node || lines.length >= limit) return;
    if (!skip.has(node.role)) {
      const parts = [node.role === "heading" && node.level ? `heading level ${node.level}` : node.role];
      parts.push(node.name ? `"${node.name.trim().slice(0, 140)}"` : node.role.match(/link|button|image|img|textbox|combobox|checkbox/) ? "(no name)" : "");
      if (node.name || parts[1]) lines.push(parts.filter(Boolean).join(" "));
    }
    (node.children || []).forEach(walk);
  })(tree);
  return lines;
}

export async function runAudit(rawUrl) {
  const url = await assertPublicUrl(rawUrl);
  const browser = await getBrowser();
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  try {
    await page.setViewport({ width: 1280, height: 800 });
    await page.setUserAgent(USER_AGENT);
    // Some sites forbid injected scripts with a Content-Security-Policy; axe has to run regardless.
    await page.setBypassCSP(true);

    // Re-check every navigation (redirects, frames) so a public URL can't bounce to an internal one.
    await page.setRequestInterception(true);
    page.on("request", async (req) => {
      if (req.isInterceptResolutionHandled()) return;
      try {
        if (req.isNavigationRequest()) {
          const u = new URL(req.url());
          const allowed = u.protocol === "http:" || u.protocol === "https:" ? await isPublicHost(u.hostname) : u.protocol !== "file:";
          if (!allowed) return void (await req.abort("blockedbyclient"));
        }
        await req.continue();
      } catch {
        /* request already handled or page closed */
      }
    });

    let response;
    try {
      response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
    } catch (e) {
      const msg = String(e?.message || "");
      if (e?.name === "TimeoutError") throw Object.assign(new Error("The page took too long to load."), { status: 504 });
      // Chrome aborts a navigation that turns into a download (a PDF, a zip).
      if (msg.includes("ERR_ABORTED")) throw Object.assign(new Error("That address downloads a file, not a web page."), { status: 422 });
      throw Object.assign(new Error("Couldn't load that page."), { status: 502 });
    }
    const contentType = response?.headers()["content-type"] || "";
    if (contentType && !/html|xml/i.test(contentType)) {
      throw Object.assign(new Error(`That address returns a file (${contentType.split(";")[0]}), not a web page.`), { status: 422 });
    }
    const httpStatus = response?.status() ?? null;
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 4000 }).catch(() => {});

    const screenshot = await page
      .screenshot({ type: "jpeg", quality: 55, encoding: "base64" })
      .then((b64) => `data:image/jpeg;base64,${b64}`)
      .catch(() => null);

    await page.evaluate(axe.source);
    const axeRun = page.evaluate(async (tags) => {
      const res = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
      const out = res.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        tags: v.tags,
        help: v.help,
        description: v.description,
        helpUrl: v.helpUrl,
        count: v.nodes.length,
        nodes: v.nodes.slice(0, 8).map((n) => ({
          target: n.target.flat().join(" "),
          html: n.html.slice(0, 400),
          summary: n.failureSummary || "",
        })),
      }));
      // axe only flags autoplaying audio; autoplaying video is also a time/attention barrier (WCAG 2.2.2).
      const auto = [...document.querySelectorAll("video[autoplay]")];
      if (auto.length) {
        out.push({
          id: "autoplay-video",
          impact: "moderate",
          tags: ["wcag2a", "wcag222", "cat.time-and-media"],
          help: "Video should not autoplay without a way to pause it",
          description: "Autoplaying video creates motion and time pressure that can distract or disorient users.",
          helpUrl: "https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html",
          count: auto.length,
          nodes: auto.slice(0, 8).map((el) => ({
            target: el.id ? `#${el.id}` : "video[autoplay]",
            html: el.outerHTML.slice(0, 400),
            summary: "Remove autoplay, or provide a visible pause control and respect prefers-reduced-motion.",
          })),
        });
      }
      return out;
    }, AXE_TAGS);
    axeRun.catch(() => {}); // a late failure after the timeout wins must not go unhandled
    let axeTimer;
    const axeViolations = await Promise.race([
      axeRun,
      new Promise((_, reject) => {
        axeTimer = setTimeout(
          () => reject(Object.assign(new Error("The page is too large to check in time."), { status: 504 })),
          AXE_TIMEOUT_MS
        );
      }),
    ]).finally(() => clearTimeout(axeTimer));

    const { text, paragraphWordCounts } = await page.evaluate(() => {
      const root = document.querySelector("main, [role='main'], article") || document.body;
      const paras = [...root.querySelectorAll("p, li")]
        .map((p) => (p.innerText || "").trim())
        .filter((t) => t.split(/\s+/).length >= 5);
      return {
        text: (paras.length ? paras.join("\n") : root.innerText || "").slice(0, 200_000),
        paragraphWordCounts: paras.map((t) => t.split(/\s+/).length),
      };
    });

    const tree = await page.accessibility.snapshot({ interestingOnly: true }).catch(() => null);

    return buildReport({
      url,
      finalUrl: page.url(),
      httpStatus,
      axeViolations,
      text,
      paragraphWordCounts,
      screenReader: screenReaderLines(tree),
      screenshot,
    });
  } finally {
    await context.close().catch(() => {});
  }
}
