// API unit tests: `npm run test:api` (node:test, no browser or network needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { wcagFromTags, personasFor, issuePoints, readability, buildReport } from "../server/scoring.mjs";
import { isPublicHost, assertPublicUrl } from "../server/ssrf.mjs";
import { takeToken, resetLimits, LIMIT, WINDOW_MS } from "../server/limit.mjs";
import handler from "../api/audit.mjs";

test("wcagFromTags turns axe tags into WCAG references", () => {
  assert.equal(wcagFromTags(["wcag2a", "wcag111", "cat.text-alternatives"]), "1.1.1");
  assert.equal(wcagFromTags(["wcag1412", "wcag143"]), "1.4.12, 1.4.3");
  assert.equal(wcagFromTags(["best-practice"]), "Best practice");
  assert.equal(wcagFromTags([]), "—");
});

test("personasFor maps rules to the groups they block", () => {
  assert.deepEqual(personasFor({ id: "image-alt", tags: ["cat.text-alternatives"] }), ["blind_user"]);
  assert.deepEqual(personasFor({ id: "color-contrast", tags: ["cat.color"] }), ["dyslexic"]);
  assert.ok(personasFor({ id: "target-size", tags: [] }).includes("motor_impaired"));
  assert.deepEqual(personasFor({ id: "unknown", tags: [] }), ["blind_user"]);
});

test("issuePoints grows with impact and count, capped at 30", () => {
  assert.ok(issuePoints({ impact: "critical", count: 1 }) > issuePoints({ impact: "minor", count: 1 }));
  assert.ok(issuePoints({ impact: "serious", count: 8 }) > issuePoints({ impact: "serious", count: 1 }));
  assert.equal(issuePoints({ impact: "critical", count: 10_000 }), 30);
});

test("readability needs enough text and returns a grade", () => {
  assert.equal(readability("Too short.").grade_level, null);
  const text = "The cat sat on the mat. It was a warm day. The sun was out and the sky was blue. ".repeat(5);
  const r = readability(text, [20, 20]);
  assert.ok(r.grade_level >= 0 && r.grade_level < 6, `grade ${r.grade_level}`);
  assert.equal(r.avg_words_per_paragraph, 20);
});

test("buildReport scores a clean page 100 and ranks issues by points", () => {
  const clean = buildReport({ url: "https://a.example/", finalUrl: "https://a.example/", axeViolations: [], text: "", paragraphWordCounts: [], screenReader: [] });
  assert.equal(clean.overall_score, 100);
  assert.equal(clean.http_status, null);

  const v = (id, impact, count, tags) => ({ id, impact, count, tags, help: id, description: id, helpUrl: "", nodes: [] });
  const report = buildReport({
    url: "https://a.example/",
    finalUrl: "https://a.example/",
    httpStatus: 200,
    axeViolations: [v("region", "moderate", 2, ["best-practice"]), v("image-alt", "critical", 9, ["wcag111", "cat.text-alternatives"])],
    text: "",
    paragraphWordCounts: [],
    screenReader: [],
  });
  assert.equal(report.violations[0].id, "image-alt");
  assert.equal(report.violations[0].wcag, "1.1.1");
  assert.ok(report.overall_score < 100);
  assert.equal(report.http_status, 200);
});

test("isPublicHost rejects private, loopback and metadata addresses", async () => {
  for (const host of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "[::1]", "::ffff:127.0.0.1", "0.0.0.0", ""]) {
    assert.equal(await isPublicHost(host), false, host);
  }
  assert.equal(await isPublicHost("1.1.1.1"), true);
});

test("assertPublicUrl rejects bad input with status 400", async () => {
  for (const raw of ["", "not a url", "ftp://1.1.1.1/", "file:///etc/passwd", "http://169.254.169.254/latest/meta-data"]) {
    await assert.rejects(assertPublicUrl(raw), (e) => e.status === 400, raw);
  }
  assert.equal(await assertPublicUrl("https://1.1.1.1/x"), "https://1.1.1.1/x");
  await assert.rejects(assertPublicUrl("https://no-such-host.invalid/"), (e) => e.status === 400 && /couldn't be found/.test(e.message));
});

test("takeToken allows LIMIT scans per window, then asks the client to wait", () => {
  resetLimits();
  const t0 = 1_000_000;
  for (let i = 0; i < LIMIT; i++) assert.equal(takeToken("ip", t0), 0);
  const wait = takeToken("ip", t0 + 1000);
  assert.ok(wait > 0 && wait <= WINDOW_MS / 1000);
  assert.equal(takeToken("other", t0 + 1000), 0);
  assert.equal(takeToken("ip", t0 + WINDOW_MS), 0);
});

function call(method, body, ip = "203.0.113.9") {
  return new Promise((resolve) => {
    const headers = {};
    const res = {
      setHeader: (k, v) => (headers[k.toLowerCase()] = v),
      status(code) {
        this.code = code;
        return this;
      },
      json(obj) {
        resolve({ code: this.code, body: obj, headers });
      },
    };
    handler({ method, body, headers: { "x-forwarded-for": ip } }, res);
  });
}

test("the handler validates requests before starting a browser", async () => {
  resetLimits();
  assert.equal((await call("GET")).code, 405);
  assert.equal((await call("POST", "{bad json")).code, 400);
  assert.equal((await call("POST", { url: 42 })).code, 400);
  assert.equal((await call("POST", { url: `https://a.example/${"x".repeat(3000)}` })).code, 400);
  const blocked = await call("POST", { url: "http://127.0.0.1/" });
  assert.equal(blocked.code, 400);
  assert.match(blocked.body.detail, /public website/);
});

test("the handler answers 429 with Retry-After once the limit is hit", async () => {
  resetLimits();
  for (let i = 0; i < LIMIT; i++) await call("POST", { url: "http://10.0.0.1/" }, "198.51.100.7");
  const res = await call("POST", { url: "http://10.0.0.1/" }, "198.51.100.7");
  assert.equal(res.code, 429);
  assert.ok(Number(res.headers["retry-after"]) > 0);
});
