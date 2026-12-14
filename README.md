# TrainVision AI — Railway Operations Control Center

**TrainVision AI** is a real-time railway platform-scheduling, live corridor tracking, analytics, and disruption-simulation control center built for the South Eastern Railway corridor connecting **Howrah Junction (`HWH`)**, **Santragachi Junction (`SRC`)**, and **Kharagpur Junction (`KGP`)**.

Railway station controllers routinely juggle tight platform capacities, overlapping arrivals, late-running expresses, freight traffic, and sudden platform closures. TrainVision AI assists controllers by combining **Operations Research optimization**, **live telemetry streaming**, **non-destructive What-If simulation**, **persistent override auditing**, and a **context-aware AI Operations Copilot** in a single web workspace.

---

## What TrainVision AI Does

### 1. Automated Platform Scheduling & Conflict Resolution
At the core of TrainVision AI are two independent scheduling engines that allocate platforms and resolve arrival/departure clashes across all three corridor stations (`HWH`: 8 platforms, `SRC`: 4 platforms, `KGP`: 6 platforms), enforcing a **5-minute minimum safety headway** between consecutive trains on the same platform and a minimum 5-minute dwell time:

- **Greedy Heuristic Optimizer:**
  1. Prioritizes trains with manual controller overrides first, followed by higher train priority (1–10) and earlier scheduled arrival.
  2. Attempts to place each train on its preferred platform at its scheduled arrival time.
  3. If that platform is occupied or within the 5-minute headway buffer (or closed for maintenance), it searches alternate open platforms at the same time.
  4. If all open platforms are busy, it delays the train in **2-minute increments** (up to **30 minutes**) until a conflict-free slot opens—or force-assigns the least-busy platform after 30 minutes and flags the train for manual review.
  5. Logs every detected clash with root cause, resolution details, and severity (`low`, `medium`, `high`, `critical`).

- **PuLP CBC Integer Linear Programming (ILP) Optimizer:**
  - Formulates each station's schedule as a Mixed Integer Linear Program solved via **PuLP's CBC solver** (up to a 15-second per-station time limit and 60-minute max delay bound).
  - Uses binary platform-assignment variables (`x[t, p]`), continuous arrival times (`start[t]`), and disjunctive big-M sequencing constraints (`order[a, b]`) to guarantee no two trains share a platform without the 5-minute safety headway.
  - Minimizes **priority-weighted total delay** (`sum(priority[t] * delay[t])`), ensuring high-priority trains (e.g., Vande Bharat, Rajdhani, Shatabdi, Duronto) are protected while lower-priority trains absorb unavoidable delays.
  - Controllers can toggle between **Greedy** and **ILP** live from the top navigation bar and immediately inspect how schedules, delays, and conflicts change.

---

### 2. Live RailRadar Ingestion & Corridor Telemetry
TrainVision AI connects to live Indian Railways operations while staying resilient when offline or rate-limited:

- **Live Station Boards + Automatic Fallback:** Fetches live arrival/departure boards for `HWH`, `SRC`, and `KGP` from the **RailRadar API**, mapping train categories (Vande Bharat/Rajdhani/Shatabdi → `10`, Duronto → `9`, Superfast → `8`, Mail/Express/Intercity → `7`, Local/MEMU/DEMU → `5`, Passenger → `4`, Freight → `2`) into scheduling priorities. Responses are cached (default 30 minutes) to stay within API quotas, and automatically fall back to a built-in corridor dataset (`trains.json`) if no API key is configured or an outage occurs.
- **Smart Corridor Prioritization:** To avoid wasting telemetry quota on dozens of idle trains, the tracker scores active visits by **time proximity** to the current clock, **operational priority**, and **active movement/delay continuity**, selecting up to 10 key trains balanced across `KGP`, `SRC`, and `HWH`.
- **Live GPS, Great-Circle Bearing & WebSocket Streaming:**
  - Pulls live coordinates, segment progress, speed (`km/h`), and delay minutes from RailRadar (or synthesizes realistic corridor movement for demo trains).
  - Interpolates coordinates between route stops when needed and computes true spherical compass bearings (`0°–360°`).
  - Smoothly extrapolates moving train positions along their heading vectors between API refreshes and pushes updates to connected browsers **every 10 seconds over WebSockets**, rendered on an interactive **SVG Corridor Route Map (`KGP → SRC → HWH`)** with live status badges, cardinal headings, and search/sector filtering.

---

### 3. Head-to-Head Analytics & Platform Occupancy Gantt
Controllers can evaluate schedule quality and solver trade-offs in real time:

- **Greedy vs. ILP Live Benchmarking:** Runs both optimizers side-by-side over the current station window (focusing on the nearest upcoming trains per station while keeping overridden trains in view) and compares **on-time percentage**, **total delay minutes**, **priority-weighted delay**, **maximum single-train delay**, **conflict count**, and **solver execution time (ms)**—automatically recommending whichever algorithm achieves lower priority-weighted delay.
- **Interactive Platform Occupancy Gantt & Utilization:** Visualizes every platform's timeline across `HWH`, `SRC`, and `KGP`, computes per-platform and per-station occupancy percentages, and lets controllers click scheduled train bars to pre-fill manual overrides.

---

### 4. Non-Destructive What-If Disruption Simulator
Before disruptions hit live operations—or before committing to a mitigation plan—controllers can test scenarios safely in memory without altering saved database overrides:

