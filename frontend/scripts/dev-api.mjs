// Local stand-in for the Vercel function: `npm run dev:api` (port 3001). `npm start` proxies /api here.
import http from "node:http";
import handler from "../api/audit.mjs";

const PORT = Number(process.env.API_PORT || 3001);

http
  .createServer(async (req, res) => {
    if (!req.url.startsWith("/api/audit")) {
      res.writeHead(404).end();
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    req.body = raw;
    res.status = (code) => ((res.statusCode = code), res);
    res.json = (obj) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(obj));
    };
    await handler(req, res);
  })
  .listen(PORT, () => console.log(`audit API on http://localhost:${PORT}/api/audit`));
