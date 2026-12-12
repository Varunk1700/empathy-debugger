import { runAudit } from "../server/audit.mjs";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ detail: "Use POST with a JSON body: {\"url\": \"https://example.com\"}" });
  }
  const body = typeof req.body === "string" ? safeJson(req.body) : req.body || {};
  try {
    const report = await runAudit(body.url);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json(report);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error("audit failed", body.url, err);
    return res.status(status).json({ detail: err.status ? err.message : "Something went wrong while scanning that page." });
  }
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
