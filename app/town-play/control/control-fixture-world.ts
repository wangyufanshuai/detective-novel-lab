/** DEV/TEST ONLY: the fixture's M2 prototype world — money, items, debts, needs,
 * mood and decisions with reasons. It exists so the control room can show the
 * M2-a fields before Codex's backend has them; the rules are deliberately small
 * and deterministic. Every change goes through an event, so a cause chain can
 * always be walked back from what the observer sees. */
import type {
  CauseChain, ClockStamp, ControlDecision, ControlEvent, ResidentNeeds, ResidentWorld
} from "./control-types";

export type WorldResident = { id: string; name: string; role: string; relations: Record<string, string> };
export type Presence = { placeId: string; placeName: string; asleep: boolean };

type Debt = ResidentWorld["debts"][number];
type Item = { id: string; label: string; ownerId: string; holderId: string; deliverFromDay?: number };
type DecisionRecord = ControlDecision & { eventId: string; causeEventIds: string[]; context: NonNullable<CauseChain["links"][number]["context"]> };

export type WorldState = {
  money: Record<string, number>;
  items: Item[];
  debts: Debt[];
  needs: Record<string, Omit<ResidentNeeds, "money">>;
  mood: Record<string, { valence: number; causeEventId: string | null }>;
  decisions: DecisionRecord[];
  lastDecision: Record<string, string>;
  /** Events that changed something or were refused; kept whole so cause chains never lose a link. */
  ledger: ControlEvent[];
  loanAsks: Record<string, { lastAbs: number; day: number; asked: string[]; lastRefusal: string | null }>;
  lastMeal: Record<string, number>;
  lastIncomeDay: Record<string, number>;
  /** The event that last put money in each resident's hands, so a payment can point at where its money came from. */
  lastGain: Record<string, string>;
};

const yuan = (fen: number) => `${Math.round(fen / 100)} 元`;
const clamp = (value: number, low = 0, high = 100) => Math.max(low, Math.min(high, Math.round(value)));

/** Starting cash in fen, by who they are. Public only in the sense that the observer may see it. */
const START_MONEY: Record<string, number> = {
  "rb-song-tang": 60000, "rb-lin-ali": 50000, "rb-jiang-zhi": 40000, "rb-han-shuo": 30000,
  "rb-gu-yuanshan": 25000, "rb-lu-xingzhou": 25000, "rb-xu-zhiwei": 20000, "rb-chen-hui": 20000,
  "rb-shen-ying": 18000, "rb-zhou-yan": 8000, "rb-bai-lu": 2500, "rb-cheng-du": 1500
};
/** Who gets paid at the end of the working day, and for what. */
const INCOME: Record<string, { fen: number; label: string }> = {
  "rb-bai-lu": { fen: 3000, label: "今天卖花进账" },
  "rb-cheng-du": { fen: 6000, label: "收到修桥的工钱" }
};
/** Where a meal can be bought, and who takes the money. */
const SELLERS: Record<string, string> = { cafe: "rb-song-tang", inn: "rb-lin-ali" };
const MEAL = 1800, LOAN_GAP = 120, LEND_MARGIN = 5000;

export function freshWorld(residents: WorldResident[]): WorldState {
  const money: WorldState["money"] = {}, needs: WorldState["needs"] = {}, mood: WorldState["mood"] = {};
  residents.forEach((r, i) => {
    money[r.id] = START_MONEY[r.id] ?? 15000;
    needs[r.id] = { hunger: 20 + (i * 7) % 25, energy: 85 - (i * 5) % 20, loneliness: 20 + (i * 11) % 30 };
    mood[r.id] = { valence: 0, causeEventId: null };
  });
  return {
    money, needs, mood,
    items: [
      { id: "item-parcel-song", label: "寄给宋棠的包裹", ownerId: "rb-song-tang", holderId: "rb-zhou-yan" },
      { id: "item-letter-jiang", label: "寄给江芷的信", ownerId: "rb-jiang-zhi", holderId: "rb-zhou-yan" },
      { id: "item-map-jiang", label: "江芷送修的旧地图", ownerId: "rb-jiang-zhi", holderId: "rb-xu-zhiwei", deliverFromDay: 2 },
      { id: "item-clock-key", label: "钟楼钥匙", ownerId: "rb-han-shuo", holderId: "rb-han-shuo" },
      { id: "item-locker-key", label: "寄存柜钥匙", ownerId: "rb-gu-yuanshan", holderId: "rb-gu-yuanshan" }
    ],
    debts: [{ id: "debt-0", lenderId: "rb-lin-ali", borrowerId: "rb-bai-lu", amount: 12000, remaining: 12000, dueDay: 2 }],
    decisions: [], lastDecision: {}, ledger: [], loanAsks: {}, lastMeal: {}, lastIncomeDay: {}, lastGain: {}
  };
}

