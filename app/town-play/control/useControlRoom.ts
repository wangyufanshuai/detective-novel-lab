"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ControlError, type AdvanceMinutes, type ControlObservation, type ControlSource, type ResidentDossier } from "./control-types";
import { createServerSource, type MockAnswer } from "./control-source";
import type { ContractIssue } from "./control-contract";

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

type Flags = { fixture: boolean; debug: boolean; askBudget?: number; mockAnswer?: MockAnswer };
const MOCK_ANSWERS: MockAnswer[] = ["offline", "leakage", "truth", "fabrication"];

function readFlags(): Flags {
  const params = new URLSearchParams(window.location.search);
  const budget = Number(params.get("askBudget"));
  const mock = params.get("mockAnswer") as MockAnswer | null;
  return {
    fixture: params.get("fixture") === "1", debug: params.get("debug") === "1",
    askBudget: Number.isFinite(budget) && budget > 0 ? budget : undefined,
    // Referee hooks for development and tests only; the backend rejects them in production too.
    mockAnswer: process.env.NODE_ENV !== "production" && mock && MOCK_ANSWERS.includes(mock) ? mock : undefined
  };
}

async function pickSource(flags: Flags, report: (issues: ContractIssue[]) => void): Promise<ControlSource> {
  if (process.env.NODE_ENV === "production") return createServerSource();
  // Development and test builds check every response against control-types.ts.
  const { withContractCheck } = await import("./control-contract");
  if (flags.fixture) {
    const { createFixtureSource } = await import("./control-fixture");
    return withContractCheck(createFixtureSource({ askBudget: flags.askBudget }), report);
  }
  return withContractCheck(createServerSource({ mockAnswer: flags.mockAnswer }), report);
}

export function useControlRoom() {
  const source = useRef<ControlSource | null>(null), busyRef = useRef(false), dossierSeq = useRef(0);
  const [flags, setFlags] = useState<Flags>({ fixture: false, debug: false });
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
      source.current = created;
      const first = await created.observe();
      if (live) setView(first);
    }).catch(caught => { if (live) fail(caught); });
    return () => { live = false; };
  }, [fail, reportContract]);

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
    try { setView(await source.current.advance(minutes)); }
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

  return {
    view, flags, sourceKind: source.current?.kind ?? null,
    selected, select, dossier,
    playing, setPlaying, speed, setSpeed, busy, step: () => advance(15), advance,
    ask, asking, error, clearError: () => setError(null), contract
  };
}

export type ControlRoomState = ReturnType<typeof useControlRoom>;
