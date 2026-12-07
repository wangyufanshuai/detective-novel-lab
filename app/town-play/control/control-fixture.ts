/** DEV/TEST ONLY fake control-room backend. Loaded through a dynamic import that
 * production builds compile away. Public fields only: names, roles, daily
 * routines, relations and place coordinates — no secrets, no case facts. */
import {
  ControlError, type AdvanceMinutes, type AskRecord, type ControlEvent, type ControlObservation,
  type ControlPlace, type ControlResident, type ControlSource, type ResidentDossier
} from "./control-types";
import { causeChain, freshWorld, residentWorld, stepWorld, type Presence, type WorldState } from "./control-fixture-world";

const PLACES: ControlPlace[] = [
  { id: "town-square", name: "河湾广场", kind: "public", x: 0, y: -7 },
  { id: "cafe", name: "河湾咖啡馆", kind: "work", x: -10, y: 5 },
  { id: "books", name: "旧书店", kind: "work", x: .3, y: 6.7 },
  { id: "police", name: "警务所", kind: "work", x: 12, y: 6.25 },
  { id: "station", name: "河湾车站", kind: "public", x: -26, y: 10.5 },
  { id: "post", name: "邮局", kind: "work", x: 25.8, y: 8.1 },
  { id: "inn", name: "桥畔旅馆", kind: "public", x: -25, y: -9 },
  { id: "house-east", name: "河畔民居", kind: "home", x: 26, y: -3.9 },
  { id: "house-north-a", name: "书店后巷住宅", kind: "home", x: -12, y: 23 },
  { id: "house-north-b", name: "广场后巷住宅", kind: "home", x: -3, y: 23.3 },
  { id: "house-north-c", name: "邮局后巷住宅", kind: "home", x: 11.3, y: 23.8 }
];

type Routine = { id: string; name: string; role: string; home: string; work: string; noon: string; afternoon: string; bio: string; relations: Record<string, string> };
const RESIDENTS: Routine[] = [
  { id: "rb-song-tang", name: "宋棠", role: "咖啡馆店主", home: "house-north-a", work: "cafe", noon: "cafe", afternoon: "post", bio: "河湾咖啡馆的店主，早班最先开门。", relations: { "rb-zhou-yan": "friend", "rb-jiang-zhi": "friend", "rb-bai-lu": "friend" } },
  { id: "rb-zhou-yan", name: "周砚", role: "投递员", home: "house-north-c", work: "post", noon: "cafe", afternoon: "station", bio: "骑车跑遍河湾的投递员。", relations: { "rb-chen-hui": "friend", "rb-song-tang": "friend" } },
  { id: "rb-xu-zhiwei", name: "许知微", role: "旧书修复师", home: "house-north-b", work: "books", noon: "town-square", afternoon: "books", bio: "在旧书店后间修复旧书与旧图。", relations: { "rb-jiang-zhi": "friend", "rb-shen-ying": "rival" } },
  { id: "rb-lu-xingzhou", name: "陆行舟", role: "值班警员", home: "house-north-c", work: "police", noon: "town-square", afternoon: "station", bio: "警务所的值班警员。", relations: { "rb-gu-yuanshan": "friend", "rb-han-shuo": "friend" } },
  { id: "rb-chen-hui", name: "陈蕙", role: "邮局分拣员", home: "house-north-c", work: "post", noon: "town-square", afternoon: "post", bio: "邮局分拣台后的分拣员。", relations: { "rb-zhou-yan": "friend", "rb-gu-yuanshan": "family" } },
  { id: "rb-gu-yuanshan", name: "顾远山", role: "车站值班员", home: "house-north-c", work: "station", noon: "station", afternoon: "police", bio: "河湾车站的值班员，管着寄存柜。", relations: { "rb-chen-hui": "family", "rb-lu-xingzhou": "friend" } },
  { id: "rb-bai-lu", name: "白露", role: "花摊摊主", home: "house-east", work: "town-square", noon: "cafe", afternoon: "inn", bio: "在广场摆花摊。", relations: { "rb-lin-ali": "debt", "rb-cheng-du": "friend", "rb-song-tang": "friend" } },
  { id: "rb-lin-ali", name: "林阿梨", role: "旅馆老板", home: "inn", work: "inn", noon: "inn", afternoon: "inn", bio: "桥畔旅馆的老板。", relations: { "rb-bai-lu": "debt", "rb-shen-ying": "friend" } },
  { id: "rb-cheng-du", name: "程渡", role: "桥梁木工", home: "house-east", work: "town-square", noon: "cafe", afternoon: "station", bio: "修桥的木工。", relations: { "rb-han-shuo": "friend", "rb-bai-lu": "friend" } },
  { id: "rb-shen-ying", name: "沈映", role: "地方记者", home: "inn", work: "town-square", noon: "books", afternoon: "police", bio: "暂住旅馆的地方记者。", relations: { "rb-xu-zhiwei": "rival", "rb-lin-ali": "friend" } },
  { id: "rb-han-shuo", name: "韩朔", role: "钟表维修工", home: "house-north-b", work: "police", noon: "town-square", afternoon: "books", bio: "负责校准钟楼的钟表匠。", relations: { "rb-cheng-du": "friend", "rb-lu-xingzhou": "friend" } },
  { id: "rb-jiang-zhi", name: "江芷", role: "退休教师", home: "house-north-a", work: "cafe", noon: "books", afternoon: "town-square", bio: "常在咖啡馆读报的退休教师。", relations: { "rb-song-tang": "friend", "rb-xu-zhiwei": "friend" } }
];
const RELATION_LABEL: Record<string, string> = { friend: "朋友", family: "亲人", rival: "对头", debt: "欠债" };