/** 0–100: how much the debts due by tomorrow weigh against cash in hand. */
export function moneyPressure(world: WorldState, id: string, day: number) {
  const due = world.debts.filter(debt => debt.borrowerId === id && debt.remaining > 0 && debt.dueDay <= day + 1).reduce((sum, debt) => sum + debt.remaining, 0);
  return due ? clamp(100 * due / (due + world.money[id])) : 0;
}

export function residentWorld(world: WorldState, id: string, day: number): ResidentWorld {
  const decisionId = world.lastDecision[id];
  const decision = decisionId ? world.decisions.find(item => item.id === decisionId) : undefined;
  return {
    money: world.money[id],
    items: world.items.filter(item => item.holderId === id).map(({ id: itemId, label, ownerId }) => ({ id: itemId, label, ownerId })),
    debts: world.debts.filter(debt => debt.remaining > 0 && (debt.borrowerId === id || debt.lenderId === id)),
    needs: { ...world.needs[id], money: moneyPressure(world, id, day) },
    mood: world.mood[id],
    lastDecision: decision ? publicDecision(decision) : null
  };
}

const publicDecision = ({ id, residentId, at, actionKind, label, reason, source }: DecisionRecord): ControlDecision => ({ id, residentId, at, actionKind, label, reason, source });

/** "This event ← whose decision ← what they needed, had and who was there", walked back up to `depth` events. */
export function causeChain(world: WorldState, eventId: string, depth = 4): CauseChain | null {
  const links: CauseChain["links"] = [];
  const seen = new Set<string>();
  let frontier = [eventId];
  while (frontier.length && links.length < depth) {
    const next: string[] = [];
    for (const id of frontier) {
      if (seen.has(id) || links.length >= depth) continue;
      seen.add(id);
      const event = world.ledger.find(item => item.id === id);
      if (!event) continue;
      const decisions = world.decisions.filter(item => item.eventId === id);
      links.push({ event, decisions: decisions.map(publicDecision), context: decisions[0]?.context ?? null });
      for (const decision of decisions) next.push(...decision.causeEventIds);
    }
    frontier = next;
  }
  return links.length ? { schema: "control-cause.v0", eventId, links } : null;
}

type Tick = {
  abs: number; now: ClockStamp; residents: WorldResident[]; presence: Map<string, Presence>;
  emit: (event: Omit<ControlEvent, "id" | "day" | "time">) => ControlEvent;
  remember: (residentId: string, placeId: string, summary: string) => void;
};

