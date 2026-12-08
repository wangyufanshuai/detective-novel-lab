export type M2bEvidenceType = "direct" | "told" | "overheard" | "lie" | "misremembered" | "forgotten";
export type M2bClaim = { subjectId: string; predicate: string; value: string };
export type M2bEvidence = M2bClaim & { id: string; type: M2bEvidenceType; holderNpcId: string; sourceEventId: string; day: number; time: string; locationId: string; confidence: number };
export type M2bBelief = M2bClaim & { evidenceIds: string[]; confidence: number; updatedAt: { day: number; time: string } };
export type M2bOperation = { type: "evidence"; evidence: M2bEvidence };
export type M2bState = { schema: "m2b-belief-ledger.v1"; worldId: string; beliefs: Record<string, M2bBelief[]>; evidence: M2bEvidence[]; operations: M2bOperation[] };
export type M2bObservationEvent = { id: string; day: number; time: string; locationId: string; actorIds: string[]; witnessIds: string[]; summary: string; tags: string[] };
export type M2bClaimCheck = { allowed: boolean; evidenceIds: string[]; reason: string };

function clone<T>(value: T): T { return structuredClone(value); }
function claimKey(claim: M2bClaim) { return `${claim.subjectId}\u0000${claim.predicate}\u0000${claim.value}`; }
function addBelief(state: M2bState, evidence: M2bEvidence) {
  const beliefs = state.beliefs[evidence.holderNpcId] ?? [];
  const current = beliefs.find(item => claimKey(item) === claimKey(evidence));
  if (current) { current.evidenceIds = [...new Set([...current.evidenceIds, evidence.id])]; current.confidence = Math.max(current.confidence, evidence.confidence); current.updatedAt = { day: evidence.day, time: evidence.time }; }
  else beliefs.push({ subjectId: evidence.subjectId, predicate: evidence.predicate, value: evidence.value, evidenceIds: [evidence.id], confidence: evidence.confidence, updatedAt: { day: evidence.day, time: evidence.time } });
  state.beliefs[evidence.holderNpcId] = beliefs;
}
export function createM2bState(worldId: string): M2bState { return { schema: "m2b-belief-ledger.v1", worldId, beliefs: {}, evidence: [], operations: [] }; }
export function recordEvidence(state: M2bState, evidence: M2bEvidence): M2bState { const next = clone(state); if (next.evidence.some(item => item.id === evidence.id)) return next; next.evidence.push(clone(evidence)); next.operations.push({ type: "evidence", evidence: clone(evidence) }); addBelief(next, evidence); return next; }
export function recordDirectObservation(state: M2bState, event: M2bObservationEvent) {
  let next = clone(state);
  const evidence = event.witnessIds.map((holderNpcId, index): M2bEvidence => ({ id: `evidence-${event.id}-${holderNpcId}-${index}`, type: "direct", holderNpcId, sourceEventId: event.id, subjectId: event.actorIds[0] ?? holderNpcId, predicate: "whereabouts", value: event.summary, day: event.day, time: event.time, locationId: event.locationId, confidence: 1 }));
  for (const item of evidence) next = recordEvidence(next, item);
  return { state: next, evidence };
}
export function validateClaim(state: M2bState, residentId: string, claim: M2bClaim): M2bClaimCheck { const belief = (state.beliefs[residentId] ?? []).find(item => claimKey(item) === claimKey(claim)); return belief ? { allowed: true, evidenceIds: [...belief.evidenceIds], reason: "belief-backed" } : { allowed: false, evidenceIds: [], reason: "no-belief-source" }; }
export function projectResidentBeliefs(state: M2bState, residentId: string) { return clone(state.beliefs[residentId] ?? []).map(belief => ({ ...belief, evidence: belief.evidenceIds.map(id => state.evidence.find(item => item.id === id)).filter(Boolean) })); }
export function tellBelief(state: M2bState, speakerId: string, listenerId: string, belief: M2bBelief, event: { id: string; day: number; time: string; locationId: string }) {
  return recordEvidence(state, { id: `evidence-${event.id}-${listenerId}`, type: "told", holderNpcId: listenerId, sourceEventId: event.id, subjectId: belief.subjectId, predicate: belief.predicate, value: belief.value, day: event.day, time: event.time, locationId: event.locationId, confidence: Math.max(0.2, belief.confidence * 0.8) });
}
export function recordLie(state: M2bState, residentId: string, claim: M2bClaim, event: { id: string; day: number; time: string; locationId: string }) {
  return recordEvidence(state, { id: `evidence-${event.id}-${residentId}`, type: "lie", holderNpcId: residentId, sourceEventId: event.id, ...claim, day: event.day, time: event.time, locationId: event.locationId, confidence: 0.5 });
}
export function recordMisremembered(state: M2bState, residentId: string, claim: M2bClaim, event: { id: string; day: number; time: string; locationId: string; sourceEventId: string }) {
  return recordEvidence(state, { id: `evidence-${event.id}-${residentId}`, type: "misremembered", holderNpcId: residentId, sourceEventId: event.sourceEventId, ...claim, day: event.day, time: event.time, locationId: event.locationId, confidence: 0.35 });
}
export function recordForgotten(state: M2bState, residentId: string, sourceEvidenceId: string, event: { id: string; day: number; time: string; locationId: string }) {
  const source = state.evidence.find(item => item.id === sourceEvidenceId);
  if (!source) return state;
  return recordEvidence(state, { ...source, id: `evidence-${event.id}-${residentId}`, type: "forgotten", holderNpcId: residentId, sourceEventId: event.id, day: event.day, time: event.time, locationId: event.locationId, confidence: 0.1 });
}
export function validateM2bInvariants(state: M2bState) {
  const errors: string[] = [], ids = new Set<string>();
  for (const evidence of state.evidence) { if (ids.has(evidence.id)) errors.push(`duplicate-evidence:${evidence.id}`); ids.add(evidence.id); if (!evidence.holderNpcId || !evidence.sourceEventId) errors.push(`evidence-source:${evidence.id}`); }
  for (const [residentId, beliefs] of Object.entries(state.beliefs)) for (const belief of beliefs) for (const evidenceId of belief.evidenceIds) { const evidence = state.evidence.find(item => item.id === evidenceId); if (!evidence || evidence.holderNpcId !== residentId) errors.push(`belief-source:${residentId}:${evidenceId}`); }
  return { ok: errors.length === 0, errors };
}
export function m2bStateHash(state: M2bState) { return createHash("sha256").update(JSON.stringify(state)).digest("hex"); }
export function replayM2b(state: M2bState) { return { state: clone(state), stateHash: m2bStateHash(state) }; }
import { createHash } from "node:crypto";
