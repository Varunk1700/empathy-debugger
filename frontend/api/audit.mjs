import { runAudit } from "../server/audit.mjs";
import { takeToken } from "../server/limit.mjs";

const MAX_URL_LENGTH = 2048;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ detail: "Use POST with a JSON body: {\"url\": \"https://example.com\"}" });
  }
  res.setHeader("Cache-Control", "no-store");

  const body = typeof req.body === "string" ? safeJson(req.body) : req.body || {};
  if (typeof body.url !== "string" || !body.url.trim()) {
    return res.status(400).json({ detail: "Send the page address as \"url\"." });
  }
  if (body.url.length > MAX_URL_LENGTH) {
    return res.status(400).json({ detail: "That address is too long to scan." });
  }

  // Each scan starts a browser, so cap how many one visitor can start per warm instance.
  // The Vercel firewall rule on /api/audit is the main limit; this backs it up.
  const wait = takeToken(clientIp(req));
  if (wait > 0) {
    res.setHeader("Retry-After", String(wait));
    return res.status(429).json({ detail: `Too many scans from your connection. Wait ${wait} seconds, then scan again.` });
  }

  try {
    const report = await runAudit(body.url);
    return res.status(200).json(report);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error("audit failed", body.url, err);
    return res.status(status).json({ detail: err.status ? err.message : "Something went wrong while scanning that page." });
  }
}

function clientIp(req) {
  const fwd = req.headers?.["x-forwarded-for"];
  return (Array.isArray(fwd) ? fwd[0] : fwd || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
