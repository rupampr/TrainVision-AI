# TrainVision AI — Railway Operations Control Center

An intelligent railway platform-scheduling, live-telemetry, analytics, and disruption-simulation control center for the South Eastern Railway corridor (**Howrah Junction `HWH`**, **Santragachi Junction `SRC`**, and **Kharagpur Junction `KGP`**).

TrainVision AI pairs **deterministic Operations Research optimization** (Greedy heuristic vs. PuLP CBC Integer Linear Programming) with **real-time WebSocket tracking**, a **non-destructive What-If disruption sandbox**, **SQLite-backed controller audit logging**, and an **actionable AI Operations Copilot** that lets controllers apply recommended platform overrides in one click.

---

## 1. System Architecture

```text
┌────────────────────────────────────┐        REST / WS        ┌─────────────────────────────────────┐
│              Frontend              │◄───────────────────────►│               Backend               │
│   Next.js 16 · React 19 · TW v4    │                         │          FastAPI + Uvicorn          │
│                                    │                         │                                     │
│  • Schedule & Conflict Console     │                         │  • Greedy & PuLP ILP Optimizers     │
│  • Live Track Radar (WebSocket)    │                         │  • Benchmarking & What-If Simulator │
│  • Analytics & Gantt Timeline      │                         │  • WebSocket Broadcast Loop (10s)   │
│  • What-If Disruption Simulator    │                         │  • AI Copilot & Recommendations     │
│  • Google OAuth + Resend Email OTP │                         └──────────┬────────────────┬─────────┘
└────────────────────────────────────┘                                    │ SQLAlchemy     │ REST
                                                                          ▼                ▼
                                                               ┌──────────────────┐  ┌──────────────────────┐
                                                               │      SQLite      │  │    RailRadar API     │
                                                               │ • overrides      │  │ • Live station boards│
                                                               │ • audit_log      │  │ • GPS & speed/bearing│
                                                               └──────────────────┘  │ • Cached w/ fallback │
                                                                                     └──────────────────────┘
```

### Tech Stack
| Layer | Technologies |
|---|---|
| **Backend** | Python 3.12, FastAPI (`0.115.0`), Uvicorn, Pydantic v2, PuLP (`2.9.0` CBC solver), SQLAlchemy (`2.0.35`), SQLite |
| **Frontend** | Next.js (`16.3.5`), React (`19.2.8`), TypeScript, Tailwind CSS v4 |
| **Auth & Notifications** | HMAC-SHA256 HTTP-only sessions, Google OAuth 2.0 (redirect + GIS ID token), Resend Email 6-digit OTP |
| **Live Telemetry & AI** | WebSockets (`/ws`), RailRadar REST API (cached with offline static fallback), AI Operations Engine |

---

## 2. Corridor & Scheduling Model

The control center manages three stations along the South Eastern Railway corridor:

| Station Code | Station Name | Platforms |
|---|---|---|
| `HWH` | Howrah Junction | 8 |
| `SRC` | Santragachi Junction | 4 |
| `KGP` | Kharagpur Junction | 6 |

### Two Scheduling Engines
1. **Greedy Heuristic (`optimizer.py`)** — Sorts fixed controller overrides first, then priority (descending) and scheduled arrival. Assigns the preferred platform when free with a **5-minute minimum headway**, tries alternate platforms at the same time, and incrementally shifts arrival times in 2-minute steps (up to 30 minutes) if all platforms are busy.
2. **Integer Linear Programming (`ilp_optimizer.py`)** — Solves a PuLP CBC MILP formulation per station using binary platform assignment (`x[t, p]`), continuous arrival times (`start[t]`), and disjunctive big-M headway sequencing (`order[t1, t2]`) to **minimize priority-weighted total delay** (`sum(priority[t] * delay[t])`) while honoring all manual overrides and blocked maintenance platforms.

---

## 3. Key Capabilities

### Four Control-Center Views
1. **Timetable & Conflicts (`ScheduleView.tsx`)** — Live platform allocation schedule, KPI summary cards (active trains, delayed/conflict count, on-time %), station sector filtering (`ALL`, `HWH`, `SRC`, `KGP`), override badges, and automated conflict resolution logs.
2. **Live Track Radar (`LiveRadar.tsx`)** — Real-time WebSocket (`/ws`, 10-second push with HTTP hydration and auto-reconnect) corridor tracker across `KGP -> SRC -> HWH` displaying speed, compass bearing, delay telemetry, search/sector filters, and direct AI Copilot query handoff.
3. **Analytics & Platform Gantt (`AnalyticsView.tsx`)** — Head-to-head **Greedy vs. ILP** live benchmark (on-time %, total delay, priority-weighted delay, max delay, conflict count, solver runtime in ms, and recommended algorithm), interactive **Platform Occupancy Gantt Timeline** (click any train bar to prefill an override), and per-station/platform utilization metrics.
4. **What-If Disruption Simulator (`SimulationView.tsx`)** — Non-destructive in-memory sandbox to test **platform maintenance closures** (`blocked_platforms`), **delay injections** on incoming trains, and **extra/emergency train insertions**, complete with Greedy vs. ILP disruption comparison and an **Impacted Trains Diff Table**.

