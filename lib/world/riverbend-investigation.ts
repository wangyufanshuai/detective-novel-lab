import { evidenceWeatherBlock } from "@/packages/engine/src/riverbend-weather";
import { RIVERBEND_PLAY_DAYS } from "@/packages/engine/src/riverbend-world";
import { createHash } from "node:crypto";
import { buildCasePackage, casePackDay, casePackReady, type CasePack } from "@/packages/engine/src/case-pack";
import { RIVERBEND_CASES, riverbendCasePack, type RiverbendCaseScript } from "@/packages/engine/src/riverbend-case";
import { detectContradictionHit, makeRuleBoundInterrogation, submitWorldTheory, updateTestimonyWithContradiction } from "@/packages/engine/src/world-case";
import { isPlayerTheoryInput } from "@/packages/engine/src/judgement";
import { buildDeductionCaseTruthLedger } from "@/packages/engine/src/proof-ledger";
import { evaluateTheoryProof } from "@/packages/engine/src/theory-proof";
import { certifyPlayableCase } from "@/packages/engine/src/route-certificate";
import { townAppointmentTravelBudget, townCaseDutyActive } from "@/packages/engine/src/town/daily-routine";
import { townAbsoluteMinute } from "@/packages/engine/src/town/resident-work";
import type { TownExplorationBinding, TownExplorationState } from "@/packages/engine/src/town-exploration";
import type { PersistentTownRuntime } from "@/packages/engine/src/persistent-town";
import type { WorldState, PlayerSession, CaseFromLog, WorldEvent } from "@/packages/engine/src/world-types";
import type { TownCaseAction, TownCasePersonView, TownCaseView, TownPlayView, TownCommissionView, TownClosedCaseView, TownCaseSeriesView } from "@/lib/town-play-contract";
import { worldRepository as repo } from "./repository";

/** This reference and frozen dialogue live only inside the owned private save.
 * `key` names the authored case; saves made before case two have none and are case one. */
export type TownInvestigation = { caseId: string; sessionId: string; factSha256: string; script: RiverbendCaseScript; key?: string };
export class InvestigationError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}
const packOf = (ref: TownInvestigation): CasePack => riverbendCasePack(ref.key ?? RIVERBEND_CASES[0].key) ?? RIVERBEND_CASES[0];
function ownedRecords(worldId: string, ref: TownInvestigation) {
  const c = repo.getCase(ref.caseId), session = repo.getSession(ref.sessionId);
  if (!c || !session || c.worldId !== worldId || session.worldId !== worldId || session.caseId !== c.id) throw new InvestigationError("这份案件手记暂时无法恢复，原记录已保留。");
  return { c, session };
}
const isSolved = (worldId: string, ref?: TownInvestigation) => !!ref && ownedRecords(worldId, ref).session.judgement?.accepted === true;

const clueId = (pack: CasePack, n: number) => `${pack.ids.clue}-${String(n).padStart(2, "0")}`;
type SearchTarget = TownInvestigation["script"]["targets"][number];
function authoredEvidence(pack: CasePack, evidenceId: string) {
  return pack.evidence.find(e => clueId(pack, e.n) === evidenceId);
}

type RuntimeWorld = WorldState & { persistentRuntime: PersistentTownRuntime };

function caseDuties(world: WorldState, ref: TownInvestigation, found: ReadonlySet<string>) {
  const pack = packOf(ref);
  const custodians = new Map<string, typeof ref.script.targets>();
  for (const target of ref.script.targets) {
    const npcId = target.needsPresent ?? authoredEvidence(pack, target.evidenceId)?.needsPresent;
    if (npcId) custodians.set(npcId, [...(custodians.get(npcId) ?? []), target]);
  }
  return world.npcs.flatMap(npc => {
    const witness = Object.hasOwn(ref.script.statements, npc.id);
    const targets = custodians.get(npc.id);
    if (!witness && !targets) return [];
    const target = targets?.find(item => !found.has(item.evidenceId)) ?? targets?.at(-1);
    const homeScene = [npc.schedule["08:00"], npc.schedule["12:00"], npc.schedule["16:00"]]
      .find(locationId => pack.scenes.includes(locationId)) ?? pack.scenes[0];
    return [{ npc, witness, keeper: !!targets, locationId: target?.sceneId ?? homeScene }];
  });
}

