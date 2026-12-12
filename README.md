# Empathy Debugger

Scan any public URL and see how accessible it is for **blind / screen-reader**, **motor-impaired / keyboard**,
and **dyslexic / low-vision** users.

It loads the page in headless Chromium, runs the [axe-core](https://github.com/dequelabs/axe-core) rule engine
against WCAG 2.2 A/AA, reads the browser's accessibility tree the way a screen reader would, measures reading level,
and returns a scored report with the exact elements to fix. The report downloads as a printable HTML file.

## Stack

- React (Create React App) in `src/`
- One Vercel Function, `api/audit.mjs`, using `puppeteer-core` + `@sparticuz/chromium` + `axe-core`
- `server/` holds the audit (`audit.mjs`), scoring (`scoring.mjs`) and the public-URL guard (`ssrf.mjs`)

## Run locally

Needs Node 24 and a local Chrome or Edge (auto-detected, or set `CHROME_PATH`).

```bash
npm install
npm run dev:api   # audit API on http://localhost:3001
npm start         # app on http://localhost:3000, proxies /api to the dev API
```

## Deploy

Push to `main`; the Vercel project builds the React app and the function together (see `vercel.json`).

## API

`POST /api/audit` with `{"url": "https://example.com"}` returns `overall_score` (0–100), per-persona
`friction_score`s, `violations` (axe rule, WCAG criteria, impact, affected elements, fix summary, docs link),
`readability`, a `screen_reader.simulation`, and a viewport `screenshot`.

Only public addresses are scanned: localhost, private networks and cloud metadata IPs are rejected, including via redirects.
