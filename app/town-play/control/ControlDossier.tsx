"use client";
import { useState } from "react";
import { ASK_MAX_LENGTH, type AskBudget, type ControlPlace, type ControlResident, type ResidentDossier, type ResidentWorld } from "./control-types";
import styles from "./control.module.css";

const yuan = (fen: number) => `${Math.round(fen / 100)} 元`;
const SOURCE_LABEL = { model: "模型决定", rules: "规则决定", fallback: "兜底规则" } as const;
const NEEDS: Array<[keyof ResidentWorld["needs"], string]> = [["hunger", "饥饿"], ["energy", "精力"], ["loneliness", "孤单"], ["money", "钱的压力"]];
const EVIDENCE_LABEL: Record<string, string> = { direct: "亲眼所见", told: "告知", overheard: "偷听", lie: "谎言", misremembered: "记错", forgotten: "遗忘" };

function moodText(valence: number) {
  if (valence >= 40) return "心情很好";
  if (valence >= 10) return "心情不错";
  if (valence > -10) return "心情平常";
  if (valence > -40) return "有点低落";
  return "很低落";
}

/** M2 prototype sections: what they hold and owe, what they need, and what they last decided and why. */
function itemNote(item: ResidentWorld["items"][number], residentId: string, nameOf: (id: string) => string, placeName: (id: string) => string) {
  if (item.holderId && item.holderId !== residentId) return `（在${nameOf(item.holderId)}手上）`;
  if (!item.holderId && item.placeId) return `（放在${placeName(item.placeId)}）`;
  if (item.ownerId && item.ownerId !== residentId) return `（${nameOf(item.ownerId)}的，替人拿着）`;
  return "";
}

function WorldSections({ residentId, world, nameOf, placeName }: { residentId: string; world: ResidentWorld; nameOf: (id: string) => string; placeName: (id: string) => string }) {
  const decision = world.lastDecision;
  return <>
    <div className={styles.block} data-testid="dossier-world">
      <h3>物与钱</h3>
      <p>现金 {yuan(world.money)}</p>
      {world.items.length > 0 && <ul className={styles.plainList}>
        {world.items.map(item => { const note = itemNote(item, residentId, nameOf, placeName); return <li key={item.id}>{item.label}{note && <span className={styles.muted}>{note}</span>}</li>; })}
      </ul>}
      {world.debts.length > 0 && <ul className={styles.plainList}>
        {world.debts.map(debt => <li key={debt.id} data-debt={debt.id}>
          {debt.borrowerId === residentId ? `欠${nameOf(debt.lenderId)} ${yuan(debt.remaining)}` : `借给${nameOf(debt.borrowerId)}，还差 ${yuan(debt.remaining)}`}
          <span className={styles.muted}>（第 {debt.dueDay} 天到期{debt.remaining < debt.amount ? `，原借 ${yuan(debt.amount)}` : ""}）</span>
        </li>)}
      </ul>}
    </div>
    <div className={styles.block} data-testid="dossier-needs">
      <h3>需求与情绪</h3>
      <dl className={styles.needs}>
        {NEEDS.map(([key, label]) => <div key={key}>
          <dt>{label}</dt>
          <dd><meter min={0} max={100} low={30} high={70} optimum={key === "energy" ? 100 : 0} value={world.needs[key]} />{world.needs[key]}</dd>
        </div>)}
      </dl>
      <p>{moodText(world.mood.valence)}<span className={styles.muted}>（{world.mood.valence > 0 ? "+" : ""}{world.mood.valence}）</span></p>
    </div>
    <div className={styles.block} data-testid="dossier-decision">
      <h3>在打的主意</h3>
      {decision ? <p>
        {decision.at && <><time>第{decision.at.day}天 {decision.at.time}</time> </>}{decision.label}——{decision.reason}
        <span className={styles.sourceTag} data-source={decision.source}>{SOURCE_LABEL[decision.source]}</span>
      </p> : <p className={styles.muted}>还没拿过什么主意。</p>}
    </div>
  </>;
}

/** "亲眼所见 ×5" rather than the same label five times. */
function evidenceSummary(evidence: Array<{ type: string }>) {
  const counts = new Map<string, number>();
  for (const item of evidence) counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  return [...counts].map(([type, n]) => `${EVIDENCE_LABEL[type] ?? type}${n > 1 ? ` ×${n}` : ""}`).join("、");
}

function BeliefsSection({ beliefs }: { beliefs: NonNullable<ResidentDossier["m2b"]>["beliefs"] }) {
  return <div className={styles.block} data-testid="dossier-beliefs">
    <h3>他相信的事</h3>
    {beliefs.length === 0 ? <p className={styles.muted}>还没有形成可追溯的看法。</p> : <ul className={styles.plainList}>
      {beliefs.map(belief => <li key={`${belief.subjectId}-${belief.predicate}-${belief.value}`}>
        <span>{belief.value}</span>
        <span className={styles.muted}>（{evidenceSummary(belief.evidence)}；依据 {belief.evidenceIds.length} 条）</span>
      </li>)}
    </ul>}
  </div>;
}