/** Rebuild from the owning notebook, including saves from before case duty existed. */
export function syncTownCaseDestinations(world: RuntimeWorld, ref?: TownInvestigation, announce = false) {
  const routine = world.persistentRuntime.dailyRoutine;
  if (!routine?.enabled) return;
  delete routine.caseDestinations;
  const previous = routine.caseAppointments ?? {};
  delete routine.caseAppointments;
  if (!ref) return;
  const { session } = ownedRecords(world.id, ref);
  if (session.judgement?.accepted) return;
  routine.caseDestinations = Object.fromEntries(caseDuties(world, ref, new Set(session.discoveredEvidenceIds))
    .map(({ npc, locationId }) => [npc.id, locationId]));
  const announcedAt = announce ? townAbsoluteMinute(world.persistentRuntime) : (casePackDay(packOf(ref)) - 1) * 1440 + 480;
  routine.caseAppointments = Object.fromEntries(Object.entries(routine.caseDestinations).map(([id, locationId]) => [
    id, previous[id]?.locationId === locationId ? previous[id] : { locationId, announcedAt }
  ]));
}

/** Only same-tick sightings confirm an appointment, at the time the player could see it. */
export function confirmTownCaseAppointments(world: RuntimeWorld, state: TownExplorationState) {
  const runtime = world.persistentRuntime;
  const appointments = runtime.dailyRoutine?.caseAppointments;
  const now = townAbsoluteMinute(runtime);
  if (!appointments || !townCaseDutyActive(now)) return;
  const today = (runtime.currentDay - 1) * 1440;
  for (const sighting of state.sightings) {
    if (sighting.tick !== runtime.tick) continue;
    const appointment = appointments[sighting.npcId];
    if (appointment?.locationId === sighting.locationId && (appointment.confirmedAt ?? -1) < today) {
      appointment.confirmedAt = now;
    }
  }
}

type CasePeopleContext = {
  binding: TownExplorationBinding;
  residents: TownPlayView["residents"];
};

function projectCasePeople(world: RuntimeWorld, ref: TownInvestigation, found: ReadonlySet<string>, context: CasePeopleContext): TownCasePersonView[] {
  const enabled = world.persistentRuntime.dailyRoutine?.enabled === true;
  const active = enabled && townCaseDutyActive(townAbsoluteMinute(world.persistentRuntime));
  const observed = new Map(context.residents.filter(person => person.visibility === "observed").map(person => [person.npcId, person.sceneId]));
  const runtime = world.persistentRuntime;
  const map = runtime.mapPacks?.find(pack => pack.manifest.id === runtime.dailyRoutine?.mapId);
  const today = (runtime.currentDay - 1) * 1440;
  const formatTime = (minute: number) => {
    const clock = ((minute % 1440) + 1440) % 1440;
    return `${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(clock % 60).padStart(2, "0")}`;
  };
  return caseDuties(world, ref, found).map(({ npc, witness, keeper, locationId }) => {
    const kinds: TownCasePersonView["kinds"] = [];
    if (witness) kinds.push("witness");
    if (keeper) kinds.push("keeper");
    const sceneId = observed.get(npc.id) ?? null;
    const headingSceneId = active ? context.binding.places.find(place => place.locationId === locationId)?.sceneId ?? null : null;
    const isPresent = sceneId !== null && sceneId === headingSceneId;
    const appointment = runtime.dailyRoutine?.caseAppointments?.[npc.id];
    const deadline = active && headingSceneId && map
      ? Math.max(today + 480, appointment?.announcedAt ?? 0) + townAppointmentTravelBudget(map, locationId)
      : undefined;
    const confirmation = appointment?.confirmedAt;
    const arrivesBy = active && headingSceneId && confirmation !== undefined && confirmation >= today
      ? formatTime(confirmation)
      : deadline !== undefined && townCaseDutyActive(deadline) ? formatTime(deadline) : undefined;
    return {
      npcId: npc.id, name: npc.name, role: npc.role, kinds, sceneId, headingSceneId,
      present: isPresent,
      ...(arrivesBy ? { arrivesBy } : {}),
      ...(enabled && !active ? { resumesAt: "08:00" } : {})
    };
  });
}

