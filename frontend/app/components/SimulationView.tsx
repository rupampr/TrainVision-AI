"use client";

import { useMemo, useState } from "react";
import {
  DelayInjection,
  ExtraVisitInput,
  ScheduleEntry,
  SimulationResponse,
  Station,
} from "../types";
import { fetchBackend } from "../utils/api";
import SimulationRouteMap from "./SimulationRouteMap";

interface Props {
  algorithm: "greedy" | "ilp";
  stations: Station[];
  schedule: ScheduleEntry[];
}

type ImpactFilter = "all" | "shifted" | "delayed" | "special";

export default function SimulationView({ algorithm, stations, schedule }: Props) {
  const [blockedPlatforms, setBlockedPlatforms] = useState<Record<string, number[]>>({});
  const [delayInjections, setDelayInjections] = useState<DelayInjection[]>([]);
  const [extraVisits, setExtraVisits] = useState<ExtraVisitInput[]>([]);

  // Map selection state
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null);
  const [selectedTrainKey, setSelectedTrainKey] = useState<string | null>(null);
  const [impactFilter, setImpactFilter] = useState<ImpactFilter>("all");

  // Delay injection form state
  const [selectedVisit, setSelectedVisit] = useState<string>(
    schedule[0] ? `${schedule[0].train_id}|${schedule[0].station_id}` : ""
  );
  const [delayMinutes, setDelayMinutes] = useState<number>(15);

  // Extra train form state
  const [extraTrainId, setExtraTrainId] = useState<string>("SPL-901");
  const [extraName, setExtraName] = useState<string>("Emergency Relief Special");
  const [extraStation, setExtraStation] = useState<string>(stations[0]?.id || "HWH");
  const [extraArr, setExtraArr] = useState<string>("08:06");
  const [extraDep, setExtraDep] = useState<string>("08:18");
  const [extraPriority, setExtraPriority] = useState<number>(9);
  const [extraPref, setExtraPref] = useState<number>(1);

  const [simResult, setSimResult] = useState<SimulationResponse | null>(null);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const activeVisitValue =
    selectedVisit ||
    (schedule[0] ? `${schedule[0].train_id}|${schedule[0].station_id}` : "");

  const toggleBlockedPlatform = (stationId: string, platform: number, totalPlatforms: number) => {
    setBlockedPlatforms((prev) => {
      const current = prev[stationId] || [];
      const exists = current.includes(platform);
      if (exists) {
        const next = current.filter((p) => p !== platform);
        return { ...prev, [stationId]: next };
      }
      if (current.length + 1 >= totalPlatforms) {
        return prev; // Always keep at least 1 platform open
      }
      return { ...prev, [stationId]: [...current, platform].sort((a, b) => a - b) };
    });
  };

  const addDelayInjection = () => {
    if (!activeVisitValue) return;
    const [trainId, stationId] = activeVisitValue.split("|");
    if (!trainId || !stationId) return;
    const mins = Math.max(1, Math.min(180, Number(delayMinutes) || 10));

    setDelayInjections((prev) => {
      const filtered = prev.filter(
        (d) => !(d.train_id === trainId && d.station_id === stationId)
      );
      return [...filtered, { train_id: trainId, station_id: stationId, extra_delay_minutes: mins }];
    });
  };

  const addExtraTrain = () => {
    const tid = extraTrainId.trim();
    if (!tid) return;
    setExtraVisits((prev) => [
      ...prev,
      {
        train_id: tid,
        name: extraName.trim() || `Special ${tid}`,
        type: "Special",
        priority: extraPriority,
        station_id: extraStation,
        scheduled_arrival: extraArr || "08:06",
        scheduled_departure: extraDep || "08:18",
        platform_pref: extraPref,
      },
    ]);
  };

  const runSimulation = async (
    overrideBlocked?: Record<string, number[]>,
    overrideDelays?: DelayInjection[],
    overrideExtras?: ExtraVisitInput[]
  ) => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetchBackend("/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          algorithm,
          blocked_platforms: overrideBlocked ?? blockedPlatforms,
          delay_injections: overrideDelays ?? delayInjections,
          extra_visits: overrideExtras ?? extraVisits,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.detail || `Server returned ${res.status}`);
      }
      const data: SimulationResponse = await res.json();
      setSimResult(data);
      setImpactFilter("all");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const applyPreset = (preset: "closure" | "cascade" | "relief") => {
    const firstSt = stations[0]?.id || "HWH";
    const firstTrain = schedule[0];
    if (preset === "closure") {
      const nextBlocked = { [firstSt]: [1] };
      setBlockedPlatforms(nextBlocked);
      setDelayInjections([]);
      setExtraVisits([]);
      setSelectedStationId(firstSt);
      runSimulation(nextBlocked, [], []);
    } else if (preset === "cascade" && firstTrain) {
      const nextDelays = [
        { train_id: firstTrain.train_id, station_id: firstTrain.station_id, extra_delay_minutes: 20 },
      ];
      setBlockedPlatforms({});
      setDelayInjections(nextDelays);
      setExtraVisits([]);
      setSelectedStationId(firstTrain.station_id);
      runSimulation({}, nextDelays, []);
    } else {
      const targetSt = firstTrain?.station_id || firstSt;
      const arr = firstTrain?.actual_arrival || "08:06";
      const nextExtra: ExtraVisitInput[] = [
        {
          train_id: "SPL-901",
          name: "Emergency Relief Special",
          type: "Special",
          priority: 10,
          station_id: targetSt,
          scheduled_arrival: arr,
          scheduled_departure: arr,
          platform_pref: 1,
        },
      ];
      setBlockedPlatforms({});
      setDelayInjections([]);
      setExtraVisits(nextExtra);
      setSelectedStationId(targetSt);
      runSimulation({}, [], nextExtra);
    }
  };

  const clearScenario = () => {
    setBlockedPlatforms({});
    setDelayInjections([]);
    setExtraVisits([]);
    setSimResult(null);
    setError(null);
    setSelectedStationId(null);
    setSelectedTrainKey(null);
  };

  const totalBlockedCount = Object.values(blockedPlatforms).reduce(
    (sum, arr) => sum + arr.length,
    0
  );
  const totalStagedChanges = totalBlockedCount + delayInjections.length + extraVisits.length;

  const filteredImpacted = useMemo(() => {
    if (!simResult) return [];
    return simResult.impacted_trains.filter((item) => {
      if (impactFilter === "shifted") {
        return item.baseline_platform !== null && item.baseline_platform !== item.simulated_platform;
      }
      if (impactFilter === "delayed") {
        return item.delay_delta > 0 || item.simulated_delay > 0;
      }
      if (impactFilter === "special") {
        return item.is_extra_train;
      }
      return true;
    });
  }, [simResult, impactFilter]);

  const bestAlgorithm = useMemo(() => {
    if (!simResult || simResult.comparison.length < 2) return null;
    const sorted = [...simResult.comparison].sort(
      (a, b) =>
        a.weighted_delay - b.weighted_delay ||
        a.total_delay_minutes - b.total_delay_minutes ||
        a.conflict_count - b.conflict_count
    );
    return sorted[0]?.algorithm || null;
  }, [simResult]);

  return (
    <section aria-labelledby="simulation-heading" className="flex flex-col gap-5">
      {/* Top Scenario Command Header */}
      <div className="rounded-2xl border border-border bg-gradient-to-r from-panel/90 via-panel-alt/70 to-panel/90 backdrop-blur-md shadow-lg shadow-black/25 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-cyan/10 border border-cyan/30 flex items-center justify-center text-cyan shrink-0 shadow-sm shadow-cyan/15">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2v4" />
                <path d="m16.2 7.8 2.9-2.9" />
                <path d="M18 12h4" />
                <path d="m16.2 16.2 2.9 2.9" />
                <path d="M12 18v4" />
                <path d="m4.9 19.1 2.9-2.9" />
                <path d="M2 12h4" />
                <path d="m4.9 4.9 2.9 2.9" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="simulation-heading" className="text-base font-semibold tracking-tight text-primary">
                  What-If Disruption Simulator
                </h2>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-cyan/10 border border-cyan/30 text-cyan font-semibold">
                  Non-Destructive Sandbox
                </span>
                {totalStagedChanges > 0 && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber/15 border border-amber/30 text-amber font-semibold">
                    {totalStagedChanges} disruption{totalStagedChanges > 1 ? "s" : ""} staged
                  </span>
                )}
              </div>
              <p className="text-xs text-secondary mt-1">
                Model platform closures, cascading delays, and relief trains across the 3-station KGP–SRC–HWH corridor without altering live controller overrides.
              </p>
            </div>
          </div>

          {/* Quick Scenario Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-dim mr-1 hidden sm:inline">
              Quick Scenarios:
            </span>
            <button
              type="button"
              onClick={() => applyPreset("closure")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-deep/90 border border-border hover:border-red/50 text-[11px] font-mono text-secondary hover:text-red transition-all cursor-pointer"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-red" />
              Block {stations[0]?.id || "HWH"} PF 1
            </button>
            <button
              type="button"
              onClick={() => applyPreset("cascade")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-deep/90 border border-border hover:border-amber/50 text-[11px] font-mono text-secondary hover:text-amber transition-all cursor-pointer"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber" />
              +20m Cascade
            </button>
            <button
              type="button"
              onClick={() => applyPreset("relief")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-deep/90 border border-border hover:border-emerald-500/50 text-[11px] font-mono text-secondary hover:text-emerald-400 transition-all cursor-pointer"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              Relief Special
            </button>
          </div>
        </div>
      </div>

      {/* 3-Station Corridor Route Map */}
      <SimulationRouteMap
        stations={stations}
        baselineSchedule={schedule}
        simResult={simResult}
        blockedPlatforms={blockedPlatforms}
        delayInjections={delayInjections}
        extraVisits={extraVisits}
        selectedStationId={selectedStationId}
        onSelectStation={setSelectedStationId}
        selectedTrainKey={selectedTrainKey}
        onSelectTrain={setSelectedTrainKey}
        onTogglePlatform={toggleBlockedPlatform}
      />

      {/* Disruption Builder Studio */}
      <div className="rounded-2xl border border-border bg-panel/75 backdrop-blur-sm shadow-lg shadow-black/20 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
              Scenario Parameters
            </h3>
            <p className="text-[11px] text-dim mt-0.5">
              Configure disruptions below or click any station on the route map above to toggle platforms directly
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span className="px-2 py-0.5 rounded bg-deep border border-border text-secondary">
              Solver: <strong className="text-cyan uppercase">{algorithm}</strong>
            </span>
          </div>
        </div>

        {/* 3-Column Disruption Controls Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* 1. Platform Closures */}
          <div className="p-4 rounded-xl bg-deep/70 border border-border/90 flex flex-col justify-between gap-3">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-red/10 border border-red/30 text-red flex items-center justify-center text-[11px] font-mono font-bold">
                    1
                  </span>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-primary">
                    Platform Closures
                  </h4>
                </div>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                    totalBlockedCount > 0
                      ? "bg-red/15 border-red/40 text-red"
                      : "bg-panel border-border text-dim"
                  }`}
                >
                  {totalBlockedCount} blocked
                </span>
              </div>

              <div className="space-y-3">
                {stations.map((st) => {
                  const blocked = blockedPlatforms[st.id] || [];
                  const openCount = st.platforms - blocked.length;
                  const isMapFocused = selectedStationId === st.id;
                  return (
                    <div
                      key={st.id}
                      className={`p-2.5 rounded-lg border transition-colors ${
                        isMapFocused
                          ? "bg-panel/90 border-cyan/40"
                          : "bg-panel/50 border-border/70"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <button
                          type="button"
                          onClick={() => setSelectedStationId(isMapFocused ? null : st.id)}
                          className="text-[11px] font-mono text-primary hover:text-cyan transition-colors cursor-pointer flex items-center gap-1.5"
                        >
                          <span className="font-bold">{st.id}</span>
                          <span className="text-dim">&middot;</span>
                          <span className="text-secondary truncate max-w-[130px]">{st.name}</span>
                        </button>
                        <span className="text-[10px] font-mono text-dim">
                          {openCount}/{st.platforms} open
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {Array.from({ length: st.platforms }, (_, i) => i + 1).map((pf) => {
                          const isBlocked = blocked.includes(pf);
                          return (
                            <button
                              key={pf}
                              type="button"
                              onClick={() => toggleBlockedPlatform(st.id, pf, st.platforms)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-mono border transition-all cursor-pointer ${
                                isBlocked
                                  ? "bg-red/20 border-red/60 text-red font-semibold shadow-xs shadow-red/20"
                                  : "bg-deep border-border text-secondary hover:border-cyan/40 hover:text-primary"
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isBlocked ? "bg-red" : "bg-emerald-500/80"
                                }`}
                              />
                              PF {pf}
                              {isBlocked && <span className="text-[10px]">✕</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. Delay Injection */}
          <div className="p-4 rounded-xl bg-deep/70 border border-border/90 flex flex-col justify-between gap-3">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-amber/10 border border-amber/30 text-amber flex items-center justify-center text-[11px] font-mono font-bold">
                    2
                  </span>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-primary">
                    Inject Delay
                  </h4>
                </div>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                    delayInjections.length > 0
                      ? "bg-amber/15 border-amber/40 text-amber"
                      : "bg-panel border-border text-dim"
                  }`}
                >
                  {delayInjections.length} active
                </span>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-dim mb-1">
                    Target Train Visit
                  </label>
                  <select
                    value={activeVisitValue}
                    onChange={(e) => setSelectedVisit(e.target.value)}
                    className="w-full bg-panel border border-border rounded-lg px-2.5 py-2 text-xs text-primary focus:outline-none focus:border-cyan"
                  >
                    {schedule.map((e, idx) => (
                      <option key={`${e.train_id}-${e.station_id}-${idx}`} value={`${e.train_id}|${e.station_id}`}>
                        {e.train_id} — {e.name} @ {e.station_id} ({e.actual_arrival})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-dim mb-1">
                    Delay Duration
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    {[10, 15, 20, 30, 45].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setDelayMinutes(mins)}
                        className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                          delayMinutes === mins
                            ? "bg-amber/20 border-amber/50 text-amber font-semibold"
                            : "bg-panel border-border text-secondary hover:text-primary"
                        }`}
                      >
                        +{mins}m
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={delayMinutes}
                      onChange={(e) => setDelayMinutes(Number(e.target.value))}
                      className="w-24 bg-panel border border-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-primary focus:outline-none focus:border-cyan"
                    />
                    <span className="text-xs text-dim font-mono">min late</span>
                    <button
                      type="button"
                      onClick={addDelayInjection}
                      disabled={!activeVisitValue}
                      className="ml-auto px-3 py-1.5 rounded-lg bg-amber/15 border border-amber/40 text-amber hover:bg-amber/25 text-xs font-mono font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      + Stage Delay
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {delayInjections.length > 0 ? (
              <div className="space-y-1.5 pt-2 border-t border-border/60 max-h-28 overflow-y-auto">
                {delayInjections.map((d) => (
                  <div
                    key={`${d.train_id}-${d.station_id}`}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-panel border border-amber/30 text-[11px] font-mono"
                  >
                    <span className="text-primary">
                      {d.train_id} @ {d.station_id}:{" "}
                      <span className="text-amber font-semibold">+{d.extra_delay_minutes}m</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDelayInjections((prev) =>
                          prev.filter((x) => !(x.train_id === d.train_id && x.station_id === d.station_id))
                        )
                      }
                      className="text-dim hover:text-red cursor-pointer text-xs"
                      aria-label={`Remove delay for ${d.train_id}`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] font-mono text-dim pt-2 border-t border-border/50">
                No incoming delays staged yet.
              </div>
            )}
          </div>

          {/* 3. Extra / Emergency Train */}
          <div className="p-4 rounded-xl bg-deep/70 border border-border/90 flex flex-col justify-between gap-3">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-cyan/10 border border-cyan/30 text-cyan flex items-center justify-center text-[11px] font-mono font-bold">
                    3
                  </span>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-primary">
                    Special Train
                  </h4>
                </div>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                    extraVisits.length > 0
                      ? "bg-purple-500/15 border-purple-500/40 text-purple-300"
                      : "bg-panel border-border text-dim"
                  }`}
                >
                  {extraVisits.length} added
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <input
                  type="text"
                  value={extraTrainId}
                  onChange={(e) => setExtraTrainId(e.target.value)}
                  placeholder="Train ID"
                  className="bg-panel border border-border rounded-lg px-2.5 py-1.5 font-mono text-primary focus:outline-none focus:border-cyan"
                />
                <div className="flex items-center gap-1 bg-panel border border-border rounded-lg p-0.5">
                  {stations.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setExtraStation(s.id)}
                      className={`flex-1 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                        extraStation === s.id
                          ? "bg-cyan text-deep font-bold"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      {s.id}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={extraName}
                  onChange={(e) => setExtraName(e.target.value)}
                  placeholder="Train Name"
                  className="col-span-2 bg-panel border border-border rounded-lg px-2.5 py-1.5 text-primary focus:outline-none focus:border-cyan"
                />

                <div>
                  <span className="block text-[10px] font-mono text-dim mb-0.5">Arrival</span>
                  <input
                    type="time"
                    value={extraArr}
                    onChange={(e) => setExtraArr(e.target.value)}
                    className="w-full bg-panel border border-border rounded-lg px-2.5 py-1.5 font-mono text-primary focus:outline-none focus:border-cyan"
                  />
                </div>
                <div>
                  <span className="block text-[10px] font-mono text-dim mb-0.5">Departure</span>
                  <input
                    type="time"
                    value={extraDep}
                    onChange={(e) => setExtraDep(e.target.value)}
                    className="w-full bg-panel border border-border rounded-lg px-2.5 py-1.5 font-mono text-primary focus:outline-none focus:border-cyan"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-dim">Prio</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={extraPriority}
                    onChange={(e) => setExtraPriority(Number(e.target.value))}
                    className="w-full bg-panel border border-border rounded-lg px-2 py-1 font-mono text-primary focus:outline-none focus:border-cyan"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-dim">Pref PF</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={extraPref}
                    onChange={(e) => setExtraPref(Number(e.target.value))}
                    className="w-full bg-panel border border-border rounded-lg px-2 py-1 font-mono text-primary focus:outline-none focus:border-cyan"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={addExtraTrain}
                className="w-full py-1.5 rounded-lg bg-cyan/15 border border-cyan/40 text-cyan hover:bg-cyan/25 text-xs font-mono font-semibold cursor-pointer transition-colors"
              >
                + Add Special Train
              </button>
            </div>

            {extraVisits.length > 0 ? (
              <div className="space-y-1.5 pt-2 border-t border-border/60 max-h-24 overflow-y-auto">
                {extraVisits.map((ex, i) => (
                  <div
                    key={`${ex.train_id}-${i}`}
                    className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-panel border border-purple-500/30 text-[11px] font-mono"
                  >
                    <span className="truncate text-primary">
                      {ex.train_id} @ <strong className="text-cyan">{ex.station_id}</strong> ({ex.scheduled_arrival})
                    </span>
                    <button
                      type="button"
                      onClick={() => setExtraVisits((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-dim hover:text-red cursor-pointer ml-2"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] font-mono text-dim pt-2 border-t border-border/50">
                No special trains staged yet.
              </div>
            )}
          </div>
        </div>

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border/60">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={clearScenario}
              className="px-3.5 py-2 rounded-lg border border-border bg-deep text-secondary hover:text-primary hover:border-slate-600 text-xs font-medium cursor-pointer transition-colors"
            >
              Reset Scenario
            </button>
            {totalStagedChanges === 0 && (
              <span className="text-[11px] font-mono text-dim hidden sm:inline">
                Tip: Run baseline or stage a closure/delay to see route impact
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={running}
            onClick={() => runSimulation()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan hover:bg-cyan-glow text-deep font-semibold text-xs uppercase tracking-wider shadow-lg shadow-cyan/25 transition-all cursor-pointer disabled:opacity-50"
          >
            {running ? (
              <>
                <span className="w-3.5 h-3.5 rounded-full border-2 border-deep/30 border-t-deep animate-spin" />
                Simulating Corridor...
              </>
            ) : (
              <>
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                Run What-If Simulation ({algorithm.toUpperCase()})
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl border border-red/40 bg-red/10 text-xs text-red font-mono flex items-center gap-2">
            <span className="font-bold">ERROR:</span>
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Simulation Results */}
      {simResult && (
        <div className="space-y-5">
          {/* Baseline vs Simulated KPI Delta Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {(() => {
              const delayDiff =
                simResult.simulated_metrics.total_delay_minutes -
                simResult.baseline_metrics.total_delay_minutes;
              return (
                <div className="p-4 rounded-2xl border border-border bg-panel/80 shadow-md shadow-black/20">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-dim">
                      Simulated Delay
                    </span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                        delayDiff > 0
                          ? "bg-amber/10 border-amber/30 text-amber"
                          : "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                      }`}
                    >
                      {delayDiff >= 0 ? `+${delayDiff}m` : `${delayDiff}m`} vs base
                    </span>
                  </div>
                  <div className="font-mono text-2xl font-bold text-primary mt-2">
                    {simResult.simulated_metrics.total_delay_minutes}m
                  </div>
                  <div className="text-[11px] font-mono text-dim mt-1">
                    Baseline: {simResult.baseline_metrics.total_delay_minutes}m &middot; Max:{" "}
                    {simResult.simulated_metrics.max_delay_minutes}m
                  </div>
                </div>
              );
            })()}

            <div className="p-4 rounded-2xl border border-border bg-panel/80 shadow-md shadow-black/20">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-dim">
                  Impacted Trains
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan/10 border border-cyan/30 text-cyan">
                  {simResult.simulated_metrics.total_trains} total
                </span>
              </div>
              <div className="font-mono text-2xl font-bold text-cyan mt-2">
                {simResult.impacted_trains.length}
              </div>
              <div className="text-[11px] font-mono text-dim mt-1">
                Platform shifts or arrival changes
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-border bg-panel/80 shadow-md shadow-black/20">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-dim">
                  Simulated On-Time
                </span>
                <span className="text-[10px] font-mono text-dim">
                  Base: {simResult.baseline_metrics.on_time_pct}%
                </span>
              </div>
              <div className="font-mono text-2xl font-bold text-emerald-400 mt-2">
                {simResult.simulated_metrics.on_time_pct}%
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-deep overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan to-emerald-400 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, simResult.simulated_metrics.on_time_pct))}%` }}
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl border border-border bg-panel/80 shadow-md shadow-black/20">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-dim">
                  Simulated Conflicts
                </span>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                    simResult.simulated_metrics.conflict_count === 0
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                      : "bg-red/10 border-red/30 text-red"
                  }`}
                >
                  {simResult.simulated_metrics.conflict_count === 0 ? "CLEAR" : "ALERT"}
                </span>
              </div>
              <div
                className={`font-mono text-2xl font-bold mt-2 ${
                  simResult.simulated_metrics.conflict_count === 0 ? "text-emerald-400" : "text-red"
                }`}
              >
                {simResult.simulated_metrics.conflict_count}
              </div>
              <div className="text-[11px] font-mono text-dim mt-1">
                Baseline: {simResult.baseline_metrics.conflict_count} conflicts
              </div>
            </div>
          </div>

          {/* Greedy vs ILP Comparison Under Disruption */}
          <div className="rounded-2xl border border-border bg-panel/75 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">
                Solver Recovery Comparison Under This Disruption
              </h3>
              {bestAlgorithm && (
                <span className="text-[11px] font-mono text-emerald-400">
                  Best recovery: <strong className="uppercase">{bestAlgorithm}</strong>
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {simResult.comparison.map((m) => {
                const isWinner = bestAlgorithm === m.algorithm;
                const isActive = simResult.algorithm === m.algorithm;
                return (
                  <div
                    key={m.algorithm}
                    className={`p-4 rounded-xl border transition-all ${
                      isWinner
                        ? "bg-deep/90 border-emerald-500/40 shadow-sm shadow-emerald-500/10"
                        : "bg-deep/60 border-border"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-primary uppercase">
                          {m.algorithm}
                        </span>
                        {isActive && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan/15 border border-cyan/30 text-cyan">
                            ACTIVE
                          </span>
                        )}
                        {isWinner && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                            OPTIMAL
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-dim">
                        Solve: {m.solve_time_ms} ms
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-xs font-mono">
                      <div className="p-2 rounded-lg bg-panel/70 border border-border/60">
                        <span className="text-dim block text-[10px]">DELAY</span>
                        <span className="text-amber font-bold">{m.total_delay_minutes}m</span>
                      </div>
                      <div className="p-2 rounded-lg bg-panel/70 border border-border/60">
                        <span className="text-dim block text-[10px]">WEIGHTED</span>
                        <span className="text-cyan font-bold">{m.weighted_delay}</span>
                      </div>
                      <div className="p-2 rounded-lg bg-panel/70 border border-border/60">
                        <span className="text-dim block text-[10px]">ON-TIME</span>
                        <span className="text-emerald-400 font-bold">{m.on_time_pct}%</span>
                      </div>
                      <div className="p-2 rounded-lg bg-panel/70 border border-border/60">
                        <span className="text-dim block text-[10px]">CONFLICTS</span>
                        <span
                          className={`font-bold ${
                            m.conflict_count === 0 ? "text-emerald-400" : "text-red"
                          }`}
                        >
                          {m.conflict_count}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Unresolved Conflicts Alert (if any) */}
          {simResult.conflicts.length > 0 && (
            <div className="rounded-2xl border border-red/40 bg-red/10 p-4 space-y-2">
              <div className="text-xs font-mono font-semibold uppercase tracking-wider text-red">
                Remaining Conflicts Under Scenario ({simResult.conflicts.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {simResult.conflicts.map((c, idx) => (
                  <div
                    key={`${c.station_id}-${idx}`}
                    className="p-2.5 rounded-lg bg-deep/80 border border-red/30 text-xs font-mono"
                  >
                    <div className="flex items-center justify-between text-red font-semibold">
                      <span>
                        {c.station_id} {c.platform ? `· PF ${c.platform}` : ""}
                      </span>
                      <span className="uppercase text-[10px]">{c.severity}</span>
                    </div>
                    <div className="text-[11px] text-secondary mt-1">{c.root_cause}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Impacted Trains Diff Table */}
          <div className="rounded-2xl border border-border bg-panel/80 overflow-hidden shadow-lg shadow-black/20">
            <div className="px-5 py-3.5 border-b border-border bg-panel-alt/50 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-primary">
                  Impacted Trains &amp; Cascading Changes
                </h3>
                <p className="text-[11px] text-dim">
                  Click any row to highlight the train and its station on the corridor route map
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: `All (${simResult.impacted_trains.length})` },
                    { id: "shifted", label: "Platform Shifts" },
                    { id: "delayed", label: "Delayed" },
                    { id: "special", label: "Special" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setImpactFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                      impactFilter === tab.id
                        ? "bg-cyan/15 border-cyan/40 text-cyan font-semibold"
                        : "bg-deep border-border text-secondary hover:text-primary"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-panel-alt/30 text-[10px] uppercase tracking-wider text-dim">
                    <th className="px-4 py-2.5">Train</th>
                    <th className="px-4 py-2.5">Station</th>
                    <th className="px-4 py-2.5">Platform Shift</th>
                    <th className="px-4 py-2.5">Arrival Shift</th>
                    <th className="px-4 py-2.5">Delay Delta</th>
                    <th className="px-4 py-2.5">Resolution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredImpacted.length > 0 ? (
                    filteredImpacted.map((item, idx) => {
                      const rowKey = `${item.train_id}|${item.station_id}`;
                      const isRowSelected = selectedTrainKey === rowKey;
                      return (
                        <tr
                          key={`${rowKey}-${idx}`}
                          onClick={() => {
                            setSelectedTrainKey(isRowSelected ? null : rowKey);
                            setSelectedStationId(item.station_id);
                          }}
                          className={`cursor-pointer transition-colors ${
                            isRowSelected
                              ? "bg-cyan/10 hover:bg-cyan/15"
                              : "hover:bg-slate-800/40"
                          }`}
                        >
                          <td className="px-4 py-3">
                            <div className="font-mono font-semibold text-primary flex items-center gap-1.5">
                              <span>{item.train_id}</span>
                              {item.is_extra_train && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 border border-purple-500/30 text-purple-300">
                                  SPECIAL
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-secondary">{item.name}</div>
                          </td>
                          <td className="px-4 py-3 font-mono">
                            <span className="px-2 py-0.5 rounded bg-deep border border-border text-secondary">
                              {item.station_id}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono">
                            {item.baseline_platform ? (
                              <span>
                                PF {item.baseline_platform} &rarr;{" "}
                                <span className="text-cyan font-bold">PF {item.simulated_platform}</span>
                              </span>
                            ) : (
                              <span className="text-cyan font-bold">PF {item.simulated_platform}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono">
                            {item.baseline_arrival ? (
                              <span>
                                {item.baseline_arrival} &rarr;{" "}
                                <span className="text-primary font-semibold">{item.simulated_arrival}</span>
                              </span>
                            ) : (
                              <span>{item.simulated_arrival}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono">
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                item.delay_delta > 0
                                  ? "bg-amber/10 border-amber/30 text-amber"
                                  : "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                              }`}
                            >
                              {item.delay_delta >= 0 ? `+${item.delay_delta}m` : `${item.delay_delta}m`}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-secondary max-w-xs">{item.reason}</td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-dim font-mono">
                        {simResult.impacted_trains.length === 0
                          ? "No trains changed platform or arrival time under this scenario."
                          : "No impacted trains match the selected filter."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
