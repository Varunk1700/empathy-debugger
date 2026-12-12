# Empathy Debugger

Scan any public URL and see how accessible it is for **blind**, **motor-impaired**, and **dyslexic** users.
It loads the page in a real (headless Chromium) browser, runs WCAG 2.2-based checks, simulates a screen reader,
measures reading level, and gives you a scored report plus a downloadable fix guide.

## Stack

- `frontend/` – React (Create React App)
- `backend/` – FastAPI + Playwright (Chromium) + readability-lxml

## Run locally

Backend:

```bash
cd backend
python -m venv venv && venv\Scripts\activate   # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
python -m playwright install chromium
uvicorn main:app --reload --port 8000
```

Frontend:

```bash
cd frontend
npm install
npm start          # http://localhost:3000, talks to http://localhost:8000 by default
```

## Configuration

| Where    | Variable            | Purpose                                                       |
|----------|---------------------|---------------------------------------------------------------|
| frontend | `REACT_APP_API_URL` | Backend base URL (default `http://localhost:8000`)            |
| backend  | `ALLOWED_ORIGINS`   | Comma-separated CORS origins (default `*`)                    |

## API

`POST /api/audit` with `{"url": "https://example.com"}` returns violations, persona friction scores,
readability grade, screen-reader simulation, an overall 0–100 score, and a fix guide.
`GET /health` is a liveness check.

Only public addresses are scanned; localhost and private-network URLs are rejected.
