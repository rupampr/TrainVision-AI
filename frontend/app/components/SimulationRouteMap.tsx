"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DelayInjection,
  ExtraVisitInput,
  ScheduleEntry,
  SimulationImpactItem,
  SimulationResponse,
  Station,
} from "../types";

interface Props {
  stations: Station[];
  baselineSchedule: ScheduleEntry[];
  simResult: SimulationResponse | null;
  blockedPlatforms: Record<string, number[]>;
  delayInjections: DelayInjection[];
  extraVisits: ExtraVisitInput[];
  selectedStationId: string | null;
  onSelectStation: (stationId: string | null) => void;
  selectedTrainKey: string | null;
  onSelectTrain: (key: string | null) => void;
  onTogglePlatform?: (stationId: string, platform: number, totalPlatforms: number) => void;
}

interface CorridorNode {
  id: "KGP" | "SRC" | "HWH";
  label: string;
  shortName: string;
  coords: string;
  kmLabel: string;
  x: number;
  y: number;
  t: number; // parametric position [0..1] along the 3-station route
  defaultPlatforms: number;
}

const CORRIDOR_NODES: CorridorNode[] = [
  {
    id: "KGP",
    label: "Kharagpur Junction",
    shortName: "Kharagpur Jn",
    coords: "22.34°N, 87.32°E",
    kmLabel: "KM 116",
    x: 135,
    y: 305,
    t: 0,
    defaultPlatforms: 6,
  },
  {
    id: "SRC",
    label: "Santragachi Junction",
    shortName: "Santragachi Jn",
    coords: "22.58°N, 88.28°E",
    kmLabel: "KM 8",
    x: 705,
    y: 134,
    t: 0.68,
    defaultPlatforms: 4,
  },
  {
    id: "HWH",
    label: "Howrah Junction",
    shortName: "Howrah Jn",
    coords: "22.58°N, 88.34°E",
    kmLabel: "KM 0",
    x: 874,
    y: 118,
    t: 1,
    defaultPlatforms: 8,
  },
];

const WAYPOINTS = [
  { code: "PKU", name: "Panskura", km: "KM 71", t: 0.24, labelDy: 22 },
  { code: "MCA", name: "Mecheda", km: "KM 58", t: 0.41, labelDy: -18 },
  { code: "ULB", name: "Uluberia", km: "KM 32", t: 0.56, labelDy: 22 },
];

type Point = { x: number; y: number };

function cubicBezier(p0: Point, p1: Point, p2: Point, p3: Point, u: number): Point {
  const mu = 1 - u;
  const mu2 = mu * mu;
  const u2 = u * u;
  return {
    x: mu2 * mu * p0.x + 3 * mu2 * u * p1.x + 3 * mu * u2 * p2.x + u2 * u * p3.x,
    y: mu2 * mu * p0.y + 3 * mu2 * u * p1.y + 3 * mu * u2 * p2.y + u2 * u * p3.y,
  };
}

// Piecewise cubic spline passing cleanly through KGP (t=0), MCA (t=0.41), SRC (t=0.68), HWH (t=1)
const SEG_A = {
  p0: { x: 135, y: 305 },
  p1: { x: 240, y: 274 },
  p2: { x: 350, y: 238 },
  p3: { x: 448, y: 206 },
};
const SEG_B = {
  p0: { x: 448, y: 206 },
  p1: { x: 540, y: 176 },
  p2: { x: 625, y: 152 },
  p3: { x: 705, y: 134 },
};
const SEG_C = {
  p0: { x: 705, y: 134 },
  p1: { x: 765, y: 120 },
  p2: { x: 825, y: 115 },
  p3: { x: 874, y: 118 },
};

const ROUTE_SVG_PATH =
  `M ${SEG_A.p0.x} ${SEG_A.p0.y} ` +
  `C ${SEG_A.p1.x} ${SEG_A.p1.y}, ${SEG_A.p2.x} ${SEG_A.p2.y}, ${SEG_A.p3.x} ${SEG_A.p3.y} ` +
  `C ${SEG_B.p1.x} ${SEG_B.p1.y}, ${SEG_B.p2.x} ${SEG_B.p2.y}, ${SEG_B.p3.x} ${SEG_B.p3.y} ` +
  `C ${SEG_C.p1.x} ${SEG_C.p1.y}, ${SEG_C.p2.x} ${SEG_C.p2.y}, ${SEG_C.p3.x} ${SEG_C.p3.y}`;

