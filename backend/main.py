import json
import os
import time
from datetime import datetime
from typing import Dict, Tuple, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy.orm import Session
import asyncio
from fastapi import WebSocket, WebSocketDisconnect

from models import (
    AnalyticsResponse,
    OverrideInfo,
    OverrideRequest,
    ScheduleResponse,
    SimulationRequest,
    SimulationResponse,
    Station,
    Visit,
)
from optimizer import greedy_optimizer
from railradar_client import fetch_live_visits, RailRadarError
from ilp_optimizer import ilp_optimizer
from ai_assistant import answer_query, generate_recommendations, is_configured, get_model, AIAssistantError
from database import get_db, init_db
from db_models import OverrideRecord, AuditLogEntry
from simulation_analytics import build_analytics_report, run_simulation
from websocket_manager import manager
from train_positions import get_positions, prioritize_trains_for_tracking


load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(BASE_DIR, "data", "trains.json")
FRONTEND_DIR = os.path.join(os.path.dirname(BASE_DIR), "frontend")

# How long a RailRadar fetch stays valid before we hit the API again.
# RailRadar's free tier is 1,000 requests/month across the whole account —
# keep this generous. 1800s (30 min) x 3 stations = 6 calls/hour max.
CACHE_TTL_SECONDS = int(os.getenv("RAILRADAR_CACHE_TTL", "1800"))

