# Empathy Debugger

**Live: https://empathy-debugger.vercel.app**

![Empathy Debugger landing page](frontend/public/og.png)

Scan any public web page and see how accessible it is for **blind and screen reader**, **motor impaired and keyboard**,
and **dyslexia and low vision** users.

It loads the page in headless Chromium, runs the [axe-core](https://github.com/dequelabs/axe-core) rule engine
against WCAG 2.2 A/AA, reads the browser's accessibility tree the way a screen reader would, measures reading level,
and returns a scored report with the exact elements to fix. The report downloads as a printable HTML file.

Share a result with a link: `https://empathy-debugger.vercel.app/?url=example.com` runs a fresh scan of that page
(add `&view=report` to open the full report).

## Stack

Everything lives in `frontend/` (the Vercel project's root directory):

- React (Create React App) in `frontend/src/`
- One Vercel Function, `frontend/api/audit.mjs`, using `puppeteer-core` + `@sparticuz/chromium` + `axe-core`
- `frontend/server/` holds the audit (`audit.mjs`), scoring (`scoring.mjs`), the public-URL guard (`ssrf.mjs`)
  and a per-instance rate limit (`limit.mjs`)

## Run locally

Needs Node 24 and a local Chrome or Edge (auto-detected, or set `CHROME_PATH`).

```bash
cd frontend
npm install
npm run dev:api   # audit API on http://localhost:3001
npm start         # app on http://localhost:3000, proxies /api to the dev API
```

## Test

```bash
cd frontend
npm run test:api  # scoring, SSRF guard, rate limit and request validation (no browser needed)
npm run build
```

GitHub Actions runs both on every push and pull request.

## Deploy

Push to `main`; the Vercel project builds the React app and the function together (see `frontend/vercel.json`,
which also sets the Content-Security-Policy and other security headers).

## API

`POST /api/audit` with `{"url": "https://example.com"}` returns `overall_score` (0–100), per-persona
`friction_score`s, `violations` (axe rule, WCAG criteria, impact, affected elements, fix summary, docs link),
`readability`, a `screen_reader.simulation`, the page's `http_status`, and a viewport `screenshot`.

| Status | Meaning |
| --- | --- |
| 400 | Not a valid, public http(s) address |
| 422 | The address returns a file (PDF, image), not a web page |
| 429 | Too many scans from one connection; wait for `Retry-After` seconds |
| 502 / 504 | The page couldn't be loaded, or took too long to load or check |

Only public addresses are scanned: localhost, private networks and cloud metadata IPs are rejected, including via redirects.

## Limits

Automated rules find roughly a third of WCAG failures. Test with a keyboard and a screen reader before calling a page done.