- **Platform Maintenance Closures:** Block specific platforms at any station (validating that at least one platform stays open) to see how trains reroute.
- **Delay Injections:** Add cascading arrival/departure delays (in minutes) to specific incoming trains.
- **Extra / Emergency Train Insertions:** Inject unscheduled special trains with custom priority, dwell window, and preferred platform.
- **Impact Diff & Solver Comparison:** Runs both Greedy and ILP against the disrupted state, compares baseline vs. disrupted KPIs, and lists every **impacted train** with its platform change, arrival shift, and delay delta.

---

### 5. Manual Controller Overrides & SQLite Audit Trail
Human controllers always retain final authority over automated optimizers:

- **Pinned Platform Overrides:** Assign any train at a station to a specific platform. Both Greedy and ILP treat active overrides as hard constraints (flagging overlaps for manual review if an override creates a clash).
- **Zero-Config Persistence & Audit Log:** Overrides and every controller action (`OVERRIDE`, `UNOVERRIDE`, `RESET`) are stored in a local **SQLite** database via SQLAlchemy, providing a searchable, timestamped audit history in the UI.

---

### 6. Actionable AI Operations Copilot (Google Gemini)
Powered by the `google-genai` SDK (`gemini-flash-latest` by default), the slide-out AI Copilot translates raw schedule tables and conflict logs into clear operational guidance:

- **Context-Grounded Operations Chat:** Controllers can ask free-text questions (e.g., *"Why was T104 delayed?"* or jump straight from a train on the Live Radar). Prompts are grounded directly in the active schedule, station platform counts, and conflict log.
- **One-Click Smart Recommendations:** When conflicts exist, the AI generates structured JSON recommendations (`train_id`, `station_id`, `recommended_platform`, rationale, and priority level). Every suggested platform is validated against that station's actual platform capacity (`1..N`) and rendered with **Apply Override** and **Pre-fill** actions.

---

### 7. Session-Protected Controller Access
The control center workspace is protected by server-verified, HMAC-SHA256 signed HTTP-only cookies (`tv_session`, 7-day expiry, verified via timing-safe comparison), supporting:
- **Google OAuth 2.0** sign-in
- **6-Digit Email OTP** verification delivered via **Resend** (`tv_otp` challenge cookie, 10-minute expiry)

---

## Tech Stack & High-Level Layout

| Component | Stack |
|---|---|
| **Backend (`backend/`)** | Python 3.12, FastAPI (`0.115.0`), Uvicorn, Pydantic v2, PuLP (`2.9.0` CBC), SQLAlchemy (`2.0.35`), SQLite, `google-genai` (`1.2.0`) |
| **Frontend (`frontend/`)** | Next.js (`16.3.5`), React (`19.2.8`), TypeScript (`^5`), Tailwind CSS v4 |
| **External Integrations** | RailRadar REST API (live boards & train GPS), Google Gemini API, Google OAuth 2.0, Resend Email API |

- **`backend/`** — FastAPI server (`main.py`), Greedy & ILP optimizers, RailRadar ingestion & telemetry extrapolation, analytics/What-If simulation engine, Gemini AI copilot, WebSocket broadcaster, SQLite ORM models, and `trains.json` fallback data.
- **`frontend/`** — Next.js App Router application featuring the auth gate, route guard proxy, API/WebSocket client, and four main operational views (`ScheduleView`, `LiveRadar` + `RadarRouteMap`, `AnalyticsView`, `SimulationView`) alongside `ControlPanel`, `AuditLogModal`, and `AIAssistant`.

---

## Getting Started

No Docker or external database server is required; the backend initializes `backend/trainvision.db` automatically on startup.

### 1. Run the Backend
```bash
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

**Optional `backend/.env` variables:**
- `DATABASE_URL` — SQLAlchemy connection string (defaults to local SQLite `backend/trainvision.db`)
- `RAILRADAR_API_KEY` / `RAILRADAR_BASE_URL` / `RAILRADAR_HOURS_AHEAD` — Enables live RailRadar boards and GPS tracking (falls back to `trains.json` when unset)
- `RAILRADAR_CACHE_TTL` / `RAILRADAR_POSITION_CACHE_TTL` / `RAILRADAR_MAX_TRACKED_TRAINS` — Cache TTLs (defaults `1800s` / `300s`) and max tracked trains (default `10`)
- `GEMINI_API_KEY` / `GEMINI_MODEL` — Enables AI Operations Chat and Recommendations (defaults to `gemini-flash-latest`)

### 2. Run the Frontend
```bash
cd frontend
npm install
npm run dev
```
> **Windows PowerShell:** Use `npm.cmd run dev` if script execution policy blocks `npm.ps1`.

**`frontend/.env` variables:**
- `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` — Backend URLs (default `http://127.0.0.1:8000` and `ws://127.0.0.1:8000`)
- `AUTH_SECRET` — Secret key (`>= 16` chars) for HMAC cookie signing
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` — Google OAuth 2.0 credentials
- `RESEND_API_KEY` / `RESEND_FROM_EMAIL` — Resend credentials for Email OTP login

Open **`http://127.0.0.1:3000`** in your browser. Interactive backend API documentation is also available at **`http://127.0.0.1:8000/docs`** once the server is running.

---

## Verification & Tests

```bash
# Backend unit tests (optimizers, blocked platforms, analytics, simulation, AI helpers)
python -m unittest backend/tests/test_features.py -v

# Frontend type check & linter
cd frontend
npx tsc --noEmit
npm run lint
```