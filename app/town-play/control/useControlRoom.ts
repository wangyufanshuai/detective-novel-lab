"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ControlError, type AdvanceMinutes, type CauseChain, type ControlObservation, type ControlSource, type ResidentDossier } from "./control-types";
import { createServerSource, type MockAnswer } from "./control-source";
import type { ContractIssue } from "./control-contract";
import type { ControlReplay, ReplaySource } from "./control-replay";

export type Speed = 1 | 4 | 16;
export const SPEED_MINUTES: Record<Speed, AdvanceMinutes> = { 1: 15, 4: 60, 16: 240 };
const PLAY_INTERVAL_MS = 1200;
const STEPS: AdvanceMinutes[] = [240, 60, 15];

/** Minutes left before the simulation window closes, or null when the view has no end. */
export function minutesLeft(view: ControlObservation | null) {
  const end = view?.clock.endsAt;
  if (!view || !end) return null;
  const at = (day: number, time: string) => { const [h, m] = time.split(":").map(Number); return (day - 1) * 1440 + h * 60 + m; };
  return at(end.day, end.time) - at(view.clock.day, view.clock.time);
}

/** The backend refuses a step that would cross the deadline, so near the end take the largest step that fits. */
function fitStep(minutes: AdvanceMinutes, left: number | null): AdvanceMinutes | null {
  if (left === null) return minutes;
  return STEPS.find(step => step <= minutes && step <= left) ?? null;
}

type Flags = { fixture: boolean; debug: boolean; askBudget?: number; mockAnswer?: MockAnswer; runtime: "live" | "static"; replayUrl?: string; recordServer: boolean };
const MOCK_ANSWERS: MockAnswer[] = ["offline", "leakage", "truth", "fabrication"];

function readFlags(): Flags {
  const params = new URLSearchParams(window.location.search);
  const budget = Number(params.get("askBudget"));
  const mock = params.get("mockAnswer") as MockAnswer | null;
  const replay = params.get("replay");
  return {
    runtime: params.get("runtime") === "static" ? "static" : "live",
    // Same-origin paths only: a replay is fetched by the page, never from a host a link chose.
    replayUrl: replay && replay.startsWith("/") && !replay.startsWith("//") ? replay : undefined,
    fixture: params.get("fixture") === "1", debug: params.get("debug") === "1",
    // Development only: record the static replay from this visitor's own server session (it runs the session to its end).
    recordServer: process.env.NODE_ENV !== "production" && params.get("record") === "server",
    askBudget: Number.isFinite(budget) && budget > 0 ? budget : undefined,
    // Referee hooks for development and tests only; the backend rejects them in production too.
    mockAnswer: process.env.NODE_ENV !== "production" && mock && MOCK_ANSWERS.includes(mock) ? mock : undefined
  };
}

async function loadReplaySource(replay: unknown, report: (issues: ContractIssue[]) => void): Promise<ControlSource> {
  const { createReplaySource, readReplay } = await import("./control-replay");
  const source = createReplaySource(readReplay(replay));
  if (process.env.NODE_ENV === "production") return source;
  const { withContractCheck } = await import("./control-contract");
  return withContractCheck(source, report);
}

let serverRecording: Promise<ControlReplay> | null = null;

/** Static runtime: a replay file from `?replay=/path.json`, or in development a run of the fixture recorded on the spot. */
async function pickReplay(flags: Flags, report: (issues: ContractIssue[]) => void): Promise<ControlSource> {
  if (flags.replayUrl) {
    const response = await fetch(flags.replayUrl, { cache: "no-store" }).catch(() => null);
    if (!response?.ok) throw new ControlError("REPLAY_MISSING", "找不到这份回放文件。");
    return loadReplaySource(await response.json().catch(() => null), report);
  }
  // Written as a branch, not an early return, so production builds drop the fixture import entirely.
  if (process.env.NODE_ENV !== "production") {
    const { recordReplay } = await import("./control-replay");
    if (flags.recordServer) {
      // One recording per page: development mounts the room twice, and two recorders would race on one session.
      serverRecording ??= checkedServerSource(flags, report).then(source => recordReplay(source)).finally(() => { serverRecording = null; });
      return loadReplaySource(await serverRecording, report);
    }
    const { createFixtureSource } = await import("./control-fixture");
    return loadReplaySource(await recordReplay(createFixtureSource({ persist: false, latencyMs: 0 })), report);
  }
  throw new ControlError("REPLAY_MISSING", "静态回放需要一份回放文件（?replay=/路径.json）。");
}

/** Development: the real backend, with raw responses checked against Codex's wire format and reshaped ones against control-types.ts. */
async function checkedServerSource(flags: Flags, report: (issues: ContractIssue[]) => void): Promise<ControlSource> {
  const { checkWire, withContractCheck } = await import("./control-contract");
  const inspect = (kind: "observation" | "dossier" | "causal", at: string, raw: unknown) => {
    const issues = checkWire(kind, raw).map(issue => ({ ...issue, at: `wire ${at}` }));
    const errors = issues.filter(issue => issue.severity === "error");
    if (errors.length) console.error(`[control-contract] wire ${at}: ${errors.length} error(s)`, issues);
    report(issues);
  };
  return withContractCheck(createServerSource({ mockAnswer: flags.mockAnswer, inspect }), report);
}

async function pickSource(flags: Flags, report: (issues: ContractIssue[]) => void): Promise<ControlSource> {
  if (flags.runtime === "static") return pickReplay(flags, report);
  if (process.env.NODE_ENV === "production") return createServerSource();
  // Development and test builds check every response against control-types.ts.
  const { withContractCheck } = await import("./control-contract");
  if (flags.fixture) {
    const { createFixtureSource } = await import("./control-fixture");
    return withContractCheck(createFixtureSource({ askBudget: flags.askBudget }), report);
  }
  return checkedServerSource(flags, report);
}