function challengeRequirement(pack: CasePack, target: SearchTarget) {
  if (target.requiresChallenge) return target.requiresChallenge;
  const rule = authoredEvidence(pack, target.evidenceId)?.requiresChallenge;
  return rule && { npcId: rule.npcId, evidenceId: clueId(pack, rule.evidenceId) };
}

function targetUnlocked(pack: CasePack, target: SearchTarget, session: PlayerSession) {
  const rule = challengeRequirement(pack, target);
  return !rule || session.discoveredEvidenceIds.includes(target.evidenceId)
    || session.interrogationLog.some(log => log.characterId === rule.npcId
      && log.evidenceId === rule.evidenceId && log.challenge?.hit === true);
}

function searchWeatherBlock(pack: CasePack, target: SearchTarget, clock: { day: number; currentTime: string }) {
  const weather = target.weather ?? authoredEvidence(pack, target.evidenceId)?.weather;
  const reason = evidenceWeatherBlock(weather, casePackDay(pack), clock, RIVERBEND_PLAY_DAYS);
  return reason ? { reason, lasting: weather === "washes-away" } : undefined;
}

/** Older frozen scripts need the newly added prerequisite dialogue, while
 * all other testimony, events and already found clues stay with that save. */
function legacyUnlockRevision(pack: CasePack, ref: TownInvestigation, session: PlayerSession, npcId: string, evidenceId: string) {
  const target = ref.script.targets.find(target => {
    if (target.requiresChallenge) return false;
    const rule = authoredEvidence(pack, target.evidenceId)?.requiresChallenge;
    return rule?.npcId === npcId && clueId(pack, rule.evidenceId) === evidenceId
      && (!session.discoveredEvidenceIds.includes(target.evidenceId) ||
        session.interrogationLog.some(log => log.characterId === npcId && log.evidenceId === evidenceId && log.challenge?.hit === true));
  });
  const rule = target && authoredEvidence(pack, target.evidenceId)?.requiresChallenge;
  return rule ? pack.revisions[npcId]?.[rule.evidenceId] : undefined;
}

function missingWitnesses(c: CaseFromLog, session: PlayerSession, events: WorldEvent[]) {
  const certificate = certifyPlayableCase(c, events);
  const missing = certificate.requiredWitnessIds.filter(id =>
    !session.interrogationLog.some(log => log.characterId === id && !log.evidenceId)
    || !session.interrogationLog.some(log => log.characterId === id && log.challenge?.hit === true));
  return { certified: certificate.routeCertified, missing };
}

function rejectionLines(c: CaseFromLog, session: PlayerSession) {
  const theory = session.submittedTheory;
  if (!theory?.proof) return [];
  const deduction = c.deductionCase;
  // Score coverage with the same reference for every accusation. The actual
  // verdict still judges the player's own culpritId.
  const proof = evaluateTheoryProof(deduction, buildDeductionCaseTruthLedger(deduction),
    { ...theory, culpritId: deduction.truth.culpritId }, session.discoveredEvidenceIds);
  const lines: string[] = [];
  if (!proof.motiveHit) lines.push("动机还缺一份能说明原因的物证。");
  if (!proof.methodHit) lines.push("手法还缺物证，现有的几件连不成整个过程。");
  const gaps = session.judgement?.proofCoverage?.gaps ?? [];
  if (gaps.some(gap => gap.missingEvidenceIds.length > 0) ||
      deduction.truth.decisiveEvidenceIds.some(id => !theory.evidenceIds.includes(id))) {
    lines.push("时间核对或排除其他人的依据还没列入提交材料。");
  }
  const { missing } = missingWitnesses(c, session, repo.getEventsById(c.worldId, c.sourceEventIds));
  for (const npcId of missing) {
    const person = deduction.characters.find(character => character.id === npcId);
    if (person) lines.push(`${person.name}的说法还没有用物证当面核对。`);
  }
  return lines;
}