app = FastAPI(title="TrainVision AI - Demo Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_cors_and_pna_headers(request, call_next):
    response = await call_next(request)
    if request.headers.get("access-control-request-private-network"):
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


with open(DATA_PATH) as f:
    raw = json.load(f)

STATIONS = [Station(**s) for s in raw["stations"]]
STATIC_VISITS = [Visit(**v) for v in raw["visits"]]

async def position_broadcast_loop():
    while True:
        await asyncio.sleep(10)  # push to clients every 10s
        if manager.active:
            visits = get_current_visits()
            train_ids = prioritize_trains_for_tracking(visits)
            positions = get_positions(train_ids)
            await manager.broadcast({"type": "positions", "data": positions})

@app.on_event("startup")
def on_startup():
    init_db()

@app.on_event("startup")
async def start_broadcast_loop():
    asyncio.create_task(position_broadcast_loop())


def load_overrides_dict(db: Session) -> Dict[Tuple[str, str], int]:
    rows = db.query(OverrideRecord).all()
    return {(r.train_id, r.station_id): r.platform for r in rows}

# Live-data cache. `source` is surfaced in API responses so the UI/demo can
# show whether we're looking at real RailRadar data or the offline fallback.
_cache = {"visits": None, "fetched_at": 0.0, "source": "not-fetched-yet", "error": None}


def get_current_visits(force_refresh: bool = False) -> List[Visit]:
    now = time.time()
    is_stale = _cache["visits"] is None or (now - _cache["fetched_at"] > CACHE_TTL_SECONDS)

    if force_refresh or is_stale:
        try:
            live_visits = fetch_live_visits([s.id for s in STATIONS])
            if not live_visits:
                raise RailRadarError("RailRadar returned no trains for any station")
            _cache.update(visits=live_visits, fetched_at=now, source="railradar", error=None)
        except Exception as e:
            _cache["error"] = str(e)
            if _cache["visits"] is None:
                # No cached data at all yet (e.g. first request, no API key) —
                # fall back to the static demo dataset so the app never breaks.
                _cache.update(visits=STATIC_VISITS, fetched_at=now, source="static-fallback")
            # else: keep serving the last good cached data instead of static,
            # since it's more accurate than the hardcoded demo set.

    return _cache["visits"]


@app.get("/health")
def health():
    return {"status": "ok", "time": datetime.now().isoformat()}


@app.get("/data-source")
def data_source():
    """Lets the frontend (and you, during the demo) show whether data is live or fallback."""
    return {
        "source": _cache["source"],
        "fetched_at": datetime.fromtimestamp(_cache["fetched_at"]).isoformat() if _cache["fetched_at"] else None,
        "cache_ttl_seconds": CACHE_TTL_SECONDS,
        "last_error": _cache["error"],
    }


@app.get("/stations", response_model=list[Station])
def get_stations():
    return STATIONS


@app.get("/trains", response_model=list[Visit])
def get_trains():
    return get_current_visits()


def _compute_schedule(
    algorithm: str,
    visits: List[Visit],
    overrides: Dict[Tuple[str, str], int],
) -> ScheduleResponse:
    if algorithm == "ilp":
        schedule, conflicts = ilp_optimizer(visits, STATIONS, overrides)
    else:
        schedule, conflicts = greedy_optimizer(visits, STATIONS, overrides)
    return ScheduleResponse(
        schedule=schedule, conflicts=conflicts, generated_at=datetime.now().isoformat()
    )


@app.get("/schedule", response_model=ScheduleResponse)
def get_schedule(algorithm: str = "greedy", db: Session = Depends(get_db)):
    try:
        visits = get_current_visits()
        overrides = load_overrides_dict(db)
        return _compute_schedule(algorithm, visits, overrides)
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Failed to generate schedule: {type(e).__name__}: {str(e)}")

@app.get("/log")
def get_audit_log(db: Session = Depends(get_db)):
    """Returns the audit trail of override actions."""
    logs = db.query(AuditLogEntry).order_by(AuditLogEntry.timestamp.desc()).limit(200).all()
    return logs


@app.get("/overrides", response_model=list[OverrideInfo])
def list_overrides(db: Session = Depends(get_db)):
    """Lists all currently active manual controller overrides."""
    rows = db.query(OverrideRecord).order_by(OverrideRecord.station_id, OverrideRecord.train_id).all()
    return [
        OverrideInfo(train_id=r.train_id, station_id=r.station_id, platform=r.platform)
        for r in rows
    ]


@app.delete("/override/{train_id}/{station_id}", response_model=ScheduleResponse)
def delete_override(
    train_id: str,
    station_id: str,
    algorithm: str = "greedy",
    db: Session = Depends(get_db),
):
    """Removes a single manual override and re-optimizes the schedule."""
    record = db.query(OverrideRecord).filter_by(
        train_id=train_id, station_id=station_id
    ).first()
    if not record:
        raise HTTPException(status_code=404, detail="Override not found")

    db.delete(record)
    db.add(
        AuditLogEntry(
            action="UNOVERRIDE",
            train_id=train_id,
            station_id=station_id,
            platform=record.platform,
            details=f"Cleared manual override for train {train_id} at {station_id} (was PF {record.platform})",
        )
    )
    db.commit()

    overrides = load_overrides_dict(db)
    visits = get_current_visits()
    return _compute_schedule(algorithm, visits, overrides)


@app.get("/analytics", response_model=AnalyticsResponse)
def get_analytics(
    algorithm: str = "greedy",
    max_per_station: int = 6,
    db: Session = Depends(get_db),
):
    """Computes platform utilization, station breakdowns, and Greedy vs ILP benchmarks."""
    active_algo = "ilp" if algorithm == "ilp" else "greedy"
    visits = get_current_visits()
    overrides = load_overrides_dict(db)
    limit = max_per_station if max_per_station > 0 else None
    try:
        return build_analytics_report(
            active_algo, visits, STATIONS, overrides, max_per_station=limit
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Analytics generation failed: {type(e).__name__}: {e}")


@app.post("/simulate", response_model=SimulationResponse)
def simulate_disruption(payload: SimulationRequest, db: Session = Depends(get_db)):
    """Runs a non-destructive What-If disruption simulation without altering saved overrides."""
    visits = get_current_visits()
    overrides = load_overrides_dict(db)
    try:
        return run_simulation(payload, visits, STATIONS, overrides)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Simulation failed: {type(e).__name__}: {e}")


@app.post("/trains/refresh")
def refresh_trains():
    """Manually force a fresh RailRadar pull, bypassing the cache TTL. Use sparingly — counts
    against the monthly quota (3 calls per refresh, one per station)."""
    visits = get_current_visits(force_refresh=True)
    return {"source": _cache["source"], "count": len(visits), "last_error": _cache["error"]}


@app.post("/override", response_model=ScheduleResponse)
def apply_override(payload: OverrideRequest, algorithm: str = "greedy", db: Session = Depends(get_db)):
    try:
        station = next((s for s in STATIONS if s.id == payload.station_id), None)
        if station is None:
            raise HTTPException(status_code=404, detail="Unknown station")
        if not (1 <= payload.platform <= station.platforms):
            raise HTTPException(status_code=400, detail=f"{station.id} only has platforms 1-{station.platforms}")

        visits = get_current_visits()
        if not any(v.train_id == payload.train_id and v.station_id == payload.station_id for v in visits):
            raise HTTPException(status_code=404, detail="No such train visit at that station")

        # Upsert the override record
        record = db.query(OverrideRecord).filter_by(
            train_id=payload.train_id, 
            station_id=payload.station_id
        ).first()
        
        if record:
            record.platform = payload.platform
        else:
            record = OverrideRecord(
                train_id=payload.train_id, 
                station_id=payload.station_id, 
                platform=payload.platform
            )
            db.add(record)

        # Add audit log entry
        audit_entry = AuditLogEntry(
            action="OVERRIDE",
            train_id=payload.train_id,
            station_id=payload.station_id,
            platform=payload.platform,
            details=f"Set train {payload.train_id} at {payload.station_id} to platform {payload.platform}",
        )
        db.add(audit_entry)
        db.commit()

        overrides = load_overrides_dict(db)
        return _compute_schedule(algorithm, visits, overrides)
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Override failed: {type(e).__name__}: {str(e)}")


@app.post("/reset", response_model=ScheduleResponse)
def reset_overrides(algorithm: str = "greedy", db: Session = Depends(get_db)):
    # Delete all overrides
    db.query(OverrideRecord).delete()
    
    # Add audit log entry
    audit_entry = AuditLogEntry(
        action="RESET",
        details="Cleared all manual platform overrides",
    )
    db.add(audit_entry)
    db.commit()

    overrides = load_overrides_dict(db)
    visits = get_current_visits()
    return _compute_schedule(algorithm, visits, overrides)


@app.get("/ai/status")
def ai_status():
    return {"configured": is_configured(), "model": "TrainVision AI"}


class AIQueryRequest(BaseModel):
    query: str


@app.post("/ai/analyze-schedule")
def ai_analyze_schedule(
    payload: Optional[AIQueryRequest] = None,
    query: Optional[str] = None,
    algorithm: str = "greedy",
    db: Session = Depends(get_db),
):
    q = (payload.query if payload else None) or query
    if not q:
        raise HTTPException(status_code=400, detail="Query is required")
    visits = get_current_visits()
    overrides = load_overrides_dict(db)
    resp = _compute_schedule(algorithm, visits, overrides)
    try:
        answer = answer_query(q, resp.schedule, resp.conflicts, STATIONS)
    except AIAssistantError as e:
        raise HTTPException(status_code=503, detail=str(e))
    return {"query": q, "answer": answer}


@app.get("/recommendations")
def get_recommendations(algorithm: str = "greedy", db: Session = Depends(get_db)):
    visits = get_current_visits()
    overrides = load_overrides_dict(db)
    resp = _compute_schedule(algorithm, visits, overrides)
    try:
        recs = generate_recommendations(resp.schedule, resp.conflicts, STATIONS)
    except AIAssistantError as e:
        raise HTTPException(status_code=503, detail=str(e))
    return {"recommendations": recs}


@app.get("/train-positions")
def train_positions():
    visits = get_current_visits()
    train_ids = prioritize_trains_for_tracking(visits)
    return get_positions(train_ids)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()  # keeps connection alive; client doesn't need to send anything meaningful
    except WebSocketDisconnect:
        manager.disconnect(websocket)
