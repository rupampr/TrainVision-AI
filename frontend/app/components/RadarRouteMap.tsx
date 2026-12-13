"use client";

import { useMemo, useState } from "react";
import { TrainPosition } from "../types";

export interface TrackedTrainItem {
  trainId: string;
  position: TrainPosition;
  name: string;
  stationId: string;
  platform?: number;
}

interface Props {
  trackedTrains: TrackedTrainItem[];
  filteredTrains: TrackedTrainItem[];
  selectedTrainId: string | null;
  onSelectTrain: (trainId: string) => void;
  sectorFilter: string;
  onSelectSector: (sector: string) => void;
  connectionStatus: "connected" | "connecting" | "disconnected";
}

interface CorridorStation {
  id: "KGP" | "SRC" | "HWH";
  name: string;
  platforms: number;
  lat: number;
  lng: number;
  kmLabel: string;
  x: number;
  y: number;
  t: number;
}

const CORRIDOR_STATIONS: CorridorStation[] = [
  {
    id: "KGP",
    name: "Kharagpur Jn",
    platforms: 6,
    lat: 22.3428,
    lng: 87.3245,
    kmLabel: "KM 116",
    x: 135,
    y: 305,
    t: 0,
  },
  {
    id: "SRC",
    name: "Santragachi Jn",
    platforms: 4,
    lat: 22.5821,
    lng: 88.2789,
    kmLabel: "KM 8",
    x: 705,
    y: 134,
    t: 0.68,
  },
  {
    id: "HWH",
    name: "Howrah Jn",
    platforms: 8,
    lat: 22.5833,
    lng: 88.3424,
    kmLabel: "KM 0",
    x: 874,
    y: 118,
    t: 1,
  },
];

const WAYPOINTS = [
  { code: "PKU", name: "Panskura", t: 0.24, labelDy: 20 },
  { code: "MCA", name: "Mecheda", t: 0.41, labelDy: -16 },
  { code: "ULB", name: "Uluberia", t: 0.56, labelDy: 20 },
];

type Point = { x: number; y: number };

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

function cubicBezier(p0: Point, p1: Point, p2: Point, p3: Point, u: number): Point {
  const mu = 1 - u;
  const mu2 = mu * mu;
  const u2 = u * u;
  return {
    x: mu2 * mu * p0.x + 3 * mu2 * u * p1.x + 3 * mu * u2 * p2.x + u2 * u * p3.x,
    y: mu2 * mu * p0.y + 3 * mu2 * u * p1.y + 3 * mu * u2 * p2.y + u2 * u * p3.y,
  };
}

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

function projectTrainToCorridorT(pos: TrainPosition, stationId: string): number {
  const kgpLng = 87.3245;
  const srcLng = 88.2789;
  const hwhLng = 88.3424;

  if (pos.lng !== undefined && pos.lng !== null && !Number.isNaN(pos.lng)) {
    const lng = pos.lng;
    if (lng <= srcLng) {
      const u = Math.max(0, Math.min(1, (lng - kgpLng) / (srcLng - kgpLng)));
      return u * 0.68;
    }
    const u = Math.max(0, Math.min(1, (lng - srcLng) / (hwhLng - srcLng)));
    return 0.68 + u * 0.32;
  }

  if (stationId === "KGP") return 0.02;
  if (stationId === "SRC") return 0.68;
  return 0.98;
}