/** The next authored case in line: none while one is still open. It may not be
 * ready yet when its history belongs to a later morning (`casePackReady`). */
function nextPack(worldId: string, ref: TownInvestigation | undefined, closed: TownInvestigation[]) {
  if (ref && !isSolved(worldId, ref)) return null;
  const done = new Set([...closed, ...(ref ? [ref] : [])].map(r => packOf(r).key));
  return RIVERBEND_CASES.find(pack => !done.has(pack.key) && (!pack.after || done.has(pack.after))) ?? null;
}

/** A commission waiting for a later morning names only that day: its hook would
 * describe something that has not happened in the town yet. */
export function projectTownCommission(worldId: string, ref: TownInvestigation | undefined, closed: TownInvestigation[] = [], clock?: { day: number; currentTime: string }): TownCommissionView | null {
  const pack = nextPack(worldId, ref, closed);
  if (!pack) return null;
  if (clock && !casePackReady(pack, clock)) return { ordinal: pack.ordinal, hook: "河湾暂时没有新的委托。", detail: `第 ${casePackDay(pack)} 天早上再来看看；旅馆傍晚起可以订房过夜。`, openAt: [], opensOnDay: casePackDay(pack) };
  // The first authored scene is the player's concrete next stop. Keep the
  // commission's original alternatives in the private pack, but make the
  // public hand-off deterministic so the tracker and journal agree.
  return { ordinal: pack.ordinal, hook: pack.commission.hook, detail: pack.commission.detail, openAt: [...pack.commission.openAt], primarySceneId: pack.scenes[0] };
}

/** Each authored case in order with its day and where the player stands on it. */
export function projectCaseSeries(worldId: string, ref: TownInvestigation | undefined, closed: TownInvestigation[] = []): TownCaseSeriesView["cases"] {
  const done = new Set(closed.map(r => packOf(r).key));
  const active = ref ? packOf(ref).key : null;
  if (active && isSolved(worldId, ref)) done.add(active);
  const next = nextPack(worldId, ref, closed)?.key;
  return RIVERBEND_CASES.map(pack => {
    const state = done.has(pack.key) ? "closed" as const : pack.key === active ? "active" as const : pack.key === next ? "next" as const : "later" as const;
    return { ordinal: pack.ordinal, day: casePackDay(pack), state, ...(state === "closed" || state === "active" ? { title: pack.title } : {}) };
  });
}

export function projectClosedCases(worldId: string, closed: TownInvestigation[] = []): TownClosedCaseView[] {
  return closed.map(ref => {
    const { c, session } = ownedRecords(worldId, ref);
    const pack = packOf(ref);
    return { id: c.id, ordinal: pack.ordinal, title: c.deductionCase.title, person: c.deductionCase.characters.find(p => p.id === c.deductionCase.truth.culpritId)?.name ?? "",
      day: casePackDay(pack), clues: session.discoveredEvidenceIds.length, totalClues: ref.script.targets.length,
      testimony: session.interrogationLog.length, corrections: session.interrogationLog.filter(l => l.challenge?.hit === true).length };
  });
}

/** Explicit player whitelist. Even a rejected submission never returns the
 * engine's scores, missing private clue IDs, source graph or memory IDs. */
