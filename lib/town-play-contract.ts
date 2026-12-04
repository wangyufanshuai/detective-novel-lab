import type { townExplorationPlayerView, TownExplorationState } from "@/packages/engine/src/town-exploration";
import type { PlayerTheory } from "@/packages/engine/src/types";
import type { TownObservedMotion } from "@/packages/engine/src/town/observed-passages";

export type TownCasePersonView = {
  npcId: string;
  name: string;
  role: string;
  kinds: ("witness" | "keeper")[];
  /** Current scene only when this player can see the resident. */
  sceneId: string | null;
  /** Public case appointment, including when the resident is off screen. */
  headingSceneId: string | null;
  /** The player can see this resident at the assigned scene. */
  present: boolean;
  /** HH:MM appointment estimate, or the first same-day time confirmed by the player. */
  arrivesBy?: string;
  resumesAt?: "08:00";
};

export type TownCaseView = {
  id: string; revision: string; ordinal: string; question: string; title: string; premise: string; brief: string; solved: boolean;
  suspects: Array<{ id: string; name: string; role: string }>;
  clues: Array<{ id: string; title: string; sceneId: string; description: string }>;
  searchTargets: Array<{
    id: string; label: string; found: boolean;
    needsPresent?: { npcId: string; name: string; present: boolean };
    /** Weather only. A lasting block means the uncollected clue has been lost. */
    blocked?: { reason: string; lasting: boolean };
  }>;
  /** Counts only. Open includes temporary weather holds. Locked counts items
   * gated by a confrontation and is absent in receipts from older versions. */
  leads: Array<{ sceneId: string; open: number; locked?: number }>;
  conversations: Array<{ id: string; characterId: string; name: string; question: string; answer: string; evidenceId?: string; corrected: boolean }>;
  questionedIds: string[];
  interviewableIds?: string[];
  casePeople?: TownCasePersonView[];
  message?: string;
  rejection?: { lines: string[] };
  lastTheory?: PlayerTheory;
  resolution?: { person: string; headline: string; motive: string; method: string; timeline: Array<{ time: string; event: string }>; ending: string[] };
};
/** The next authored case the player can take, and where its notebook is handed out. */
export type TownCommissionView = { ordinal: string; hook: string; detail: string; openAt: string[]; primarySceneId?: string; /** Set while the case waits for a later morning; openAt is then empty. */ opensOnDay?: number };
/** Resting skips to 08:00 the next morning. `wake` is the day it lands on. */
export type TownRestView = { open: true; wakeDay: number } | { open: false; reason: string };
/** Where the player stands in Riverbend's case series. Titles only for cases already taken;
 * `endsAt` is when the notebook's days run out, `minutesLeft` the game time until then. */
export type TownCaseSeriesView = {
  cases: Array<{ ordinal: string; day: number; state: "closed" | "active" | "next" | "later"; title?: string }>;
  minutesLeft: number; endsAt: { day: number; time: string };
};
export type TownFinaleCaseView = { ordinal: string; day: number; status: "closed" | "unfinished"; verdict: "accepted" | "rejected" | "unsubmitted"; title?: string; person?: string };
export type TownFinaleDayView = { day: number; total: number; completed: number };
/** Public, spoiler-safe summary shown after the three-day notebook closes. */
export type TownFinaleView = { visible: false } | {
  visible: true;
  completed: number;
  total: number;
  endsAt: { day: number; time: string };
  cases: TownFinaleCaseView[];
  daily: TownFinaleDayView[];
};
/** A solved case. `clues` of `totalClues` found, `testimony` lines taken, `corrections` statements set right. */
export type TownClosedCaseView = { id: string; ordinal: string; title: string; person: string; day: number; clues: number; totalClues: number; testimony: number; corrections: number };
export type TownCaseAction = { kind: "case-open" } | { kind: "case-search"; targetId: string } |
  { kind: "case-question"; characterId: string } | { kind: "case-challenge"; characterId: string; evidenceId: string } |
  { kind: "case-submit"; theory: PlayerTheory };
export type TownPlayAction = { kind: "arrive"; sceneId: string } | { kind: "wait"; minutes: 15 | 30 | 60 } | { kind: "work-enable" } | { kind:"life-enable" } | {kind:"life-mode";mode:"rules"|"offline-agent"} | { kind: "work-step" } | { kind: "work-interrupt"; npcId: string } | { kind: "rest" } | TownCaseAction;


/** Public transport only. The private world, schedules and identity secret must
 * never be attached to this response as extra convenience fields. */
export type TownPlayView = ReturnType<typeof townExplorationPlayerView> & {
  assetSha256: string;
  visitedSceneIds: string[];
  lastArrival?: TownExplorationState["lastArrival"];
  investigation: TownCaseView | null;
  commission?: TownCommissionView | null;
  closedCases?: TownClosedCaseView[];
  series?: TownCaseSeriesView | null;
  finale?: TownFinaleView | null;
  residentWorkEnabled?: boolean;
  /** Overnight stay at the inn: open, or closed with the reason shown to the player. */
  rest?: TownRestView | null;
  residentLife?: { schema:"town-resident-life.v1"; elapsedMinutes:number; remainingMinutes:number; plannerMode:"rules"|"offline-agent"; proposalCount:number; modelCalls:0|null; modelAttemptsReserved:number };
};
type TownPlayCommandVersion = {
  actionId: string;
  expectedSessionRevision: number;
  expectedWorldRevision: number;
};
export type TownPlayCommand = TownPlayCommandVersion & TownPlayAction;
export type TownTestAdvanceClock = TownPlayCommandVersion & { kind: "test-advance-clock"; to: { day: number; time: string } };
export type TownPlayResult = { view: TownPlayView; replayed: boolean; motion?: TownObservedMotion };