### Controller Tools, AI Copilot & Auth
- **Manual Overrides & Persistent Audit Trail (`ControlPanel.tsx`, `AuditLogModal.tsx`)** — Apply manual platform overrides (`POST /override`), clear single overrides (`DELETE /override/{train_id}/{station_id}`), reset all overrides (`POST /reset`), and review the persistent SQLite audit trail (`GET /log`).
- **Actionable AI Copilot (`AIAssistant.tsx`)** — Algorithm-aware slide-out drawer with:
  - **Smart Recommendations:** Conflict-driven platform suggestions validated against station capacities (`1..N`), featuring **1-click `Apply Override`** buttons and **`Pre-fill in override panel`** shortcuts.
  - **Operations Chat:** Free-text Q&A grounded in the active schedule and conflict log.
- **Live Data Source Status (`TopNav.tsx`)** — Displays `RailRadar Live` vs. `Static Fallback` status (`GET /data-source`) with a manual refresh trigger (`POST /trains/refresh`).
- **Session-Protected Authentication (`AuthPage.tsx`, `proxy.ts`)** — Supports Google OAuth 2.0 and Resend 6-digit Email OTP backed by signed HTTP-only cookies.

---

## 4. Feature Matrix

| Feature | Status | Primary Files |
|---|---|---|
| Greedy platform-assignment optimizer | Done | `backend/optimizer.py` |
| PuLP CBC ILP optimal scheduler | Done | `backend/ilp_optimizer.py` |
| Conflict detection & resolution log | Done | `backend/optimizer.py`, `backend/ilp_optimizer.py` |
| Live RailRadar feed + static fallback (`trains.json`) | Done | `backend/railradar_client.py`, `backend/data/trains.json` |
| Zero-config SQLite persistence & audit log | Done | `backend/database.py`, `backend/db_models.py` |
| Manual overrides (apply, clear single, reset all) | Done | `backend/main.py`, `frontend/app/components/ControlPanel.tsx` |
| Persistent Audit Log drawer UI | Done | `frontend/app/components/AuditLogModal.tsx` |
| Live Data Source status & manual refresh | Done | `frontend/app/components/TopNav.tsx`, `frontend/app/home/page.tsx` |
| Actionable AI Copilot (Q&A + 1-click override recommendations) | Done | `backend/ai_assistant.py`, `frontend/app/components/AIAssistant.tsx` |
| WebSocket Live Track Radar & telemetry | Done | `backend/train_positions.py`, `backend/websocket_manager.py`, `LiveRadar.tsx` |
| Analytics benchmark & Platform Occupancy Gantt | Done | `backend/simulation_analytics.py`, `AnalyticsView.tsx` |
| What-If Disruption Simulator | Done | `backend/simulation_analytics.py`, `SimulationView.tsx` |
| Custom Auth (Google OAuth + Resend Email OTP) | Done | `frontend/lib/auth.ts`, `frontend/app/api/auth/*`, `AuthPage.tsx` |

---

## 5. Repository Structure

```text
Trainvision-AI/
├── backend/
│   ├── main.py                     # FastAPI REST & WebSocket server
│   ├── models.py                   # Pydantic schemas (schedule, analytics, simulation)
│   ├── optimizer.py                # Greedy platform assignment + headway & blocked platform support
│   ├── ilp_optimizer.py            # PuLP CBC Integer Linear Programming optimizer
│   ├── simulation_analytics.py     # Greedy vs ILP benchmark, station utilization, What-If simulator
│   ├── ai_assistant.py             # AI Operations Q&A & capacity-validated recommendations
│   ├── railradar_client.py         # RailRadar live station board client & caching
│   ├── train_positions.py          # Corridor prioritization, GPS/bearing telemetry & extrapolation
│   ├── websocket_manager.py        # WebSocket connection & broadcast manager
│   ├── database.py                 # SQLAlchemy engine & SQLite session setup
│   ├── db_models.py                # OverrideRecord & AuditLogEntry ORM models
│   ├── data/trains.json            # Station config (HWH/SRC/KGP) & offline demo dataset
│   ├── tests/test_features.py      # Backend unit tests
│   └── requirements.txt
└── frontend/                       # Next.js 16 + React 19 + Tailwind CSS v4
    ├── next.config.ts              # Rewrites /api/backend/* -> http://127.0.0.1:8000/*
    ├── proxy.ts                    # Cookie-based route guard
    ├── .env.example                # Frontend environment variable template
    ├── lib/auth.ts                 # HMAC session & OTP challenge signing/verification
    └── app/
        ├── page.tsx                # Public landing & session redirect
        ├── AuthPage.tsx            # Google OAuth + Resend 6-digit Email OTP UI
        ├── api/auth/*              # /config, /google, /google/callback, /google/token, /otp/*, /session, /logout
        ├── types.ts                # Shared TypeScript interfaces
        ├── utils/api.ts            # Fetch + WebSocket helpers
        ├── home/
        │   ├── layout.tsx          # Server-side HMAC session guard
        │   └── page.tsx            # Main Operations Control Center
        └── components/
            ├── TopNav.tsx          # Algorithm & view switcher, Data Source, Audit Log, AI toggle
            ├── ScheduleView.tsx    # KPI cards & timetable
            ├── LiveRadar.tsx       # WebSocket corridor radar
            ├── AnalyticsView.tsx   # Greedy vs ILP benchmark, Gantt timeline, platform utilization
            ├── SimulationView.tsx  # Non-destructive What-If disruption sandbox
            ├── ControlPanel.tsx    # Conflicts, manual override, active override clear, audit trigger
            ├── AuditLogModal.tsx   # Persistent audit log drawer
            └── AIAssistant.tsx     # AI recommendations (1-click override) & operations chat
```