/** One fifteen-minute step of the world, after everyone has moved. */
export function stepWorld(world: WorldState, tick: Tick) {
  const { abs, now, residents, presence } = tick;
  const minute = abs % 1440;
  const nameOf = (id: string) => residents.find(r => r.id === id)?.name ?? id;
  const relation = (a: string, b: string) => residents.find(r => r.id === a)?.relations[b];
  const companions = (id: string) => {
    const here = presence.get(id)!;
    return here.asleep ? [] : residents.filter(r => r.id !== id && presence.get(r.id)!.placeId === here.placeId && !presence.get(r.id)!.asleep).map(r => r.id);
  };
  const decide = (residentId: string, eventId: string, actionKind: string, label: string, reason: string, causeEventIds: string[] = []) => {
    const here = presence.get(residentId)!;
    const record: DecisionRecord = {
      id: `d-${eventId}-${residentId}`, residentId, at: now, actionKind, label, reason, source: "rules",
      eventId, causeEventIds: causeEventIds.filter(Boolean),
      context: { placeId: here.placeId, presentIds: companions(residentId), needs: { ...world.needs[residentId], money: moneyPressure(world, residentId, now.day) }, money: world.money[residentId] }
    };
    world.decisions.push(record);
    world.lastDecision[residentId] = record.id;
    return record;
  };
  const pay = (from: string | null, to: string, fen: number, eventId: string) => {
    if (from) world.money[from] -= fen;
    world.money[to] += fen; world.lastGain[to] = eventId;
  };
  const feel = (id: string, delta: number, eventId: string) => { world.mood[id] = { valence: clamp(world.mood[id].valence + delta, -100, 100), causeEventId: eventId }; };
  const record = (event: ControlEvent) => { world.ledger.push(event); return event; };
  /** Decisions are written against the moment before the event changes anything. */
  const act = (base: Omit<ControlEvent, "id" | "day" | "time">, decisions: Array<[string, string, string, string, string[]?]>, apply: (event: ControlEvent) => void) => {
    const event = record(tick.emit(base));
    const made = decisions.map(([residentId, kind, label, reason, causes]) => decide(residentId, event.id, kind, label, reason, causes));
    // The event points at the decision of whoever started it.
    event.decisionId = made[0]?.id ?? null;
    apply(event);
    return event;
  };

  // Needs drift with the clock; sleep and company pull them back.
  for (const r of residents) {
    const need = world.needs[r.id], here = presence.get(r.id)!;
    need.hunger = clamp(need.hunger + (here.asleep ? .5 : 1.5));
    need.energy = clamp(need.energy + (here.asleep ? 3 : -1));
    need.loneliness = clamp(need.loneliness + (companions(r.id).length ? -2 : 1));
    if (minute === 19 * 60 && !here.asleep) need.hunger = Math.min(need.hunger, 15); // supper at home, nothing changes hands
  }

  for (const r of residents) {
    const here = presence.get(r.id)!;
    if (here.asleep) continue;
    const others = companions(r.id);

    // Lunch: someone hungry, at a place that sells food, with money to pay for it.
    const seller = SELLERS[here.placeId];
    if (seller && seller !== r.id && minute >= 12 * 60 && minute < 13 * 60 && world.needs[r.id].hunger >= 30
      && world.money[r.id] >= MEAL && abs - (world.lastMeal[r.id] ?? -1e9) >= 180) {
      act({ placeId: here.placeId, actorIds: [r.id, seller], summary: `${r.name}在${here.placeName}买了午饭，付给${nameOf(seller)} ${yuan(MEAL)}。`, changesWorld: true, refusal: false },
        [[r.id, "eat", `在${here.placeName}吃午饭`, `饿了（饥饿 ${world.needs[r.id].hunger}），手里还有 ${yuan(world.money[r.id])}`]],
        event => {
          pay(r.id, seller, MEAL, event.id);
          world.needs[r.id].hunger = 10; world.lastMeal[r.id] = abs;
          feel(r.id, 4, event.id);
        });
    }

    // Deliveries: the holder hands an item to its owner once they meet.
    for (const item of world.items) {
      if (item.holderId !== r.id || item.ownerId === r.id || !others.includes(item.ownerId) || (item.deliverFromDay ?? 0) > now.day) continue;
      const owner = item.ownerId;
      const repair = item.id === "item-map-jiang";
      const fee = repair ? 4000 : 0;
      act({ placeId: here.placeId, actorIds: [r.id, owner], changesWorld: true, refusal: false,
        summary: repair ? `${r.name}把修好的旧地图还给${nameOf(owner)}，收了 ${yuan(fee)}修补费。` : `${r.name}把${item.label}交给了${nameOf(owner)}。` },
        [[r.id, repair ? "return" : "deliver", repair ? `把旧地图还给${nameOf(owner)}` : `把${item.label}交出去`,
          repair ? `地图修好了，${nameOf(owner)}正好在${here.placeName}` : `${nameOf(owner)}就在${here.placeName}，东西该送到了`]],
        event => {
          item.holderId = owner;
          if (fee && world.money[owner] >= fee) pay(owner, r.id, fee, event.id);
          feel(owner, 5, event.id);
          tick.remember(owner, here.placeId, repair ? `从${r.name}手里拿回了修好的旧地图。` : `收到${r.name}送来的${item.label.replace(/^寄给.+?的/, "")}。`);
        });
    }

    // Paying back: the debt due soonest comes first, once the borrower has enough and meets that lender.
    const owing = world.debts.filter(debt => debt.borrowerId === r.id && debt.remaining > 0).sort((a, b) => a.dueDay - b.dueDay);
    for (const debt of owing.slice(0, 1)) {
      if (!others.includes(debt.lenderId) || world.money[r.id] < debt.remaining) continue;
      const amount = debt.remaining;
      // Why now: where the debt came from, and where the money to pay it came from.
      const causes = [debt.sourceEventId ?? "", world.lastGain[r.id] ?? ""];
      act({ placeId: here.placeId, actorIds: [r.id, debt.lenderId], changesWorld: true, refusal: false, summary: `${r.name}把欠${nameOf(debt.lenderId)}的 ${yuan(amount)}还清了。` },
        [[r.id, "repay", `还${nameOf(debt.lenderId)}的钱`, `手里有 ${yuan(world.money[r.id])}，够还${nameOf(debt.lenderId)}的 ${yuan(amount)}`, causes]],
        event => {
          pay(r.id, debt.lenderId, amount, event.id); debt.remaining = 0;
          feel(r.id, 8, event.id); feel(debt.lenderId, 4, event.id);
          tick.remember(debt.lenderId, here.placeId, `${r.name}把欠的钱还上了。`);
        });
    }

    // Borrowing: debts due by tomorrow and not enough cash. Friends and family first; strangers only when desperate.
    const pressure = moneyPressure(world, r.id, now.day);
    const asks = world.loanAsks[r.id] ?? { lastAbs: -1e9, day: now.day, asked: [], lastRefusal: null };
    if (asks.day !== now.day) { asks.day = now.day; asks.asked = []; }
    world.loanAsks[r.id] = asks;
    if (pressure >= 60 && abs - asks.lastAbs >= LOAN_GAP) {
      const creditors = new Set(world.debts.filter(debt => debt.borrowerId === r.id && debt.remaining > 0).map(debt => debt.lenderId));
      const candidates = others.filter(id => !creditors.has(id) && !asks.asked.includes(id));
      const close = candidates.find(id => ["friend", "family"].includes(relation(r.id, id) ?? ""));
      const target = close ?? (pressure >= 85 ? candidates[0] : undefined);
      if (target) {
        const due = world.debts.filter(debt => debt.borrowerId === r.id && debt.remaining > 0 && debt.dueDay <= now.day + 1);
        const owed = due.reduce((sum, debt) => sum + debt.remaining, 0);
        const amount = Math.ceil(Math.max(1000, owed - world.money[r.id]) / 1000) * 1000;
        const first = due[0];
        const why = `欠${nameOf(first.lenderId)}的 ${yuan(owed)}第 ${first.dueDay} 天到期，手头只有 ${yuan(world.money[r.id])}`
          + (asks.lastRefusal ? "；刚被人回绝过" : "");
        const causes = [asks.lastRefusal ?? "", world.mood[r.id].causeEventId ?? ""];
        const friendly = ["friend", "family"].includes(relation(target, r.id) ?? "");
        const canAfford = world.money[target] >= amount + LEND_MARGIN;
        asks.lastAbs = abs; asks.asked.push(target);
        if (friendly && canAfford) {
          const dueDay = now.day + 2;
          act({ placeId: here.placeId, actorIds: [target, r.id], changesWorld: true, refusal: false, summary: `${nameOf(target)}借给${r.name} ${yuan(amount)}，约好第 ${dueDay} 天还。` },
            [[r.id, "borrow", `向${nameOf(target)}借 ${yuan(amount)}`, why, causes],
              [target, "lend", `借钱给${r.name}`, `和${r.name}交情不浅，手头有 ${yuan(world.money[target])}，借得起`]],
            event => {
              pay(target, r.id, amount, event.id);
              world.debts.push({ id: `debt-${event.id}`, lenderId: target, borrowerId: r.id, amount, remaining: amount, dueDay, sourceEventId: event.id });
              feel(r.id, 12, event.id); feel(target, 2, event.id);
              tick.remember(r.id, here.placeId, `向${nameOf(target)}借到了 ${yuan(amount)}。`);
              tick.remember(target, here.placeId, `借给${r.name} ${yuan(amount)}。`);
            });
        } else {
          const refusal = act({ placeId: here.placeId, actorIds: [r.id, target], changesWorld: false, refusal: true, summary: `${r.name}向${nameOf(target)}借 ${yuan(amount)}，被回绝了。` },
            [[r.id, "borrow", `向${nameOf(target)}借 ${yuan(amount)}`, why, causes],
              [target, "refuse", `不借钱给${r.name}`, !friendly ? `和${r.name}不熟` : `自己手头只有 ${yuan(world.money[target])}`]],
            event => {
              feel(r.id, -15, event.id);
              tick.remember(r.id, here.placeId, `向${nameOf(target)}借钱，没借到。`);
            });
          asks.lastRefusal = refusal.id;
        }
      }
    }
  }

  // End of the working day: the few residents paid by the day get their takings.
  if (minute === 17 * 60) for (const [id, income] of Object.entries(INCOME)) {
    if (world.lastIncomeDay[id] === now.day) continue;
    const here = presence.get(id)!;
    act({ placeId: here.placeId, actorIds: [id], changesWorld: true, refusal: false, summary: `${nameOf(id)}${income.label} ${yuan(income.fen)}。` }, [], event => {
      pay(null, id, income.fen, event.id); world.lastIncomeDay[id] = now.day; feel(id, 3, event.id);
    });
  }
}