export function useControlRoom() {
  const source = useRef<ControlSource | null>(null), busyRef = useRef(false), dossierSeq = useRef(0);
  const [flags, setFlags] = useState<Flags>({ fixture: false, debug: false, runtime: "live", recordServer: false });
  const [frame, setFrame] = useState<{ index: number; count: number } | null>(null);
  const [view, setView] = useState<ControlObservation | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dossier, setDossier] = useState<ResidentDossier | null>(null);
  const [playing, setPlaying] = useState(false), [speed, setSpeed] = useState<Speed>(1);
  const [busy, setBusy] = useState(false), [asking, setAsking] = useState(false);
  const [error, setError] = useState<ControlError | null>(null);
  const [contract, setContract] = useState<{ checked: number; errors: ContractIssue[] }>({ checked: 0, errors: [] });
  const reportContract = useCallback((issues: ContractIssue[]) => {
    const errors = issues.filter(issue => issue.severity === "error");
    setContract(previous => ({ checked: previous.checked + 1, errors: errors.length ? [...previous.errors, ...errors].slice(-50) : previous.errors }));
  }, []);

  const fail = useCallback((caught: unknown) => {
    setError(caught instanceof ControlError ? caught : new ControlError("UNKNOWN", "出了点岔子。"));
    setPlaying(false);
  }, []);

  useEffect(() => {
    const next = readFlags(); setFlags(next);
    let live = true;
    pickSource(next, reportContract).then(async created => {
      if (!live) return;
      source.current = created;
      const first = await created.observe();
      if (live) { setView(first); syncFrame(); }
    }).catch(caught => { if (live) fail(caught); });
    return () => { live = false; };
  }, [fail, reportContract]);

  const replaySource = () => source.current?.kind === "replay" ? source.current as ReplaySource : null;
  function syncFrame() {
    const replay = replaySource();
    setFrame(replay ? { index: replay.frameIndex(), count: replay.frameCount } : null);
  }

  const refreshDossier = useCallback(async (residentId: string | null) => {
    const seq = ++dossierSeq.current;
    if (!residentId || !source.current) { setDossier(null); return; }
    try { const next = await source.current.dossier(residentId); if (seq === dossierSeq.current) setDossier(next); } catch (caught) { fail(caught); }
  }, [fail]);

  const viewRef = useRef<ControlObservation | null>(null);
  useEffect(() => { viewRef.current = view; }, [view]);

  const advance = useCallback(async (requested: AdvanceMinutes) => {
    if (!source.current || busyRef.current) return;
    const minutes = fitStep(requested, minutesLeft(viewRef.current));
    if (minutes === null) { setPlaying(false); setError(new ControlError("DAY_COMPLETE", "河湾的模拟日程已经结束。")); return; }
    busyRef.current = true; setBusy(true); setError(null);
    try { setView(await source.current.advance(minutes)); syncFrame(); }
    catch (caught) { fail(caught); }
    finally { busyRef.current = false; setBusy(false); }
  }, [fail]);

  // Refresh the open dossier after time moves so memories stay current.
  const tick = view?.clock.tick;
  useEffect(() => { if (selected) void refreshDossier(selected); }, [tick, selected, refreshDossier]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => { void advance(SPEED_MINUTES[speed]); }, PLAY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [playing, speed, advance]);

  const select = useCallback((residentId: string | null) => { setSelected(residentId); if (!residentId) { dossierSeq.current++; setDossier(null); } }, []);

  const ask = useCallback(async (residentId: string, question: string) => {
    if (!source.current) return false;
    // Asking opens that resident's dossier; the answer lands in their thread.
    setSelected(residentId); setAsking(true); setError(null);
    try {
      const result = await source.current.ask(residentId, question);
      dossierSeq.current++;
      setView(result.observation); setDossier(result.dossier);
      return true;
    } catch (caught) { fail(caught); return false; }
    finally { setAsking(false); }
  }, [fail]);

  const seek = useCallback(async (index: number) => {
    const replay = replaySource();
    if (!replay) return;
    setPlaying(false); setError(null);
    try { setView(await replay.seek(index)); syncFrame(); } catch (caught) { fail(caught); }
  }, [fail]);

  const cause = useCallback(async (eventId: string): Promise<CauseChain | null> => {
    if (!source.current?.cause) return null;
    try { return await source.current.cause(eventId); } catch (caught) { fail(caught); return null; }
  }, [fail]);

  /** Swap in a replay file the observer picked; a bad file leaves the current view alone. */
  const loadReplay = useCallback(async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const next = await loadReplaySource(parsed, reportContract);
      source.current = next; setPlaying(false); setError(null);
      setView(await next.observe()); syncFrame();
    } catch (caught) {
      fail(caught instanceof ControlError ? caught : new ControlError("REPLAY_BAD", "读不了这个文件，它不是 JSON。"));
    }
  }, [fail, reportContract]);

  const downloadReplay = useCallback(async () => {
    const replay = replaySource();
    if (!replay) return;
    const { downloadReplay: save } = await import("./control-replay");
    save((replay as ReplaySource & { replay: ControlReplay }).replay);
  }, []);

  return {
    view, flags, sourceKind: source.current?.kind ?? null,
    frame, seek, cause, loadReplay, downloadReplay,
    selected, select, dossier,
    playing, setPlaying, speed, setSpeed, busy, step: () => advance(15), advance,
    ask, asking, error, clearError: () => setError(null), contract
  };
}

export type ControlRoomState = ReturnType<typeof useControlRoom>;