---

## 6. Setup & Running Locally

No Docker or external database server is required — the backend automatically initializes a local SQLite database at `backend/trainvision.db`.

### 1. Start the Backend (FastAPI)
```bash
cd backend
pip install -r requirements.txt
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

**Optional `backend/.env` configuration:**
| Variable | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | SQLAlchemy connection string | `sqlite:///./trainvision.db` |
| `RAILRADAR_API_KEY` | Live station board & GPS telemetry (falls back to `trains.json` if unset) | — |
| `RAILRADAR_CACHE_TTL` | Live board cache lifetime in seconds | `1800` |
| `RAILRADAR_POSITION_CACHE_TTL` | Live train position cache lifetime in seconds | `300` |
| `RAILRADAR_MAX_TRACKED_TRAINS` | Max prioritized trains polled per position cycle | `10` |
| AI API Key & Model | Enables AI Operations Chat and Smart Recommendations | — |

### 2. Start the Frontend (Next.js)
```bash
cd frontend
npm install
# Configure frontend/.env from frontend/.env.example
npm run dev
```
> **Windows PowerShell:** If `npm.ps1` is blocked by execution policy, run `npm.cmd run dev`.

**Key `frontend/.env` variables** (see `frontend/.env.example`):
| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | Backend REST base URL (default `http://127.0.0.1:8000`) |
| `NEXT_PUBLIC_WS_URL` | Backend WebSocket base URL (default `ws://127.0.0.1:8000`) |
| `AUTH_SECRET` | Secret for signing HTTP-only session & OTP challenge cookies |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 credentials |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Resend Email OTP delivery (`onboarding@resend.dev` sends only to your Resend account email until a custom domain is verified) |

Open `http://127.0.0.1:3000` (or `http://localhost:3000`) in your browser.

---

## 7. Verification & Testing

Run the backend test suite from the repository root:
```bash
python -m unittest backend/tests/test_features.py -v
```

Run frontend type-checking and linting:
```bash
cd frontend
npx tsc --noEmit
npm run lint
```

---

## 8. API Reference

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Service health check |
| `GET` | `/data-source` | Live vs. static fallback status, cache timestamp, last error |
| `POST` | `/trains/refresh` | Force a fresh RailRadar board pull |
| `GET` | `/stations` | Configured stations and platform counts |
| `GET` | `/trains` | Current train visits (cached live or static fallback) |
| `GET` | `/schedule?algorithm=greedy\|ilp` | Optimized platform schedule + resolved conflicts |
| `GET` | `/analytics?algorithm=greedy\|ilp` | Greedy vs. ILP benchmark, station & platform utilization |
| `POST` | `/simulate` | Non-destructive What-If disruption simulation |
| `GET` | `/overrides` | List active manual controller overrides |
| `POST` | `/override?algorithm=greedy\|ilp` | Apply a manual platform override `{train_id, station_id, platform}` |
| `DELETE` | `/override/{train_id}/{station_id}` | Clear a single manual override |
| `POST` | `/reset?algorithm=greedy\|ilp` | Clear all manual overrides |
| `GET` | `/log` | Persistent SQLite audit trail (last 200 actions) |
| `GET` | `/ai/status` | AI service configuration & availability status |
| `POST` | `/ai/analyze-schedule?algorithm=greedy\|ilp` | AI Operations Q&A over the active schedule |
| `GET` | `/recommendations?algorithm=greedy\|ilp` | Structured AI platform recommendations (with `recommended_platform`) |
| `GET` | `/train-positions` | Snapshot of tracked train telemetry |
| `WS` | `/ws` | Real-time 10-second train position push stream |
