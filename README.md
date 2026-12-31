# BriefReady

Turns one vague client request into an editable, evidence-backed project brief.

**Live demo:** https://briefready-5fwp.onrender.com
(Free hosting: the first load after a quiet period may take a little while.)

Built by **Hardik Agrawal**, team **BluePrint** (solo).

## The problem

Client requests often leave out pages, features, content, deadlines or a definition of done. Builders guess, and client and builder end up expecting different results.

## What it does

- Separates details into **Confirmed**, **Unclear**, **Missing** and **Excluded**
- Underlines the client's supporting words; click a row to highlight them
- Lists prioritised questions to ask the client
- Lets you edit items (marked **Added by you**) and copy the brief or questions
- Masks emails and phone numbers in the browser before sending
- Shows loading, cancel, error and retry states

## Why you can check it

The model's labels are not trusted directly. Python rules (`api/rules.py`) check each result:

- A quote must match whole words in the request
- Confirmed text is replaced with the matched words, so the model cannot add claims to them
- A failed quote becomes Unclear, "To be confirmed"
- Vague terms such as "modern" or "ASAP" alone cannot be Confirmed
- Negated wording ("no login") cannot become a confirmed feature
- Uncovered checklist topics are marked Missing

Checklist: goal, pages, features, content, design, platform, deadline, budget, responsibilities, definition of done.

## Architecture

`React app -> FastAPI (POST /api/analyse) -> Gemini structured output -> rule checks -> review screen`

One Docker container serves both the web app and the API, deployed on Render.

- **Frontend:** React 19, TypeScript, Vite 6, GSAP
- **Backend:** Python, FastAPI, Pydantic v2, `google-genai`, `httpx`
- **Tests:** 94 pytest tests for the rules and API (Gemini is mocked)

## Run locally

Needs Python 3.12+, Node.js 22+ and a Gemini API key. Create `.env` in the project root:

```env
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.1-flash-lite
```

The fallback model is optional and is tried once on a `503`. `TRUSTED_PROXY_HOPS` can override the proxy setting used for rate limiting.

Backend (Windows PowerShell):

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r api\requirements-dev.txt
.venv\Scripts\python -m uvicorn api.main:app --port 8000
```

Frontend, in a second terminal:

```powershell
npm --prefix web install
npm --prefix web run dev
```

Open http://127.0.0.1:5173. Run tests with `.venv\Scripts\python -m pytest`.

## Privacy and security

- The API key stays on the server
- Request text is not logged, and Gemini calls set `store=False`. Google's API terms still apply, so don't paste sensitive information
- 5,000-character limit and 10 requests per minute per IP
- Pasted text is treated as untrusted data, and output is rendered without raw HTML

## Known limitations

- A matching quote does not prove the model understood it, so review each item
- Vague-term and negation rules are English word lists and can miss phrasing
- Only emails and phone numbers are masked, and unusual formats may be missed
- No saved history: refreshing clears the brief
- The rate limit is held in memory and resets on restart
- Conflict detection and client replies are not available yet
- At 360px the "Sample" badge overlaps a top-bar button
- No automated frontend tests

## Planned next

1. Client reply loop with tracked changes
2. Conflict detection between requirements
3. Hindi and Hinglish support

## AI tool disclosure

- **Google Antigravity:** wrote and tested code under my direction
- **Claude (Anthropic):** planning, prompts and README drafting
- **Gemini:** analyses requests inside the product
