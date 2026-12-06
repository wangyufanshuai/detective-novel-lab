"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ControlError, type AdvanceMinutes, type ControlObservation, type ControlSource, type ResidentDossier } from "./control-types";
import { createServerSource } from "./control-source";

export type Speed = 1 | 4 | 16;
export const SPEED_MINUTES: Record<Speed, AdvanceMinutes> = { 1: 15, 4: 60, 16: 240 };
const PLAY_INTERVAL_MS = 1200;

type Flags = { fixture: boolean; debug: boolean; askBudget?: number };

function readFlags(): Flags {
  const params = new URLSearchParams(window.location.search);
  const budget = Number(params.get("askBudget"));
  return { fixture: params.get("fixture") === "1", debug: params.get("debug") === "1", askBudget: Number.isFinite(budget) && budget > 0 ? budget : undefined };
}

async function pickSource(flags: Flags): Promise<ControlSource> {
  if (flags.fixture && process.env.NODE_ENV !== "production") {
    const { createFixtureSource } = await import("./control-fixture");
    return createFixtureSource({ askBudget: flags.askBudget });
  }
  return createServerSource();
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

  const fail = useCallback((caught: unknown) => {
    setError(caught instanceof ControlError ? caught : new ControlError("UNKNOWN", "出了点岔子。"));
    setPlaying(false);
  }, []);

  useEffect(() => {
    const next = readFlags(); setFlags(next);
    let live = true;
    pickSource(next).then(async created => {
      source.current = created;
      const first = await created.observe();
      if (live) setView(first);
    }).catch(caught => { if (live) fail(caught); });
    return () => { live = false; };
  }, [fail]);

  const refreshDossier = useCallback(async (residentId: string | null) => {
    const seq = ++dossierSeq.current;
    if (!residentId || !source.current) { setDossier(null); return; }
    try { const next = await source.current.dossier(residentId); if (seq === dossierSeq.current) setDossier(next); } catch (caught) { fail(caught); }
  }, [fail]);

  const advance = useCallback(async (minutes: AdvanceMinutes) => {
    if (!source.current || busyRef.current) return;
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
    ask, asking, error, clearError: () => setError(null)
  };
}

export type ControlRoomState = ReturnType<typeof useControlRoom>;