function sampleCorridorPoint(t: number): Point {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= 0.41) {
    return cubicBezier(SEG_A.p0, SEG_A.p1, SEG_A.p2, SEG_A.p3, clamped / 0.41);
  }
  if (clamped <= 0.68) {
    return cubicBezier(SEG_B.p0, SEG_B.p1, SEG_B.p2, SEG_B.p3, (clamped - 0.41) / (0.68 - 0.41));
  }
  return cubicBezier(SEG_C.p0, SEG_C.p1, SEG_C.p2, SEG_C.p3, (clamped - 0.68) / (1 - 0.68));
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

interface RouteTrainToken {
  key: string;
  trainId: string;
  name: string;
  stationId: string;
  platform: number;
  arrival: string;
  departure: string;
  delayMinutes: number;
  status: "on-time" | "shifted" | "delayed" | "special";
  impact?: SimulationImpactItem;
  baseT: number;
  direction: 1 | -1;
  laneOffset: number;
  speedFactor: number;
}

export default function SimulationRouteMap({
  stations,
  baselineSchedule,
  simResult,
  blockedPlatforms,
  delayInjections,
  extraVisits,
  selectedStationId,
  onSelectStation,
  selectedTrainKey,
  onSelectTrain,
  onTogglePlatform,
}: Props) {
  const [mapLayer, setMapLayer] = useState<"simulated" | "baseline">("simulated");
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [animPhase, setAnimPhase] = useState<number>(0);
  const [hoveredTrainKey, setHoveredTrainKey] = useState<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);

  // Smooth corridor animation loop
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastTimeRef.current = null;
      return;
    }

    const step = (ts: number) => {
      if (lastTimeRef.current !== null) {
        const dt = Math.min(0.05, (ts - lastTimeRef.current) / 1000);
        setAnimPhase((prev) => (prev + dt * 0.055) % 1);
      }
      lastTimeRef.current = ts;
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      lastTimeRef.current = null;
    };
  }, [isPlaying]);

  const effectiveLayer = simResult ? mapLayer : "baseline";
  const activeSchedule = useMemo(() => {
    if (effectiveLayer === "simulated" && simResult) {
      return simResult.schedule;
    }
    return baselineSchedule;
  }, [effectiveLayer, simResult, baselineSchedule]);

  const impactByKey = useMemo(() => {
    const map = new Map<string, SimulationImpactItem>();
    if (!simResult) return map;
    for (const item of simResult.impacted_trains) {
      map.set(`${item.train_id}|${item.station_id}`, item);
    }
    return map;
  }, [simResult]);

  // Build route train tokens positioned along the 3-station corridor
  const trainTokens = useMemo<RouteTrainToken[]>(() => {
    const nodeTMap: Record<string, number> = { KGP: 0, SRC: 0.68, HWH: 1 };
    const tokens: RouteTrainToken[] = activeSchedule.map((entry, idx) => {
      const key = `${entry.train_id}|${entry.station_id}`;
      const impact = impactByKey.get(key);
      const isDelayedInjected =
        !simResult &&
        delayInjections.some(
          (d) => d.train_id === entry.train_id && d.station_id === entry.station_id
        );

      let status: RouteTrainToken["status"] = "on-time";
      if (impact?.is_extra_train) {
        status = "special";
      } else if (
        entry.delay_minutes > 0 ||
        (impact && impact.delay_delta > 0) ||
        isDelayedInjected
      ) {
        status = "delayed";
      } else if (
        impact &&
        impact.baseline_platform !== null &&
        impact.baseline_platform !== impact.simulated_platform
      ) {
        status = "shifted";
      }

      const h = hashString(key);
      const targetT = nodeTMap[entry.station_id] ?? 0.68;
      // Give each train a unique deterministic offset along its leg toward/from its station
      const spread = ((h % 100) / 100) * 0.24 - 0.12;
      const baseT = Math.max(0.03, Math.min(0.97, targetT + spread));
      const direction: 1 | -1 = entry.station_id === "KGP" ? 1 : entry.station_id === "HWH" ? -1 : idx % 2 === 0 ? 1 : -1;

      return {
        key,
        trainId: entry.train_id,
        name: entry.name,
        stationId: entry.station_id,
        platform: entry.assigned_platform,
        arrival: entry.actual_arrival,
        departure: entry.actual_departure,
        delayMinutes: entry.delay_minutes,
        status,
        impact,
        baseT,
        direction,
        laneOffset: direction === 1 ? -6 : 6,
        speedFactor: status === "delayed" ? 0.55 : status === "special" ? 1.25 : 0.9,
      };
    });

    // When pre-simulation, also preview staged extra special trains right on the map
    if (!simResult) {
      extraVisits.forEach((ex, i) => {
        const key = `${ex.train_id}|${ex.station_id}`;
        if (tokens.some((t) => t.key === key)) return;
        const targetT = nodeTMap[ex.station_id] ?? 0.68;
        tokens.push({
          key: `${key}-staged-${i}`,
          trainId: ex.train_id,
          name: ex.name,
          stationId: ex.station_id,
          platform: ex.platform_pref,
          arrival: ex.scheduled_arrival,
          departure: ex.scheduled_departure,
          delayMinutes: 0,
          status: "special",
          baseT: Math.max(0.05, Math.min(0.95, targetT + (ex.station_id === "KGP" ? 0.08 : -0.08))),
          direction: ex.station_id === "KGP" ? 1 : -1,
          laneOffset: -8,
          speedFactor: 1.2,
        });
      });
    }

    return tokens;
  }, [activeSchedule, impactByKey, simResult, delayInjections, extraVisits]);

  // Station summary metadata combining backend stations + scenario state
  const stationSummaries = useMemo(() => {
    return CORRIDOR_NODES.map((node) => {
      const apiStation = stations.find((s) => s.id === node.id);
      const totalPlatforms = apiStation?.platforms ?? node.defaultPlatforms;
      const blocked = blockedPlatforms[node.id] || [];
      const stTrains = activeSchedule.filter((e) => e.station_id === node.id);
      const stDelays = delayInjections.filter((d) => d.station_id === node.id);
      const stExtras = extraVisits.filter((ex) => ex.station_id === node.id);
      const stImpacted = simResult
        ? simResult.impacted_trains.filter((im) => im.station_id === node.id)
        : [];
      const stConflicts = simResult
        ? simResult.conflicts.filter((c) => c.station_id === node.id)
        : [];

      const delayedCount = stTrains.filter((t) => t.delay_minutes > 0).length;
      const totalDelay = stTrains.reduce((acc, t) => acc + t.delay_minutes, 0);

      const hasDisruption =
        blocked.length > 0 ||
        stDelays.length > 0 ||
        stExtras.length > 0 ||
        stImpacted.length > 0 ||
        stConflicts.length > 0;

      return {
        ...node,
        name: apiStation?.name || node.label,
        totalPlatforms,
        blocked,
        trains: stTrains,
        injectedDelays: stDelays,
        extras: stExtras,
        impacted: stImpacted,
        conflicts: stConflicts,
        delayedCount,
        totalDelay,
        hasDisruption,
      };
    });
  }, [stations, blockedPlatforms, activeSchedule, delayInjections, extraVisits, simResult]);

  const activeStationDetail = useMemo(
    () => stationSummaries.find((s) => s.id === selectedStationId) || null,
    [stationSummaries, selectedStationId]
  );

  const inspectedTrain = useMemo(() => {
    const targetKey = hoveredTrainKey || selectedTrainKey;
    if (!targetKey) return null;
    return trainTokens.find((t) => t.key === targetKey) || null;
  }, [hoveredTrainKey, selectedTrainKey, trainTokens]);

  // Determine segment health color
  const kgpSrcDisrupted =
    (blockedPlatforms["KGP"]?.length || 0) > 0 ||
    (blockedPlatforms["SRC"]?.length || 0) > 0 ||
    delayInjections.some((d) => d.station_id === "KGP" || d.station_id === "SRC");
  const srcHwhDisrupted =
    (blockedPlatforms["SRC"]?.length || 0) > 0 ||
    (blockedPlatforms["HWH"]?.length || 0) > 0 ||
    delayInjections.some((d) => d.station_id === "SRC" || d.station_id === "HWH");

  const totalBlocked = Object.values(blockedPlatforms).reduce((a, b) => a + b.length, 0);
  const corridorStatus =
    (simResult?.simulated_metrics.conflict_count || 0) > 0 || totalBlocked >= 2
      ? "DISRUPTED"
      : totalBlocked > 0 || delayInjections.length > 0 || extraVisits.length > 0 || simResult
      ? "STRESSED"
      : "NOMINAL";

  return (
    <div className="rounded-2xl border border-border bg-gradient-to-b from-panel/90 via-panel/80 to-deep/95 shadow-xl shadow-black/30 overflow-hidden">
      {/* Map Top HUD */}
      <div className="px-5 py-3.5 border-b border-border/80 bg-panel-alt/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-cyan/10 border border-cyan/30 flex items-center justify-center text-cyan">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
              <line x1="9" y1="3" x2="9" y2="18" />
              <line x1="15" y1="6" x2="15" y2="21" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs sm:text-sm font-semibold text-primary tracking-wide">
                South Eastern Railway Route Map &middot; KGP &harr; SRC &harr; HWH
              </h3>
              <span
                className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border ${
                  corridorStatus === "DISRUPTED"
                    ? "bg-red/15 border-red/40 text-red"
                    : corridorStatus === "STRESSED"
                    ? "bg-amber/15 border-amber/40 text-amber"
                    : "bg-emerald/15 border-emerald/40 text-emerald-400"
                }`}
              >
                {corridorStatus}
              </span>
            </div>
            <p className="text-[11px] font-mono text-dim">
              116 km 3-Station Corridor &middot; Click any station or train to inspect platform bays &amp; disruption flow
            </p>
          </div>
        </div>

        {/* Map Controls */}
        <div className="flex items-center gap-2">
          {simResult && (
            <div className="flex items-center p-0.5 rounded-lg bg-deep border border-border text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setMapLayer("simulated")}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  effectiveLayer === "simulated"
                    ? "bg-cyan text-deep font-semibold"
                    : "text-secondary hover:text-primary"
                }`}
              >
                Simulated
              </button>
              <button
                type="button"
                onClick={() => setMapLayer("baseline")}
                className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                  effectiveLayer === "baseline"
                    ? "bg-slate-700 text-primary font-semibold"
                    : "text-secondary hover:text-primary"
                }`}
              >
                Baseline
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-deep border border-border hover:border-cyan/40 text-[11px] font-mono text-secondary hover:text-cyan transition-colors cursor-pointer"
          >
            {isPlaying ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Pause Flow
              </>
            ) : (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-amber" />
                Play Flow
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Vector Cartographic Map */}
      <div className="relative w-full bg-[#090e18] select-none overflow-hidden">
        {/* Subtle Ambient Glows */}
        <div className="absolute -left-20 -bottom-20 w-72 h-72 bg-cyan/5 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute right-0 top-0 w-80 h-80 bg-emerald-500/5 rounded-full blur-3xl pointer-events-none" />

        <svg
          viewBox="0 0 1000 400"
          className="w-full h-auto min-h-[280px] max-h-[430px] block"
          role="img"
          aria-label="Interactive route map connecting Kharagpur Junction, Santragachi Junction, and Howrah Junction"
        >
          <defs>
            {/* Graticule grid pattern */}
            <pattern id="sim-geo-grid" width="50" height="50" patternUnits="userSpaceOnUse">
              <path
                d="M 50 0 L 0 0 0 50"
                fill="none"
                stroke="#1e293b"
                strokeWidth="0.6"
                strokeOpacity="0.55"
              />
            </pattern>

            {/* Glow filter for route & stations */}
            <filter id="sim-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>

            <linearGradient id="route-grad-main" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={kgpSrcDisrupted ? "#f59e0b" : "#06b6d4"} />
              <stop offset="65%" stopColor={srcHwhDisrupted ? "#f43f5e" : "#22d3ee"} />
              <stop offset="100%" stopColor={srcHwhDisrupted ? "#f59e0b" : "#10b981"} />
            </linearGradient>

            <linearGradient id="river-grad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#0e7490" stopOpacity="0.12" />
              <stop offset="50%" stopColor="#0891b2" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0e7490" stopOpacity="0.08" />
            </linearGradient>
          </defs>

          {/* Base Grid */}
          <rect width="1000" height="400" fill="url(#sim-geo-grid)" />

          {/* Subtle Terrain / District Contour Polygons */}
          <path
            d="M 0 240 Q 110 215, 220 265 T 430 315 L 430 400 L 0 400 Z"
            fill="#0f172a"
            fillOpacity="0.45"
          />
          <path
            d="M 650 0 Q 740 80, 845 75 T 1000 120 L 1000 0 Z"
            fill="#0f172a"
            fillOpacity="0.4"
          />

          {/* Geographic Labels: Lat/Lng ticks */}
          <g fill="#475569" fontSize="9" fontFamily="monospace">
            <text x="14" y="54">22.60°N</text>
            <text x="14" y="154">22.50°N</text>
            <text x="14" y="254">22.40°N</text>
            <text x="14" y="354">22.30°N</text>
            <text x="125" y="388">87.30°E</text>
            <text x="350" y="388">87.75°E</text>
            <text x="580" y="388">88.05°E</text>
            <text x="775" y="388">88.30°E</text>
          </g>

          {/* Regional Context Labels */}
          <g fill="#334155" fontSize="10" fontFamily="sans-serif" letterSpacing="2" fontWeight="600">
            <text x="56" y="128">PASCHIM MEDINIPUR</text>
            <text x="358" y="88">PURBA MEDINIPUR</text>
            <text x="664" y="280">HOWRAH URBAN SECTOR</text>
            <text x="902" y="245" transform="rotate(-8 902 245)">KOLKATA</text>
          </g>

          {/* Kangsabati River (near KGP) */}
          <path
            d="M 190 0 C 210 110, 175 210, 215 310 C 235 355, 245 385, 265 400"
            fill="none"
            stroke="#0e7490"
            strokeOpacity="0.28"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <text x="200" y="350" fill="#0e7490" fillOpacity="0.6" fontSize="8.5" fontFamily="monospace">
            Kangsabati R.
          </text>

          {/* Rupnarayan River (Mecheda Rail Bridge) */}
          <path
            d="M 410 0 C 445 95, 425 170, 455 245 C 482 315, 495 360, 520 400"
            fill="none"
            stroke="url(#river-grad)"
            strokeWidth="22"
            strokeLinecap="round"
          />
          <path
            d="M 410 0 C 445 95, 425 170, 455 245 C 482 315, 495 360, 520 400"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.2"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
          <text x="466" y="294" fill="#0891b2" fillOpacity="0.7" fontSize="9" fontFamily="monospace">
            Rupnarayan River
          </text>

          {/* Damodar Channel */}
          <path
            d="M 548 0 C 570 90, 565 180, 595 270 C 612 325, 625 365, 640 400"
            fill="none"
            stroke="#0e7490"
            strokeOpacity="0.22"
            strokeWidth="10"
          />

          {/* Hooghly River (East of Howrah Jn) */}
          <path
            d="M 932 0 C 905 70, 916 140, 898 215 C 882 280, 875 340, 862 400"
            fill="none"
            stroke="url(#river-grad)"
            strokeWidth="38"
            strokeLinecap="round"
          />
          <path
            d="M 932 0 C 905 70, 916 140, 898 215 C 882 280, 875 340, 862 400"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.25"
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
          <text
            x="928"
            y="188"
            fill="#22d3ee"
            fillOpacity="0.55"
            fontSize="9.5"
            fontFamily="monospace"
            transform="rotate(-78 928 188)"
          >
            HOOGHLY RIVER
          </text>

          {/* Secondary Branch Lines (Visual railway network depth) */}
          <g stroke="#1e293b" strokeWidth="2" strokeDasharray="5 5" fill="none">
            {/* KGP -> Midnapore / Adra branch */}
            <path d="M 135 305 Q 90 220, 62 115" />
            {/* KGP -> Balasore / Odisha coast branch */}
            <path d="M 135 305 Q 88 345, 36 378" />
            {/* Panskura -> Haldia branch */}
            <path d="M 294 254 Q 332 325, 368 388" />
            {/* SRC -> Shalimar spur */}
            <path d="M 705 134 Q 775 178, 845 198" />
          </g>

          {/* Main 3-Station Corridor Rail Route */}
          {/* Outer Glow */}
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="url(#route-grad-main)"
            strokeOpacity="0.22"
            strokeWidth="14"
            strokeLinecap="round"
            filter="url(#sim-glow)"
          />

          {/* Track Bed */}
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="#0f172a"
            strokeWidth="8"
            strokeLinecap="round"
          />

          {/* Track Sleepers */}
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="#334155"
            strokeWidth="7"
            strokeDasharray="2 7"
            strokeOpacity="0.7"
          />

          {/* Active Twin Mainline Core */}
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="url(#route-grad-main)"
            strokeWidth="2.8"
            strokeLinecap="round"
          />

          {/* Animated Signal Pulse along the Route */}
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="#e0f2fe"
            strokeOpacity="0.45"
            strokeWidth="1.6"
            strokeDasharray="10 38"
            strokeDashoffset={-animPhase * 480}
          />

          {/* Segment Distance & Status Callouts */}
          <g transform="translate(325, 222)">
            <rect
              x="-66"
              y="-34"
              width="132"
              height="22"
              rx="6"
              fill="#0b1220"
              fillOpacity="0.92"
              stroke={kgpSrcDisrupted ? "#f59e0b" : "#1e293b"}
              strokeWidth="1"
            />
            <text
              x="0"
              y="-19"
              textAnchor="middle"
              fill={kgpSrcDisrupted ? "#fbbf24" : "#94a3b8"}
              fontSize="9.5"
              fontFamily="monospace"
            >
              KGP ↔ SRC · 108 km
            </text>
          </g>

          <g transform="translate(790, 96)">
            <rect
              x="-62"
              y="-28"
              width="124"
              height="22"
              rx="6"
              fill="#0b1220"
              fillOpacity="0.92"
              stroke={srcHwhDisrupted ? "#f43f5e" : "#1e293b"}
              strokeWidth="1"
            />
            <text
              x="0"
              y="-13"
              textAnchor="middle"
              fill={srcHwhDisrupted ? "#fb7185" : "#94a3b8"}
              fontSize="9.5"
              fontFamily="monospace"
            >
              SRC ↔ HWH · 7 km
            </text>
          </g>

          {/* Intermediate Corridor Waypoints */}
          {WAYPOINTS.map((wp) => {
            const pt = sampleCorridorPoint(wp.t);
            return (
              <g key={wp.code} transform={`translate(${pt.x}, ${pt.y})`}>
                <circle r="4" fill="#0b0f17" stroke="#475569" strokeWidth="1.5" />
                <text
                  x="0"
                  y={wp.labelDy}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="8.5"
                  fontFamily="monospace"
                >
                  {wp.name} ({wp.code})
                </text>
              </g>
            );
          })}

          {/* 3 Main Station Hubs (KGP, SRC, HWH) */}
          {stationSummaries.map((st) => {
            const isSelected = selectedStationId === st.id;
            const ringColor = st.conflicts.length > 0 || st.blocked.length > 0
              ? "#f43f5e"
              : st.hasDisruption
              ? "#f59e0b"
              : "#06b6d4";

            const cardWidth = Math.max(108, st.totalPlatforms * 12 + 24);
            // Position label cards cleanly so SRC and HWH never collide
            const cardOffsetY = st.id === "KGP" ? 30 : st.id === "SRC" ? 32 : 32;
            const cardOffsetX = st.id === "SRC" ? -26 : st.id === "HWH" ? 10 : 0;

            return (
              <g
                key={st.id}
                transform={`translate(${st.x}, ${st.y})`}
                onClick={() => onSelectStation(isSelected ? null : st.id)}
                className="cursor-pointer group"
                role="button"
                tabIndex={0}
                aria-label={`${st.name} (${st.id}) - ${st.trains.length} trains, ${st.blocked.length} platforms blocked`}
              >
                {/* Disruption / Selection Radar Halo */}
                {(st.hasDisruption || isSelected) && (
                  <circle
                    r={isSelected ? 30 : 25}
                    fill={ringColor}
                    fillOpacity={isSelected ? 0.16 : 0.08}
                    stroke={ringColor}
                    strokeOpacity={isSelected ? 0.85 : 0.45}
                    strokeWidth={isSelected ? 1.8 : 1.2}
                    strokeDasharray={isSelected ? "none" : "4 3"}
                  />
                )}

                {/* Station Outer Hub */}
                <circle
                  r="17"
                  fill="#0b0f17"
                  stroke={isSelected ? "#22d3ee" : ringColor}
                  strokeWidth={isSelected ? 2.6 : 2}
                />
                <circle
                  r="10"
                  fill={ringColor}
                  fillOpacity="0.18"
                  stroke={ringColor}
                  strokeWidth="1.2"
                />
                <circle r="3.5" fill={ringColor} />

                {/* Station Info Plaque & Platform LEDs */}
                <g transform={`translate(${cardOffsetX}, ${cardOffsetY})`}>
                  <rect
                    x={-cardWidth / 2}
                    y="0"
                    width={cardWidth}
                    height="62"
                    rx="9"
                    fill="#0d1424"
                    fillOpacity="0.95"
                    stroke={isSelected ? "#22d3ee" : st.hasDisruption ? ringColor : "#1e293b"}
                    strokeOpacity={isSelected ? 1 : 0.75}
                    strokeWidth={isSelected ? 1.5 : 1}
                  />

                  {/* Station Code & Train Count */}
                  <text
                    x={-cardWidth / 2 + 10}
                    y="16"
                    fill="#f8fafc"
                    fontSize="11.5"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {st.id}
                  </text>
                  <text
                    x={cardWidth / 2 - 10}
                    y="16"
                    textAnchor="end"
                    fill="#22d3ee"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    {st.trains.length} trn
                  </text>

                  {/* Station Full Name */}
                  <text
                    x="0"
                    y="30"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="9"
                    fontFamily="sans-serif"
                  >
                    {st.shortName} · {st.kmLabel}
                  </text>

                  {/* Platform Status Micro-Bars (1..totalPlatforms) */}
                  <g transform={`translate(${-(st.totalPlatforms * 11 - 3) / 2}, 39)`}>
                    {Array.from({ length: st.totalPlatforms }, (_, i) => i + 1).map((pf) => {
                      const isBlocked = st.blocked.includes(pf);
                      const hasTrain = st.trains.some((t) => t.assigned_platform === pf);
                      const barColor = isBlocked
                        ? "#f43f5e"
                        : hasTrain
                        ? "#06b6d4"
                        : "#1e293b";
                      return (
                        <g key={pf} transform={`translate(${(pf - 1) * 11}, 0)`}>
                          <rect
                            width="8"
                            height="12"
                            rx="2"
                            fill={barColor}
                            fillOpacity={isBlocked ? 0.9 : hasTrain ? 0.85 : 1}
                            stroke={isBlocked ? "#fda4af" : hasTrain ? "#22d3ee" : "#334155"}
                            strokeWidth="0.6"
                          />
                          {isBlocked && (
                            <path
                              d="M 1.5 2.5 L 6.5 9.5 M 6.5 2.5 L 1.5 9.5"
                              stroke="#fff"
                              strokeWidth="1"
                            />
                          )}
                        </g>
                      );
                    })}
                  </g>
                </g>

                {/* Floating Alert Pill above Station if Disrupted */}
                {(st.blocked.length > 0 || st.injectedDelays.length > 0 || st.extras.length > 0) && (
                  <g transform="translate(0, -30)">
                    <rect
                      x="-38"
                      y="-11"
                      width="76"
                      height="17"
                      rx="8.5"
                      fill="#16101c"
                      stroke={st.blocked.length > 0 ? "#f43f5e" : "#f59e0b"}
                      strokeWidth="1"
                    />
                    <text
                      x="0"
                      y="0.5"
                      textAnchor="middle"
                      fill={st.blocked.length > 0 ? "#fda4af" : "#fcd34d"}
                      fontSize="8.5"
                      fontFamily="monospace"
                      fontWeight="600"
                    >
                      {st.blocked.length > 0
                        ? `${st.blocked.length} PF CLOSED`
                        : st.injectedDelays.length > 0
                        ? `+${st.injectedDelays[0].extra_delay_minutes}m DELAY`
                        : `+${st.extras.length} SPECIAL`}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Animated Trains Moving Along the 3-Station Corridor */}
          {trainTokens.map((token) => {
            const delta = isPlaying
              ? ((animPhase * token.speedFactor * token.direction) % 0.14)
              : 0;
            // Oscillate smoothly near their corridor segment so trains stay on the 3-station line
            const wave = Math.sin((animPhase + (hashString(token.key) % 100) / 100) * Math.PI * 2);
            const tPos = Math.max(
              0.02,
              Math.min(0.98, token.baseT + (isPlaying ? wave * 0.055 * token.speedFactor : delta))
            );
            const pt = sampleCorridorPoint(tPos);
            const isSelected = selectedTrainKey === token.key || hoveredTrainKey === token.key;

            const color =
              token.status === "delayed"
                ? "#f59e0b"
                : token.status === "shifted"
                ? "#22d3ee"
                : token.status === "special"
                ? "#a855f7"
                : "#10b981";

            return (
              <g
                key={token.key}
                transform={`translate(${pt.x}, ${pt.y + token.laneOffset})`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTrain(selectedTrainKey === token.key ? null : token.key);
                }}
                onMouseEnter={() => setHoveredTrainKey(token.key)}
                onMouseLeave={() => setHoveredTrainKey(null)}
                className="cursor-pointer"
              >
                {/* Train Pulse Halo */}
                <circle
                  r={isSelected ? 13 : 9}
                  fill={color}
                  fillOpacity={isSelected ? 0.28 : 0.15}
                />

                {/* Train Marker */}
                {token.status === "special" ? (
                  <polygon
                    points="0,-6.5 6.5,0 0,6.5 -6.5,0"
                    fill={color}
                    stroke="#ffffff"
                    strokeWidth={isSelected ? 1.8 : 1.1}
                  />
                ) : (
                  <circle
                    r={isSelected ? 6 : 4.6}
                    fill={color}
                    stroke="#0b0f17"
                    strokeWidth="1.5"
                  />
                )}

                {/* Compact Train ID Tag on Hover / Selection / Impact */}
                {(isSelected || token.status !== "on-time") && (
                  <g transform="translate(0, -14)">
                    <rect
                      x="-22"
                      y="-10"
                      width="44"
                      height="13"
                      rx="4"
                      fill="#0b0f17"
                      fillOpacity="0.92"
                      stroke={color}
                      strokeWidth="0.9"
                    />
                    <text
                      x="0"
                      y="-1"
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="7.8"
                      fontFamily="monospace"
                      fontWeight="600"
                    >
                      {token.trainId}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* Floating Train Tooltip Overlay */}
        {inspectedTrain && (
          <div className="absolute top-3 left-3 z-20 max-w-xs rounded-xl border border-cyan/40 bg-deep/95 backdrop-blur-md px-3.5 py-2.5 shadow-xl shadow-black/50 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono font-bold text-primary">
                {inspectedTrain.trainId} &middot; {inspectedTrain.stationId}
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded uppercase ${
                  inspectedTrain.status === "delayed"
                    ? "bg-amber/15 text-amber"
                    : inspectedTrain.status === "shifted"
                    ? "bg-cyan/15 text-cyan"
                    : inspectedTrain.status === "special"
                    ? "bg-purple-500/20 text-purple-300"
                    : "bg-emerald/15 text-emerald-400"
                }`}
              >
                {inspectedTrain.status}
              </span>
            </div>
            <div className="text-[11px] text-secondary mt-0.5">{inspectedTrain.name}</div>
            <div className="flex items-center gap-3 mt-1.5 font-mono text-[11px] text-dim">
              <span>
                PF <strong className="text-cyan">{inspectedTrain.platform}</strong>
              </span>
              <span>
                {inspectedTrain.arrival}–{inspectedTrain.departure}
              </span>
              {inspectedTrain.delayMinutes > 0 && (
                <span className="text-amber">+{inspectedTrain.delayMinutes}m</span>
              )}
            </div>
            {inspectedTrain.impact && (
              <div className="mt-1.5 pt-1.5 border-t border-border/70 text-[10px] font-mono text-cyan">
                {inspectedTrain.impact.reason}
              </div>
            )}
          </div>
        )}

        {/* Map Legend Footer */}
        <div className="px-5 py-2.5 border-t border-border/60 bg-deep/90 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-dim">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              On-Time Train
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan" />
              Platform Shifted
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber" />
              Delayed / Cascade
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rotate-45 bg-purple-500 inline-block" />
              Special Relief
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-3 rounded-xs bg-red/80 inline-block" />
              Blocked Platform
            </span>
          </div>

          <span className="text-secondary">
            {trainTokens.length} active movements across 3 junctions
          </span>
        </div>
      </div>

      {/* Interactive Station Platform Inspector (when user clicks a station on the map) */}
      {activeStationDetail && (
        <div className="px-5 py-4 border-t border-cyan/30 bg-panel-alt/60 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="px-2 py-0.5 rounded bg-cyan/15 border border-cyan/30 font-mono text-xs font-bold text-cyan">
                {activeStationDetail.id}
              </span>
              <span className="text-xs font-semibold text-primary">
                {activeStationDetail.name}
              </span>
              <span className="text-[11px] font-mono text-dim">
                ({activeStationDetail.coords} &middot; {activeStationDetail.kmLabel})
              </span>
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-secondary">
                Trains: <strong className="text-primary">{activeStationDetail.trains.length}</strong>
              </span>
              <span className="text-secondary">
                Delay: <strong className="text-amber">{activeStationDetail.totalDelay}m</strong>
              </span>
              <button
                type="button"
                onClick={() => onSelectStation(null)}
                className="text-dim hover:text-primary cursor-pointer ml-1"
              >
                Close ✕
              </button>
            </div>
          </div>

          {/* Interactive Platform Bay Grid for this Station */}
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2">
            {Array.from({ length: activeStationDetail.totalPlatforms }, (_, i) => i + 1).map(
              (pf) => {
                const isBlocked = activeStationDetail.blocked.includes(pf);
                const pfTrains = activeStationDetail.trains.filter((t) => t.assigned_platform === pf);

                return (
                  <button
                    key={pf}
                    type="button"
                    onClick={() =>
                      onTogglePlatform?.(
                        activeStationDetail.id,
                        pf,
                        activeStationDetail.totalPlatforms
                      )
                    }
                    title={
                      onTogglePlatform
                        ? `Click to ${isBlocked ? "reopen" : "block"} PF ${pf} at ${activeStationDetail.id}`
                        : undefined
                    }
                    className={`p-2 rounded-lg border text-left transition-all cursor-pointer ${
                      isBlocked
                        ? "bg-red/15 border-red/50 text-red"
                        : pfTrains.length > 0
                        ? "bg-deep/90 border-cyan/30 hover:border-cyan/60 text-primary"
                        : "bg-deep/60 border-border hover:border-slate-600 text-secondary"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono font-bold">
                      <span>PF {pf}</span>
                      <span>{isBlocked ? "CLOSED" : `${pfTrains.length} trn`}</span>
                    </div>
                    <div className="mt-1 text-[10px] font-mono truncate text-dim">
                      {isBlocked
                        ? "Maintenance"
                        : pfTrains.length > 0
                        ? pfTrains.map((t) => t.train_id).join(", ")
                        : "Idle Bay"}
                    </div>
                  </button>
                );
              }
            )}
          </div>
        </div>
      )}
    </div>
  );
}
