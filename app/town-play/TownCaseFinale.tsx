"use client";

import { commissionLabel } from "./TownInvestigation";
import { useEffect, useRef } from "react";
import type { TownCaseView, TownCommissionView, TownFinaleView } from "@/lib/town-play-contract";
import styles from "./town-play.module.css";

type Props = {
  investigation: TownCaseView;
  commission?: TownCommissionView | null;
  onRead: () => void;
  onClose: () => void;
};

/**
 * The moment a case closes: a stamped dossier over whatever is open. It is its
 * own modal so the case book underneath keeps its state; Escape or either
 * button dismisses it. Shown once, when the verdict is accepted in this visit.
 */
export function TownCaseFinale({ investigation: c, commission, onRead, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    primary.current?.focus();
  }, []);
  if (!c.resolution) return null;
  const r = c.resolution;
  return <dialog ref={dialog} className={styles.finale} aria-labelledby="town-finale-title" onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className={styles.finalePaper}>
      <span className={styles.finaleStamp} aria-hidden="true">结案</span>
      <span className={styles.eyebrow}>河湾 · {c.ordinal} · {c.title}</span>
      <h2 id="town-finale-title">{r.headline}</h2>
      <dl className={styles.finaleFacts}>
        <dt>动机</dt><dd>{r.motive}</dd>
        <dt>手法</dt><dd>{r.method}</dd>
      </dl>
      {r.ending[0] && <p className={styles.finaleEnding}>{r.ending[0]}</p>}
      {commission && <p className={styles.finaleNext}><small>{commissionLabel(commission)}</small>{commission.hook}</p>}
      <div className={styles.finaleActions}>
        <button ref={primary} className={styles.primary} onClick={onRead}>读完整的经过 →</button>
        <button className={styles.textButton} onClick={onClose}>回到小镇</button>
      </div>
    </div>
  </dialog>;
}

export function TownSeriesFinale({ finale, onReadJournal, onClose }: { finale: TownFinaleView; onReadJournal: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    title.current?.focus({ preventScroll: true });
  }, []);
  if (!finale.visible) return null;
  return <dialog ref={dialog} className={styles.finale} aria-labelledby="town-series-finale-title" onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className={`${styles.finalePaper} ${styles.seriesFinalePaper}`}>
      <span className={styles.finaleStamp} aria-hidden="true">合上</span>
      <span className={styles.eyebrow}>河湾 · 三日手记</span>
      <h2 id="town-series-finale-title" ref={title} tabIndex={-1}>第 {finale.endsAt.day} 天 {finale.endsAt.time}，河湾手记合上</h2>
      <p className={styles.finaleEnding}>三天的走访到此为止。已结案 {finale.completed} / {finale.total} 宗。</p>
      <div className={styles.seriesRecap} aria-label="每日案件回顾">
        {finale.daily.map(day => <div key={day.day}><strong>第 {day.day} 天</strong><span>完成 {day.completed} / {day.total} 宗</span></div>)}
      </div>
      <ol className={styles.finaleCases} aria-label="十宗案件结果">
        {finale.cases.map(item => <li key={item.ordinal} data-status={item.status}><span>{item.ordinal}</span><strong>{item.title ?? "尚未领取"}</strong><em>{item.verdict === "accepted" ? `推断通过${item.person ? ` · ${item.person}` : ""}` : item.verdict === "rejected" ? "未结案 · 推断未通过" : "未结案"}</em></li>)}
      </ol>
      <div className={styles.finaleActions}>
        <button className={styles.primary} onClick={onReadJournal}>回看河湾手记 →</button>
        <button className={styles.textButton} onClick={onClose}>返回小镇</button>
      </div>
    </div>
  </dialog>;
}
