/** Static replay (`/town-play/control?runtime=static`): a recorded run played back
 * without a backend. Draft format `control-replay.v0`, made by recording a source
 * hour by hour. Codex's M2-a replay export carries the full ledger instead; once
 * it lands, an adapter turns that export into these frames. Public fields only. */
import {
  ControlError, type AdvanceMinutes, type CauseChain, type ControlObservation, type ControlSource, type ResidentDossier
} from "./control-types";

export type ReplayFrame = { observation: ControlObservation; dossiers: Record<string, ResidentDossier> };
export type ControlReplay = {
  schema: "control-replay.v0";
  recordedFrom: "fixture" | "server";
  stepMinutes: AdvanceMinutes;
  frames: ReplayFrame[];
  causes: Record<string, CauseChain>;
};

export interface ReplaySource extends ControlSource {
  kind: "replay";
  frameCount: number;
  frameIndex(): number;
  seek(index: number): Promise<ControlObservation>;
  replay: ControlReplay;
}

/** Plays a source forward to its deadline, keeping every frame, every dossier and the cause chain of every event that has one. */
export async function recordReplay(source: ControlSource, options: { stepMinutes?: AdvanceMinutes; maxFrames?: number; onFrame?: (count: number) => void } = {}): Promise<ControlReplay> {
  const stepMinutes = options.stepMinutes ?? 60, maxFrames = options.maxFrames ?? 200;
  const frames: ReplayFrame[] = [], causes: ControlReplay["causes"] = {};
  const capture = async (observation: ControlObservation) => {
    const dossiers: ReplayFrame["dossiers"] = {};
    for (const resident of observation.residents) dossiers[resident.id] = await source.dossier(resident.id);
    if (source.cause) for (const event of observation.events) {
      if (!event.decisionId || causes[event.id]) continue;
      try { causes[event.id] = await source.cause(event.id); } catch { /* no chain for this one */ }
    }
    frames.push({ observation, dossiers });
    options.onFrame?.(frames.length);
  };
  // The backend refuses a step past the deadline, so the last one shrinks to fit.
  const minutesLeft = ({ clock }: ControlObservation) => {
    if (!clock.endsAt) return Infinity;
    const at = (day: number, time: string) => { const [h, m] = time.split(":").map(Number); return (day - 1) * 1440 + h * 60 + m; };
    return at(clock.endsAt.day, clock.endsAt.time) - at(clock.day, clock.time);
  };
  await capture(await source.observe());
  while (frames.length < maxFrames) {
    const left = minutesLeft(frames[frames.length - 1].observation);
    const step = ([stepMinutes, 60, 15] as AdvanceMinutes[]).find(minutes => minutes <= stepMinutes && minutes <= left);
    if (!step) break;
    try { await capture(await source.advance(step)); }
    catch (error) {
      if (error instanceof ControlError && error.code === "DAY_COMPLETE") break;
      throw error;
    }
  }
  return { schema: "control-replay.v0", recordedFrom: source.kind === "server" ? "server" : "fixture", stepMinutes, frames, causes };
}

/** A shallow shape check of a replay file someone loads; the contract check then covers each frame. */
export function readReplay(value: unknown): ControlReplay {
  const replay = value as Partial<ControlReplay> | null;
  if (!replay || replay.schema !== "control-replay.v0") throw new ControlError("REPLAY_BAD", "这不是河湾的回放文件（schema 应为 control-replay.v0）。");
  if (!Array.isArray(replay.frames) || replay.frames.length === 0) throw new ControlError("REPLAY_BAD", "回放文件里没有任何画面。");
  if (![15, 60, 240].includes(replay.stepMinutes as number)) throw new ControlError("REPLAY_BAD", "回放文件的步长不对。");
  return { ...replay, causes: replay.causes ?? {} } as ControlReplay;
}

export function createReplaySource(replay: ControlReplay): ReplaySource {
  let index = 0;
  const frame = () => replay.frames[index];
  const settle = <T,>(value: T) => Promise.resolve(value);
  return {
    kind: "replay", replay, frameCount: replay.frames.length,
    frameIndex: () => index,
    async observe() { return settle(frame().observation); },
    async advance(minutes: AdvanceMinutes) {
      if (index >= replay.frames.length - 1) throw new ControlError("DAY_COMPLETE", "回放已经放完了。");
      index = Math.min(replay.frames.length - 1, index + Math.max(1, Math.round(minutes / replay.stepMinutes)));
      return settle(frame().observation);
    },
    async seek(target: number) {
      index = Math.max(0, Math.min(replay.frames.length - 1, Math.round(target)));
      return settle(frame().observation);
    },
    async dossier(residentId: string) {
      const dossier = frame().dossiers[residentId];
      if (!dossier) throw new ControlError("RESIDENT_UNKNOWN", "这一刻的回放里没有这个人的卷宗。");
      return settle(dossier);
    },
    async ask() { throw new ControlError("REPLAY_READONLY", "回放只能看，不能提问。"); },
    async cause(eventId: string) {
      const chain = replay.causes[eventId];
      if (!chain) throw new ControlError("CAUSE_MISSING", "这件事在回放里没有记下因果。");
      return settle(chain);
    }
  };
}

export function downloadReplay(replay: ControlReplay) {
  const blob = new Blob([JSON.stringify(replay)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const last = replay.frames[replay.frames.length - 1].observation.clock;
  link.href = url; link.download = `riverbend-replay-day${last.day}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