const TICK = 15, START = 8 * 60, END = 3 * 1440 + 8 * 60; // day 1 08:00 → day 4 08:00
const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (abs: number) => ({ day: Math.floor(abs / 1440) + 1, time: `${pad(Math.floor((abs % 1440) / 60))}:${pad(abs % 60)}` });
const placeOf = (id: string) => PLACES.find(place => place.id === id)!;

function whereAt(r: Routine, abs: number, index: number) {
  const m = abs % 1440;
  if (m < 8 * 60 || m >= 22 * 60) return { placeId: r.home, asleep: m >= 23 * 60 || m < 7 * 60 };
  if (m < 12 * 60) return { placeId: r.work, asleep: false };
  if (m < 13 * 60) return { placeId: r.noon, asleep: false };
  if (m < 17 * 60) return { placeId: r.afternoon, asleep: false };
  if (m < 19 * 60) return { placeId: index % 2 ? "town-square" : r.noon, asleep: false };
  return { placeId: r.home, asleep: false };
}

function activity(r: Routine, placeId: string, asleep: boolean) {
  const place = placeOf(placeId);
  if (asleep) return "已经睡下";
  if (placeId === r.home) return `在${place.name}歇着`;
  if (placeId === r.work) return `在${place.name}做${r.role}的活`;
  return `在${place.name}`;
}

type Memory = ResidentDossier["memories"][number];
type State = { abs: number; revision: number; events: ControlEvent[]; memories: Record<string, Memory[]>; asks: Record<string, AskRecord[]>; askedToday: number; askDay: number; seq: number; world: WorldState };
const STORAGE = "control-fixture-v2";