export default function RadarRouteMap({
  trackedTrains,
  filteredTrains,
  selectedTrainId,
  onSelectTrain,
  sectorFilter,
  onSelectSector,
  connectionStatus,
}: Props) {
  const [hoveredTrainId, setHoveredTrainId] = useState<string | null>(null);

  const stationStats = useMemo(() => {
    return CORRIDOR_STATIONS.map((st) => {
      const trainsHere = trackedTrains.filter((t) => t.stationId === st.id);
      const moving = trainsHere.filter((t) => (t.position.speed_kmh || 0) > 0).length;
      const halted = trainsHere.length - moving;
      const delayed = trainsHere.filter((t) => (t.position.delay_minutes || 0) > 0).length;
      return {
        ...st,
        count: trainsHere.length,
        moving,
        halted,
        delayed,
      };
    });
  }, [trackedTrains]);

  // Project live WebSocket trains onto the curved 3-station route with clean anti-overlap offsets
  const mappedTrains = useMemo(() => {
    const bucketCounts = new Map<number, number>();
    return filteredTrains.map((item) => {
      const rawT = projectTrainToCorridorT(item.position, item.stationId);
      const bucket = Math.round(rawT * 18);
      const slot = bucketCounts.get(bucket) || 0;
      bucketCounts.set(bucket, slot + 1);

      // Gentle deterministic separation if multiple trains occupy the same station/segment
      const jitterT = slot === 0 ? 0 : (slot % 2 === 1 ? 1 : -1) * Math.ceil(slot / 2) * 0.018;
      const t = Math.max(0.015, Math.min(0.985, rawT + jitterT));
      const pt = sampleCorridorPoint(t);

      const bearing = item.position.bearing ?? 75;
      const eastbound = bearing >= 0 && bearing <= 180;
      const laneOffset = eastbound ? -7 : 7;

      return {
        ...item,
        x: pt.x,
        y: pt.y + laneOffset,
        speed: item.position.speed_kmh || 0,
        bearing,
        delay: item.position.delay_minutes || 0,
      };
    });
  }, [filteredTrains]);

  const movingCount = useMemo(
    () => trackedTrains.filter((t) => (t.position.speed_kmh || 0) > 0).length,
    [trackedTrains]
  );
  const haltedCount = trackedTrains.length - movingCount;

  const hoveredTrain = useMemo(() => {
    if (!hoveredTrainId) return null;
    return mappedTrains.find((t) => t.trainId === hoveredTrainId) || null;
  }, [hoveredTrainId, mappedTrains]);

  return (
    <div className="relative w-full rounded-2xl border border-border bg-gradient-to-b from-panel/95 to-deep/95 overflow-hidden shadow-xl shadow-black/40">
      {/* Top Map Telemetry Strip */}
      <div className="relative z-10 px-5 py-3.5 border-b border-border/80 bg-panel-alt/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className={`w-2 h-2 rounded-full ${
              connectionStatus === "connected"
                ? "bg-cyan animate-ping"
                : connectionStatus === "connecting"
                ? "bg-amber animate-pulse"
                : "bg-red"
            }`}
          />
          <span className="text-xs font-mono font-semibold uppercase tracking-widest text-cyan">
            Mainline Corridor Route Map (KGP &harr; SRC &harr; HWH)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
          {sectorFilter !== "ALL" && (
            <button
              type="button"
              onClick={() => onSelectSector("ALL")}
              className="px-2 py-0.5 rounded bg-cyan/15 border border-cyan/30 text-cyan hover:bg-cyan/25 transition-colors cursor-pointer"
            >
              Sector: {sectorFilter} &middot; Reset
            </button>
          )}
          <span className="text-emerald-400">{movingCount} in transit</span>
          <span className="text-amber">{haltedCount} halted</span>
          <span className="text-dim">Tracking {trackedTrains.length} live</span>
        </div>
      </div>

      {/* Vector Geographic Route Canvas */}
      <div className="relative w-full bg-[#090e18] select-none overflow-hidden">
        <div className="absolute -left-16 -bottom-16 w-72 h-72 bg-cyan/5 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute right-0 top-0 w-96 h-96 bg-cyan/5 rounded-full blur-3xl pointer-events-none" />

        <svg
          viewBox="0 0 1000 390"
          className="w-full h-auto min-h-[290px] max-h-[440px] block"
          role="img"
          aria-label="Live WebSocket railway route map connecting Kharagpur Junction, Santragachi Junction, and Howrah Junction"
        >
          <defs>
            <pattern id="radar-geo-grid" width="50" height="50" patternUnits="userSpaceOnUse">
              <path
                d="M 50 0 L 0 0 0 50"
                fill="none"
                stroke="#1e293b"
                strokeWidth="0.6"
                strokeOpacity="0.55"
              />
            </pattern>

            <filter id="radar-route-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="4.5" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>

            <linearGradient id="radar-line-grad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#06b6d4" />
              <stop offset="65%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#10b981" />
            </linearGradient>

            <linearGradient id="radar-river-grad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#0e7490" stopOpacity="0.12" />
              <stop offset="50%" stopColor="#0891b2" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#0e7490" stopOpacity="0.08" />
            </linearGradient>
          </defs>

          {/* Coordinate Graticule Grid */}
          <rect width="1000" height="390" fill="url(#radar-geo-grid)" />

          {/* Subtle Terrain Contours */}
          <path
            d="M 0 235 Q 110 210, 220 260 T 430 310 L 430 390 L 0 390 Z"
            fill="#0f172a"
            fillOpacity="0.45"
          />
          <path
            d="M 650 0 Q 740 75, 845 72 T 1000 115 L 1000 0 Z"
            fill="#0f172a"
            fillOpacity="0.4"
          />

          {/* Geographic Coordinate Markers */}
          <g fill="#475569" fontSize="9" fontFamily="monospace">
            <text x="14" y="54">22.60°N</text>
            <text x="14" y="154">22.50°N</text>
            <text x="14" y="254">22.40°N</text>
            <text x="14" y="348">22.30°N</text>
            <text x="125" y="378">87.30°E</text>
            <text x="350" y="378">87.75°E</text>
            <text x="580" y="378">88.05°E</text>
            <text x="775" y="378">88.30°E</text>
          </g>

          {/* Regional Sector Context Labels */}
          <g fill="#334155" fontSize="10" fontFamily="sans-serif" letterSpacing="2" fontWeight="600">
            <text x="56" y="122">PASCHIM MEDINIPUR</text>
            <text x="358" y="84">PURBA MEDINIPUR</text>
            <text x="664" y="275">HOWRAH URBAN SECTOR</text>
            <text x="902" y="242" transform="rotate(-8 902 242)">KOLKATA</text>
          </g>

          {/* Rivers along the SER Corridor */}
          <path
            d="M 190 0 C 210 110, 175 210, 215 310 C 235 350, 245 375, 265 390"
            fill="none"
            stroke="#0e7490"
            strokeOpacity="0.28"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <text x="202" y="345" fill="#0e7490" fillOpacity="0.6" fontSize="8.5" fontFamily="monospace">
            Kangsabati R.
          </text>

          <path
            d="M 410 0 C 445 95, 425 170, 455 245 C 482 310, 495 355, 520 390"
            fill="none"
            stroke="url(#radar-river-grad)"
            strokeWidth="22"
            strokeLinecap="round"
          />
          <path
            d="M 410 0 C 445 95, 425 170, 455 245 C 482 310, 495 355, 520 390"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.2"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
          <text x="466" y="292" fill="#0891b2" fillOpacity="0.7" fontSize="9" fontFamily="monospace">
            Rupnarayan River
          </text>

          <path
            d="M 548 0 C 570 90, 565 180, 595 270 C 612 320, 625 360, 640 390"
            fill="none"
            stroke="#0e7490"
            strokeOpacity="0.22"
            strokeWidth="10"
          />

          <path
            d="M 932 0 C 905 70, 916 140, 898 215 C 882 275, 875 335, 862 390"
            fill="none"
            stroke="url(#radar-river-grad)"
            strokeWidth="38"
            strokeLinecap="round"
          />
          <path
            d="M 932 0 C 905 70, 916 140, 898 215 C 882 275, 875 335, 862 390"
            fill="none"
            stroke="#22d3ee"
            strokeOpacity="0.25"
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
          <text
            x="928"
            y="186"
            fill="#22d3ee"
            fillOpacity="0.55"
            fontSize="9.5"
            fontFamily="monospace"
            transform="rotate(-78 928 186)"
          >
            HOOGHLY RIVER
          </text>

          {/* Connecting Branch Spurs */}
          <g stroke="#1e293b" strokeWidth="2" strokeDasharray="5 5" fill="none">
            <path d="M 135 305 Q 90 220, 62 115" />
            <path d="M 135 305 Q 88 340, 36 372" />
            <path d="M 294 254 Q 332 320, 368 380" />
            <path d="M 705 134 Q 775 176, 845 196" />
          </g>

          {/* Main 3-Station Route Glow & Dual Track */}
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="url(#radar-line-grad)"
            strokeOpacity="0.2"
            strokeWidth="16"
            strokeLinecap="round"
            filter="url(#radar-route-glow)"
          />
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="#0f172a"
            strokeWidth="9"
            strokeLinecap="round"
          />
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="#334155"
            strokeWidth="7"
            strokeDasharray="2 7"
            strokeOpacity="0.7"
          />
          <path
            d={ROUTE_SVG_PATH}
            fill="none"
            stroke="url(#radar-line-grad)"
            strokeWidth="2.8"
            strokeLinecap="round"
          />

          {/* Segment Distance Badges */}
          <g transform="translate(325, 222)">
            <rect
              x="-66"
              y="-34"
              width="132"
              height="22"
              rx="6"
              fill="#0b1220"
              fillOpacity="0.92"
              stroke="#1e293b"
              strokeWidth="1"
            />
            <text
              x="0"
              y="-19"
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="9.5"
              fontFamily="monospace"
            >
              KGP &harr; SRC &middot; 108 km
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
              stroke="#1e293b"
              strokeWidth="1"
            />
            <text
              x="0"
              y="-13"
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="9.5"
              fontFamily="monospace"
            >
              SRC &harr; HWH &middot; 7 km
            </text>
          </g>

          {/* Intermediate Waypoints */}
          {WAYPOINTS.map((wp) => {
            const pt = sampleCorridorPoint(wp.t);
            return (
              <g key={wp.code} transform={`translate(${pt.x}, ${pt.y})`}>
                <circle r="3.8" fill="#0b0f17" stroke="#475569" strokeWidth="1.5" />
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

          {/* 3 Station Hubs (KGP, SRC, HWH) */}
          {stationStats.map((st) => {
            const isActiveSector = sectorFilter === st.id;
            const cardOffsetX = st.id === "SRC" ? -26 : st.id === "HWH" ? 8 : 0;

            return (
              <g
                key={st.id}
                transform={`translate(${st.x}, ${st.y})`}
                onClick={() => onSelectSector(isActiveSector ? "ALL" : st.id)}
                className="cursor-pointer group"
                role="button"
                tabIndex={0}
                aria-label={`Filter sector ${st.id} - ${st.name}`}
              >
                {/* Station Outer Radar Ring */}
                <circle
                  r={isActiveSector ? 28 : 22}
                  fill="#06b6d4"
                  fillOpacity={isActiveSector ? 0.16 : 0.06}
                  stroke="#06b6d4"
                  strokeOpacity={isActiveSector ? 0.9 : 0.35}
                  strokeWidth={isActiveSector ? 1.8 : 1}
                  strokeDasharray={isActiveSector ? "none" : "3 3"}
                />
                <circle
                  r="15"
                  fill="#0b0f17"
                  stroke={isActiveSector ? "#22d3ee" : "#06b6d4"}
                  strokeWidth={isActiveSector ? 2.5 : 1.8}
                />
                <circle r="7.5" fill="#06b6d4" fillOpacity="0.22" stroke="#22d3ee" strokeWidth="1.2" />
                <circle r="3" fill="#22d3ee" />

                {/* Station Info Plaque */}
                <g transform={`translate(${cardOffsetX}, 28)`}>
                  <rect
                    x="-60"
                    y="0"
                    width="120"
                    height="50"
                    rx="8"
                    fill="#0d1424"
                    fillOpacity="0.95"
                    stroke={isActiveSector ? "#22d3ee" : "#1e293b"}
                    strokeWidth={isActiveSector ? 1.5 : 1}
                  />
                  <text
                    x="-50"
                    y="16"
                    fill="#f8fafc"
                    fontSize="11.5"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {st.id}
                  </text>
                  <text
                    x="50"
                    y="16"
                    textAnchor="end"
                    fill="#22d3ee"
                    fontSize="9.5"
                    fontFamily="monospace"
                  >
                    {st.platforms} PFs
                  </text>
                  <text
                    x="0"
                    y="30"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="9"
                    fontFamily="sans-serif"
                  >
                    {st.name} &middot; {st.kmLabel}
                  </text>
                  <text
                    x="0"
                    y="43"
                    textAnchor="middle"
                    fill={st.count > 0 ? "#10b981" : "#64748b"}
                    fontSize="8.5"
                    fontFamily="monospace"
                  >
                    {st.count} tracked ({st.moving} run &middot; {st.halted} halt)
                  </text>
                </g>
              </g>
            );
          })}

          {/* Live WebSocket Train Markers on the Route */}
          {mappedTrains.map((item) => {
            const isSelected = selectedTrainId === item.trainId;
            const isHovered = hoveredTrainId === item.trainId;
            const isHalted = item.speed === 0;
            const accent = isSelected ? "#ffffff" : isHalted ? "#f59e0b" : "#06b6d4";
            const fillColor = isSelected ? "#06b6d4" : "#0b0f17";

            return (
              <g
                key={item.trainId}
                style={{
                  transform: `translate(${item.x}px, ${item.y}px)`,
                  transition: "transform 850ms ease-out",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectTrain(item.trainId);
                }}
                onMouseEnter={() => setHoveredTrainId(item.trainId)}
                onMouseLeave={() => setHoveredTrainId(null)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Train ${item.trainId} status`}
              >
                {/* Moving Train Pulse */}
                {!isHalted && (
                  <circle
                    r={isSelected ? 18 : 13}
                    fill="#06b6d4"
                    fillOpacity={isSelected ? 0.28 : 0.14}
                    stroke="#22d3ee"
                    strokeOpacity="0.4"
                    strokeWidth="1"
                  />
                )}

                {/* Selection Ring */}
                {isSelected && (
                  <circle
                    r="15"
                    fill="none"
                    stroke="#ffffff"
                    strokeOpacity="0.65"
                    strokeWidth="1.5"
                  />
                )}

                {/* Main Train Marker Circle */}
                <circle
                  r={isSelected || isHovered ? 10.5 : 9}
                  fill={fillColor}
                  stroke={accent}
                  strokeWidth={isSelected ? 2.2 : 1.8}
                />

                {/* Directional Bearing Arrow */}
                <g transform={`rotate(${item.bearing})`}>
                  <polygon
                    points="0,-5.5 4,4.5 0,2.2 -4,4.5"
                    fill={isSelected ? "#0b0f17" : accent}
                  />
                </g>

                {/* Train ID + Speed Pill */}
                <g transform="translate(0, -17)">
                  <rect
                    x="-34"
                    y="-11"
                    width="68"
                    height="14"
                    rx="4"
                    fill="#0b0f17"
                    fillOpacity="0.94"
                    stroke={isSelected ? "#22d3ee" : isHalted ? "#f59e0b" : "#334155"}
                    strokeWidth="0.9"
                  />
                  <text
                    x="-3"
                    y="-1.5"
                    textAnchor="end"
                    fill="#f8fafc"
                    fontSize="8"
                    fontFamily="monospace"
                    fontWeight="700"
                  >
                    {item.trainId}
                  </text>
                  <text
                    x="1"
                    y="-1.5"
                    textAnchor="start"
                    fill={item.speed > 0 ? "#34d399" : "#fbbf24"}
                    fontSize="7.8"
                    fontFamily="monospace"
                    fontWeight="600"
                  >
                    {item.speed > 0 ? `${item.speed}k` : "HALT"}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>

        {/* Floating Live Hover Tooltip */}
        {hoveredTrain && (
          <div className="absolute top-3 left-3 z-20 rounded-xl border border-cyan/40 bg-deep/95 backdrop-blur-md px-3.5 py-2.5 shadow-xl shadow-black/50 text-xs pointer-events-none">
            <div className="flex items-center justify-between gap-4">
              <span className="font-mono font-bold text-primary">
                {hoveredTrain.trainId} &middot; {hoveredTrain.stationId}
              </span>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                  hoveredTrain.speed > 0
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-amber/15 text-amber"
                }`}
              >
                {hoveredTrain.speed > 0 ? `${hoveredTrain.speed} km/h` : "Halted"}
              </span>
            </div>
            <div className="text-[11px] text-secondary mt-0.5">{hoveredTrain.name}</div>
            <div className="flex items-center gap-3 mt-1 font-mono text-[10px] text-dim">
              <span>HDG {hoveredTrain.bearing}&deg;</span>
              {hoveredTrain.delay > 0 ? (
                <span className="text-amber">+{hoveredTrain.delay}m late</span>
              ) : (
                <span className="text-emerald-400">On time</span>
              )}
              {hoveredTrain.position.lat !== undefined && hoveredTrain.position.lng !== undefined && (
                <span>
                  {hoveredTrain.position.lat}, {hoveredTrain.position.lng}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Quick Legend */}
      <div className="px-5 py-3 border-t border-border/80 bg-deep/90 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-dim">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan" /> Moving Train
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber" /> Halted / Signal Wait
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-700 border border-cyan/60" /> Junction Station (click to filter)
          </span>
        </div>
        <span className="text-secondary">
          Click any train marker to inspect live telemetry &amp; send overrides
        </span>
      </div>
    </div>
  );
}
