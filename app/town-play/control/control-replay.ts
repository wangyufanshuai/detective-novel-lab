/** Static replay (`/town-play/control?runtime=static`): a recorded run played back
 * without a backend. Draft format `control-replay.v0`, made by recording a source
 * hour by hour. Codex's M2-a replay export carries the full ledger instead; once
 * it lands, an adapter turns that export into these frames. Public fields only. */
import {
  ControlError, type AdvanceMinutes, type CauseChain, type ControlEvent, type ControlObservation, type ControlSource, type ResidentDossier, type ResidentNeeds
} from "./control-types";

export type ReplayFrame = { observation: ControlObservation; dossiers: Record<string, ResidentDossier> };
export type ControlReplay = {
  schema: "control-replay.v0";
  recordedFrom: "fixture" | "server";
  stepMinutes: AdvanceMinutes;
  frames: ReplayFrame[];
  causes: Record<string, CauseChain>;
};

type M2aReplayExport = {
  schema: "m2a-replay.v1";
  seed: string;
  worldId: string;
  residents: Array<{ id: string; name: string; role: string }>;
  places: Array<{ id: string; name: string; kind: string; x: number; y: number }>;
  initialState: { items: ResidentWorldSnapshot["items"]; money: Record<string, number>; debts: ResidentWorldSnapshot["debts"]; needs: Record<string, { hunger: number; energy: number; loneliness: number; money?: number; moneyPressure?: number }>; emotions: Record<string, { value: number; causeEventId?: string | null; reasonEventId?: string | null }>; currentDay: number; currentTime: string };
  events: Array<{ id: string; day: number; time: string; actorIds: string[]; locationId: string; summary: string; actionKind: string; params: Record<string, unknown>; decisionId: string; changesWorld: boolean; refusal?: { reason: string; byNpcId?: string }; stateDeltas: Array<{ path: string; after: unknown }> }>;
};
type ResidentWorldSnapshot = { items: Array<{ id: string; kind: string; label: string; ownerId: string | null; holderId: string | null; locationId: string | null }>; debts: Array<{ id: string; lenderId: string; borrowerId: string; amount: number; remaining: number; dueDay: number; sourceEventId?: string | null }>; needs: ResidentNeeds };

function replayFromM2a(value: M2aReplayExport): ControlReplay {
  const state = {
    items: structuredClone(value.initialState.items), money: { ...value.initialState.money }, debts: structuredClone(value.initialState.debts),
    needs: Object.fromEntries(Object.entries(value.initialState.needs).map(([id, needs]) => [id, { hunger: needs.hunger, energy: needs.energy, loneliness: needs.loneliness, money: needs.money ?? needs.moneyPressure ?? 0 }])),
    emotions: Object.fromEntries(Object.entries(value.initialState.emotions).map(([id, emotion]) => [id, { value: emotion.value, causeEventId: emotion.causeEventId ?? emotion.reasonEventId ?? null }])), day: value.initialState.currentDay, time: value.initialState.currentTime
  };
  const residents = value.residents.map((resident, index) => ({ id: resident.id, name: resident.name, role: resident.role, placeId: value.places[index % Math.max(1, value.places.length)]?.id ?? null, x: value.places[index % Math.max(1, value.places.length)]?.x ?? 0, y: value.places[index % Math.max(1, value.places.length)]?.y ?? 0, activity: "按账本回放" }));
  const places = value.places.map(place => ({ id: place.id, name: place.name, kind: (["work", "public", "home"] as const).includes(place.kind as never) ? place.kind as "work" | "public" | "home" : "public", x: place.x, y: place.y }));
  const frames: ReplayFrame[] = [];
  const causes: Record<string, CauseChain> = {};
  const makeFrame = (events: ControlEvent[], day: number, time: string): ReplayFrame => {
    const dossiers: Record<string, ResidentDossier> = {};
    for (const resident of value.residents) dossiers[resident.id] = {
      schema: "control-dossier.v1", residentId: resident.id, publicBio: `${resident.name}是河湾的${resident.role}。`, memories: [], relations: [], asks: [],
      world: { money: state.money[resident.id] ?? 0, items: state.items.filter(item => item.ownerId === resident.id || item.holderId === resident.id).map(item => ({ id: item.id, label: item.label, ownerId: item.ownerId ?? resident.id })), debts: state.debts.filter(debt => debt.lenderId === resident.id || debt.borrowerId === resident.id), needs: state.needs[resident.id] ?? { hunger: 0, energy: 0, loneliness: 0, money: 0 }, mood: { valence: state.emotions[resident.id]?.value ?? 0, causeEventId: state.emotions[resident.id]?.causeEventId ?? null }, lastDecision: null }
    };
    return { observation: { schema: "control-observation.v1", sessionRevision: frames.length, worldRevision: frames.length, clock: { day, time, tick: frames.length, tickMinutes: 15, endsAt: { day: 4, time: "08:00" } }, places, residents, events: events.slice(-80).reverse(), askBudget: { remaining: 0, resetsAt: null } }, dossiers };
  };
  frames.push(makeFrame([], state.day, state.time));
  for (const event of value.events) {
    for (const delta of event.stateDeltas) {
      const parts = delta.path.split(".");
      if (parts[0] === "money") state.money[parts[1]] = Number(delta.after);
      else if (parts[0] === "needs") (state.needs[parts[1]] ??= { hunger: 0, energy: 0, loneliness: 0, money: 0 })[parts[2] as keyof ResidentNeeds] = Number(delta.after);
      else if (parts[0] === "emotions") state.emotions[parts[1]] = { ...state.emotions[parts[1]], value: Number(delta.after) };
      else if (parts[0] === "debts") { const debt = state.debts.find(item => item.id === parts[1]); if (debt) debt.remaining = Number(delta.after); }
      else if (parts[0] === "items") { const item = state.items.find(item => item.id === parts[1]); if (item) item.ownerId = delta.after as string | null; }
      else if (parts[0] === "clock") { state.day = Number(delta.after); state.time = String(delta.after); }
    }
    state.day = event.day; state.time = event.time;
    const controlEvent: ControlEvent = { id: event.id, day: event.day, time: event.time, placeId: event.locationId, actorIds: event.actorIds, summary: event.summary, changesWorld: event.changesWorld, decisionId: event.decisionId, ...(event.refusal ? { refusal: event.refusal } : {}), params: event.params };
    const previous = frames.at(-1)!.observation.events.map(item => item);
    const frame = makeFrame([...previous, controlEvent], state.day, state.time);
    frames.push(frame);
    causes[event.id] = { schema: "control-cause.v0", eventId: event.id, links: [{ event: controlEvent, decisions: [], context: null }] };
  }
  return { schema: "control-replay.v0", recordedFrom: "server", stepMinutes: 15, frames, causes };
}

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
  if (isM2aReplay(value)) return replayFromM2a(value);
  const replay = value as Partial<ControlReplay> | null;
  if (!replay || replay.schema !== "control-replay.v0") throw new ControlError("REPLAY_BAD", "这不是河湾的回放文件（schema 应为 control-replay.v0）。");
  if (!Array.isArray(replay.frames) || replay.frames.length === 0) throw new ControlError("REPLAY_BAD", "回放文件里没有任何画面。");
  if (![15, 60, 240].includes(replay.stepMinutes as number)) throw new ControlError("REPLAY_BAD", "回放文件的步长不对。");
  return { ...replay, causes: replay.causes ?? {} } as ControlReplay;
}

function isM2aReplay(value: unknown): value is M2aReplayExport {
  return Boolean(value && typeof value === "object" && (value as { schema?: unknown }).schema === "m2a-replay.v1");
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