/** `persist: false` and `latencyMs: 0` give a throwaway fast world, used to record a static replay. */
export function createFixtureSource(options: { askBudget?: number; persist?: boolean; latencyMs?: number } = {}): ControlSource {
  const budget = options.askBudget ?? 20, persist = options.persist ?? true, latency = options.latencyMs ?? 120;
  let state: State = (persist ? load() : null) ?? fresh();

  function fresh(): State {
    const memories: State["memories"] = {};
    for (const r of RESIDENTS) memories[r.id] = [{ id: `${r.id}-m0`, day: 1, time: "07:30", placeId: r.home, summary: `早上在${placeOf(r.home).name}出门前收拾了一下。`, confidence: .9 }];
    return { abs: START, revision: 1, events: [], memories, asks: {}, askedToday: 0, askDay: 1, seq: 0, world: freshWorld(RESIDENTS) };
  }
  function load(): State | null {
    try { const raw = sessionStorage.getItem(STORAGE); return raw ? JSON.parse(raw) as State : null; } catch { return null; }
  }
  function save() { if (persist) try { sessionStorage.setItem(STORAGE, JSON.stringify(state)); } catch { /* private mode */ } }

  function residents(): ControlResident[] {
    return RESIDENTS.map((r, i) => {
      const { placeId, asleep } = whereAt(r, state.abs, i);
      const place = placeOf(placeId);
      const angle = (i * 137.5) * Math.PI / 180, radius = 1.2 + (i % 3) * .5;
      return { id: r.id, name: r.name, role: r.role, placeId, x: place.x + Math.cos(angle) * radius, y: place.y + Math.sin(angle) * radius, activity: activity(r, placeId, asleep) };
    });
  }

  function observation(): ControlObservation {
    const now = stamp(state.abs);
    if (now.day !== state.askDay) { state.askDay = now.day; state.askedToday = 0; }
    return {
      schema: "control-observation.v1", sessionRevision: state.revision, worldRevision: state.revision,
      clock: { ...now, tick: (state.abs - START) / TICK, tickMinutes: TICK, endsAt: stamp(END) },
      places: PLACES, residents: residents(), events: state.events.slice(0, 60),
      askBudget: { remaining: Math.max(0, budget - state.askedToday), resetsAt: state.askedToday >= budget ? { day: now.day + 1, time: "00:00" } : null }
    };
  }

  function step() {
    const before = new Map(RESIDENTS.map((r, i) => [r.id, whereAt(r, state.abs, i).placeId]));
    state.abs += TICK;
    const now = stamp(state.abs);
    RESIDENTS.forEach((r, i) => {
      const to = whereAt(r, state.abs, i).placeId, from = before.get(r.id)!;
      if (to === from) return;
      const summary = `${r.name}从${placeOf(from).name}来到${placeOf(to).name}。`;
      // Walking is not a world change in M2's sense: nothing is owned, owed or decided.
      state.events.unshift({ id: `e${++state.seq}`, ...now, placeId: to, actorIds: [r.id], summary, changesWorld: false, decisionId: null, refusal: false });
      (state.memories[r.id] ??= []).unshift({ id: `${r.id}-m${state.seq}`, ...now, placeId: to, summary: `去了${placeOf(to).name}。`, confidence: .95 });
    });
    const presence = new Map<string, Presence>(RESIDENTS.map((r, i) => {
      const { placeId, asleep } = whereAt(r, state.abs, i);
      return [r.id, { placeId, placeName: placeOf(placeId).name, asleep }];
    }));
    stepWorld(state.world, {
      abs: state.abs, now, residents: RESIDENTS, presence,
      emit: base => { const event: ControlEvent = { id: `e${++state.seq}`, ...now, decisionId: null, ...base }; state.events.unshift(event); return event; },
      remember: (residentId, placeId, summary) => { (state.memories[residentId] ??= []).unshift({ id: `${residentId}-m${++state.seq}`, ...now, placeId, summary, confidence: 1 }); }
    });
    state.events = state.events.slice(0, 200);
  }

  function dossier(id: string): ResidentDossier {
    const r = RESIDENTS.find(item => item.id === id);
    if (!r) throw new ControlError("RESIDENT_UNKNOWN", "河湾没有这个人。");
    return {
      schema: "control-dossier.v1", residentId: id, publicBio: r.bio,
      memories: (state.memories[id] ?? []).slice(0, 10),
      relations: Object.entries(r.relations).map(([residentId, kind]) => ({ residentId, label: RELATION_LABEL[kind] ?? kind })),
      asks: state.asks[id] ?? [],
      world: residentWorld(state.world, id, stamp(state.abs).day)
    };
  }

  const settle = <T,>(value: T) => latency ? new Promise<T>(resolve => setTimeout(() => resolve(value), latency)) : Promise.resolve(value);

  return {
    kind: "fixture",
    async observe() { return settle(observation()); },
    async advance(minutes: AdvanceMinutes) {
      // Same rule as the backend: a step that would cross the deadline is refused whole.
      if (state.abs + minutes > END) throw new ControlError("DAY_COMPLETE", state.abs >= END ? "河湾的模拟日程已经结束。" : "这次推进会越过河湾的模拟期限。");
      for (let i = 0; i < minutes / TICK; i++) step();
      state.revision++; save();
      return settle(observation());
    },
    async dossier(id: string) { return settle(dossier(id)); },
    async ask(id: string, question: string) {
      const r = RESIDENTS.find(item => item.id === id);
      if (!r) throw new ControlError("RESIDENT_UNKNOWN", "河湾没有这个人。");
      const text = question.trim();
      if (!text) throw new ControlError("BAD_QUESTION", "先写下要问的话。");
      observation(); // roll the daily budget
      if (state.askedToday >= budget) throw new ControlError("ASK_BUDGET", "今天的提问额度用完了。");
      state.askedToday++;
      const now = stamp(state.abs), here = residents().find(item => item.id === id)!;
      // Fixture hook: "越界测试" stands in for an answer the referee blocks.
      const blocked = text.includes("越界测试");
      const record: AskRecord = {
        id: `a${++state.seq}`, at: now, question: text, source: "offline", blocked,
        answer: blocked ? null : `我是${r.name}，${r.role}。现在${here.activity}。你问的这件事，我说不准。`
      };
      (state.asks[id] ??= []).push(record);
      state.revision++; save();
      return settle({ observation: observation(), dossier: dossier(id), record });
    },
    async cause(eventId: string) {
      const chain = causeChain(state.world, eventId);
      if (!chain) throw new ControlError("CAUSE_MISSING", "这件事没有记下因果。");
      return settle(chain);
    }
  };
}

export function resetFixture() { try { sessionStorage.removeItem(STORAGE); } catch { /* ignore */ } }