export function projectTownInvestigation(world: RuntimeWorld, sceneId: string | null, ref?: TownInvestigation, people?: CasePeopleContext): TownCaseView | null {
  if (!ref) return null;
  const { c, session } = ownedRecords(world.id, ref);
  const pack = packOf(ref);
  const found = new Set(session.discoveredEvidenceIds), solved = session.judgement?.accepted === true;
  const name = (id: string) => c.deductionCase.characters.find(p => p.id === id)?.name || "居民";
  const casePeopleView = !solved && people ? projectCasePeople(world, ref, found, people) : undefined;
  const peopleById = new Map((casePeopleView ?? []).map(person => [person.npcId, person]));
  const searchTargets: TownCaseView["searchTargets"] = [];
  const leads = new Map<string, { sceneId: string; open: number; locked: number }>();
  for (const target of ref.script.targets) {
    const collected = found.has(target.evidenceId);
    const unlocked = targetUnlocked(pack, target, session);
    const blocked = collected ? undefined : searchWeatherBlock(pack, target, world);
    if (!collected && !blocked?.lasting) {
      const lead = leads.get(target.sceneId) ?? { sceneId: target.sceneId, open: 0, locked: 0 };
      if (unlocked) lead.open++;
      else lead.locked++;
      leads.set(target.sceneId, lead);
    }
    if (target.sceneId !== sceneId || !unlocked) continue;
    const npcId = target.needsPresent ?? authoredEvidence(pack, target.evidenceId)?.needsPresent;
    const person = npcId ? peopleById.get(npcId) : undefined;
    searchTargets.push({
      id: target.id, label: target.label, found: collected,
      ...(person ? { needsPresent: { npcId: person.npcId, name: person.name, present: person.present } } : {}),
      ...(blocked ? { blocked } : {})
    });
  }
  const rejection = session.judgement && !solved ? rejectionLines(c, session) : [];
  return {
    id: c.id, revision: ref.script.revision, ordinal: pack.ordinal, question: pack.question, title: c.deductionCase.title, premise: c.deductionCase.premise, brief: c.deductionCase.publicCaseFile, solved,
    suspects: c.deductionCase.characters.filter(p => p.isSuspect !== false).map(p => ({ id: p.id, name: p.name, role: p.role })),
    clues: c.deductionCase.evidence.filter(e => found.has(e.id)).map(e => ({ id: e.id, title: e.title, sceneId: e.location, description: e.visibleDescription })),
    searchTargets,
    leads: [...leads.values()],
    conversations: session.interrogationLog.map(l => ({ id: l.id, characterId: l.characterId, name: name(l.characterId), question: l.question, answer: l.answer, ...(l.evidenceId ? { evidenceId: l.evidenceId } : {}), corrected: l.challenge?.hit === true })),
    questionedIds: [...new Set(session.interrogationLog.filter(l => !l.evidenceId).map(l => l.characterId))],
    ...(!solved ? { interviewableIds: Object.keys(ref.script.statements) } : {}),
    ...(!solved && casePeopleView ? { casePeople: casePeopleView } : {}),
    ...(session.judgement ? { message: solved ? "证词、时间与物证已相互印证，案件归档。" : "这份结论还不能归档。请核对动机、手法、时间与排除依据，并当面核对有冲突的证词。" } : {}),
    ...(rejection.length ? { rejection: { lines: rejection } } : {}),
    ...(session.submittedTheory ? { lastTheory: structuredClone(session.submittedTheory) } : {}),
    ...(solved ? { resolution: { person: name(c.deductionCase.truth.culpritId), headline: pack.verdict.replace("{person}", name(c.deductionCase.truth.culpritId)), motive: c.deductionCase.truth.motive, method: c.deductionCase.truth.method, timeline: c.deductionCase.truth.trueTimeline.map(t => ({ time: t.time, event: t.event })).sort((a, b) => a.time.localeCompare(b.time)), ending: [...ref.script.ending] } } : {})
  };
}

/** Caller must hold the authenticated world capability AND one SQLite immediate
 * transaction. No network/model request or client-supplied private case here. */