export function budgetText(budget: AskBudget) {
  if (budget.remaining > 0) return `今日还能问 ${budget.remaining} 次`;
  return budget.resetsAt ? `额度用完，第 ${budget.resetsAt.day} 天 ${budget.resetsAt.time} 恢复` : "额度用完";
}

export function ControlDossier({ resident, dossier, residents, places, budget, asking, debug, readOnly = false, onSelect, onClose, onAsk }: {
  resident: ControlResident; dossier: ResidentDossier | null; residents: ControlResident[]; places: ControlPlace[];
  budget: AskBudget; asking: boolean; debug: boolean; readOnly?: boolean;
  onSelect: (residentId: string) => void; onClose: () => void; onAsk: (question: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const placeName = (id: string | null | undefined) => places.find(place => place.id === id)?.name ?? "路上";
  const nameOf = (id: string) => residents.find(item => item.id === id)?.name ?? id;
  const exhausted = budget.remaining <= 0;
  const submit = async () => {
    const text = draft.trim();
    if (!text || asking || exhausted) return;
    if (await onAsk(text)) setDraft("");
  };

  return <section className={styles.dossier} data-testid="control-dossier" data-resident={resident.id} aria-label={`${resident.name}的卷宗`}>
    <header className={styles.dossierHead}>
      <div>
        <h2>{resident.name}</h2>
        <p>{resident.role}</p>
      </div>
      <button type="button" className={styles.ghost} onClick={onClose}>回名册</button>
    </header>

    <dl className={styles.facts}>
      <dt>现在</dt><dd data-testid="dossier-place">{placeName(resident.placeId)}</dd>
      <dt>在做</dt><dd>{resident.activity}</dd>
      {resident.heading && <><dt>要去</dt><dd>{placeName(resident.heading.placeId)}{resident.heading.arrivesBy ? `（约 ${resident.heading.arrivesBy} 到）` : ""}</dd></>}
    </dl>
    {dossier && <p className={styles.bio}>{dossier.publicBio}</p>}
    {dossier?.world && <WorldSections residentId={resident.id} world={dossier.world} nameOf={nameOf} placeName={placeName} />}
    {dossier?.m2b && <BeliefsSection beliefs={dossier.m2b.beliefs} />}

    {dossier && dossier.relations.length > 0 && <div className={styles.block}>
      <h3>相识</h3>
      <ul className={styles.relations}>
        {dossier.relations.map(relation => <li key={relation.residentId}>
          <button type="button" onClick={() => onSelect(relation.residentId)}>{nameOf(relation.residentId)}</button>
          <span>{relation.label}</span>
        </li>)}
      </ul>
    </div>}

    <div className={styles.block}>
      <h3>最近记得的事</h3>
      {!dossier ? <p className={styles.muted}>翻阅中……</p>
        : dossier.memories.length === 0 ? <p className={styles.muted}>还没有记下什么。</p>
        : <ol className={styles.memories} data-testid="dossier-memories">
          {dossier.memories.map(memory => <li key={memory.id}>
            <time>第{memory.day}天 {memory.time}</time>
            <span className={styles.memoryPlace}>{placeName(memory.placeId)}</span>
            <p>{memory.summary}</p>
            <meter min={0} max={1} value={memory.confidence} title={`把握 ${Math.round(memory.confidence * 100)}%`} />
          </li>)}
        </ol>}
    </div>

    <div className={styles.block}>
      <h3>问{resident.name}</h3>
      <div className={styles.thread} data-testid="ask-thread">
        {dossier?.asks.length ? dossier.asks.map(record => <div key={record.id} className={styles.exchange} data-ask={record.id}>
          <p className={styles.bubbleQ}><time>第{record.at.day}天 {record.at.time}</time>{record.question}</p>
          {record.blocked
            ? <p className={`${styles.bubbleA} ${styles.bubbleBlocked}`} data-testid="ask-blocked">
              {resident.name}欲言又止。
              {debug && <span className={styles.debugFlag} data-testid="ask-debug-flag">越界 · 已拦截</span>}
            </p>
            : <p className={styles.bubbleA}>{record.answer}</p>}
          <span className={styles.sourceTag} data-source={record.source}>{record.source === "model" ? "模型回答" : "离线回答（规则）"}</span>
        </div>) : <p className={styles.muted}>还没问过。</p>}
      </div>
      {readOnly ? <p className={styles.muted}>回放只能看，不能提问。</p> : <form className={styles.askForm} onSubmit={event => { event.preventDefault(); void submit(); }}>
        <textarea value={draft} maxLength={ASK_MAX_LENGTH} rows={2} placeholder={exhausted ? "今天问不了了" : `想问${resident.name}什么？`}
          disabled={exhausted} aria-label={`问${resident.name}`} data-testid="ask-input"
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); } }} />
        <div className={styles.askMeta}>
          <span data-testid="ask-budget">{budgetText(budget)}</span>
          <span>{draft.length}/{ASK_MAX_LENGTH}</span>
          <button type="submit" disabled={exhausted || asking || !draft.trim()} data-testid="ask-submit">{asking ? "等回话……" : "问"}</button>
        </div>
      </form>}
    </div>
  </section>;
}