export function executeTownInvestigation(input: { world: WorldState; sceneId: string; observedNpcIds: string[]; ownerId: string; ref?: TownInvestigation; closed?: TownInvestigation[]; command: TownCaseAction; events: WorldEvent[] }) {
  const { world, sceneId, command } = input;
  const closed = input.closed ?? [];
  const now = new Date().toISOString();
  if (command.kind === "case-open") {
    if (input.ref && !isSolved(world.id, input.ref)) return { world, ref: input.ref, closed, events: [] as WorldEvent[] };
    const pack = nextPack(world.id, input.ref, closed);
    if (!pack) throw new InvestigationError("眼下没有新的委托。可以在手记里回看已归档的案件。");
    if (!casePackReady(pack, world)) throw new InvestigationError(`下一宗委托要到第 ${casePackDay(pack)} 天早上才会出现。`);
    if (!pack.commission.openAt.includes(sceneId)) throw new InvestigationError(pack.commission.refusal);
    const bundle = buildCasePackage(world, pack, now);
    const session: PlayerSession = { id: `${input.ownerId}-${pack.key}`, worldId: world.id, caseId: bundle.caseFromLog.id, playerId: input.ownerId, displayName: "河湾访客", discoveredEvidenceIds: [], interrogationLog: [], createdAt: now, updatedAt: now };
    repo.saveCase(bundle.caseFromLog); repo.saveSession(session);
    const factSha256 = createHash("sha256").update(JSON.stringify({ revision: bundle.script.revision, truth: bundle.caseFromLog.deductionCase.truth, evidence: bundle.caseFromLog.deductionCase.evidence, script: bundle.script })).digest("hex");
    return {
      world: { ...world, memories: [...world.memories, ...bundle.memories], npcs: world.npcs.map(n => ({ ...n, memoryEventIds: [...n.memoryEventIds, ...bundle.memories.filter(m => m.npcId === n.id).map(m => m.eventId)] })) },
      ref: { caseId: bundle.caseFromLog.id, sessionId: session.id, factSha256, script: bundle.script, key: pack.key },
      closed: input.ref ? [...closed, input.ref] : closed,
      events: bundle.events
    };
  }
  if (!input.ref) throw new InvestigationError(RIVERBEND_CASES[0].commission.refusal);
  const { c, session } = ownedRecords(world.id, input.ref);
  if (session.judgement?.accepted) throw new InvestigationError("这宗案件已经归档，可在手记里回看经过。");
  const pack = packOf(input.ref);
  let nextCase: CaseFromLog = c;
  if (command.kind === "case-search") {
    const target = input.ref.script.targets.find(t => t.id === command.targetId);
    if (!target || target.sceneId !== sceneId) throw new InvestigationError("需要亲自到达这处地点，才能核对物品。");
    // Saves from before case two carry no `needsPresent`; the authored pack still knows.
    if (!targetUnlocked(pack, target, session)) throw new InvestigationError("先完成前一步当面核对，再来翻看这项物品。");
    const needsPresent = target.needsPresent ?? authoredEvidence(pack, target.evidenceId)?.needsPresent;
    if (needsPresent && !input.observedNpcIds.includes(needsPresent)) {
      const who = world.npcs.find(n => n.id === needsPresent);
      throw new InvestigationError(`${who?.name ?? "相关居民"}不在场，暂时不能翻看。`);
    }
    // A clue found before the weather turned stays in the notebook; only an unfound one is blocked.
    const blocked = session.discoveredEvidenceIds.includes(target.evidenceId) ? undefined : searchWeatherBlock(pack, target, world);
    if (blocked) throw new InvestigationError(blocked.reason);
    session.discoveredEvidenceIds = [...new Set([...session.discoveredEvidenceIds, target.evidenceId])];
  } else if (command.kind === "case-question" || command.kind === "case-challenge") {
    const characterId = command.characterId;
    if (!input.observedNpcIds.includes(characterId) || !input.ref.script.statements[characterId]) throw new InvestigationError("这位居民现在不在你面前。请按上次目击去寻找，或稍后再来。");
    const evidenceId = command.kind === "case-challenge" ? command.evidenceId : undefined;
    if (evidenceId && !session.discoveredEvidenceIds.includes(evidenceId)) throw new InvestigationError("只能出示已经亲自找到并记入手记的物证。", 400);
    if (evidenceId && !session.interrogationLog.some(l => l.characterId === characterId && !l.evidenceId)) throw new InvestigationError("先听这位居民讲完，再拿物证核对他的说法。");
    const hit = detectContradictionHit(c.testimonies, characterId, evidenceId);
    const legacyRevision = evidenceId ? legacyUnlockRevision(pack, input.ref, session, characterId, evidenceId) : undefined;
    const revision = evidenceId ? input.ref.script.revisions[characterId]?.[evidenceId] : undefined;
    const current = c.testimonies.find(t => t.characterId === characterId)?.currentStatement || input.ref.script.statements[characterId];
    const question = evidenceId ? `请用「${c.deductionCase.evidence.find(e => e.id === evidenceId)!.title}」核对刚才的说法。` : "请说说今天早晨你亲自知道的事。";
    const correction = (hit.hit ? revision : undefined) ?? legacyRevision;
    const answer = evidenceId ? correction ?? "这份物证不能直接改正我刚才说的那件事。你可以把两者记下来，再核对时间、地点和亲眼见到的人。" : current;
    const entry = makeRuleBoundInterrogation(world, input.events.filter(e => c.sourceEventIds.includes(e.id)), c.deductionCase, session.id, characterId, question, session.discoveredEvidenceIds, evidenceId, answer);
    if (evidenceId) entry.challenge = { hit: !!correction, characterId, evidenceId, exposedContradictions: correction ? [evidenceId] : [], guidance: answer };
    session.interrogationLog = [...session.interrogationLog.filter(l => l.id !== entry.id), entry];
    if (correction) {
      const testimonies = hit.hit ? updateTestimonyWithContradiction(c.testimonies, characterId, evidenceId).testimonies : c.testimonies;
      const laterCorrection = input.ref.script.targets.some(target => {
        const rule = challengeRequirement(pack, target);
        return rule?.npcId === characterId && rule.evidenceId === evidenceId && session.interrogationLog
          .some(log => log.characterId === characterId && log.evidenceId === target.evidenceId && log.challenge?.hit === true);
      });
      nextCase = { ...c, testimonies: testimonies.map(t => t.characterId === characterId
        ? { ...t, currentStatement: laterCorrection ? current : correction } : t) };
    }
  } else if (command.kind === "case-submit") {
    if (!isPlayerTheoryInput(command.theory) || !command.theory.proof || !c.deductionCase.characters.some(p => p.id === command.theory.culpritId && p.isSuspect !== false)) throw new InvestigationError("请选择调查对象，并分别勾选支撑动机和手法的物证。", 400);
    const cited = [...command.theory.evidenceIds, ...command.theory.proof.motiveEvidenceIds, ...command.theory.proof.methodEvidenceIds];
    if (cited.some(id => !session.discoveredEvidenceIds.includes(id))) throw new InvestigationError("结论只能引用手记里已经取得的物证。", 400);
    const judgement = submitWorldTheory(c.deductionCase, command.theory, session.discoveredEvidenceIds);
    // The general legacy judge checks evidence coverage; this authored route
    // additionally requires hearing and challenging every required witness.
    const { certified, missing } = missingWitnesses(c, session, input.events.filter(e => c.sourceEventIds.includes(e.id)));
    session.submittedTheory = structuredClone(command.theory);
    session.judgement = { ...judgement, accepted: judgement.accepted && !missing.length && certified };
  } else throw new InvestigationError("未识别的调查动作。", 400);
  session.updatedAt = now;
  if (nextCase !== c) repo.saveCase(nextCase);
  repo.saveSession(session);
  return { world, ref: input.ref, closed, events: [] as WorldEvent[] };
}
