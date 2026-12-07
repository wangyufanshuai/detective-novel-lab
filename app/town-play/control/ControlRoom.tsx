"use client";
import { useMemo, useState } from "react";
import { AskComposer } from "./AskComposer";
import { ControlDossier } from "./ControlDossier";
import { ControlMap, type Highlight } from "./ControlMap";
import type { ControlEvent, ControlObservation } from "./control-types";
import { minutesLeft, SPEED_MINUTES, useControlRoom, type Speed } from "./useControlRoom";
import styles from "./control.module.css";

const SPEEDS: Speed[] = [1, 4, 16];

export default function ControlRoom() {
  const room = useControlRoom();
  const { view } = room;
  const [highlight, setHighlight] = useState<Highlight>(null);
  const [filter, setFilter] = useState<string>("");
  const [sideOpen, setSideOpen] = useState(true);
  const resident = view?.residents.find(item => item.id === room.selected) ?? null;
  const left = minutesLeft(view);
  const ended = Boolean(view && (room.error?.code === "DAY_COMPLETE" || (left !== null && left < 15)));

  return <main className={styles.room} lang="zh-CN" data-testid="control-room" data-source={room.sourceKind ?? "loading"}
    data-contract-checked={room.contract.checked} data-contract-errors={room.contract.errors.length}>
    <header className={styles.top}>
      <div className={styles.brand}>
        <h1>河湾 · 天道</h1>
        <span className={styles.badge}>{room.sourceKind === "fixture" ? "假数据固件" : room.sourceKind === "server" ? "河湾后端" : "连接中"}</span>
        {room.contract.errors.length > 0 && <span className={`${styles.badge} ${styles.contractBad}`} data-testid="contract-issues"
          title={room.contract.errors.slice(-5).map(issue => `${issue.at} ${issue.path}: ${issue.problem}`).join("\n")}>
          契约不符 {room.contract.errors.length} 处（详见控制台）
        </span>}
      </div>
      {view && <AskComposer residents={view.residents} disabled={room.asking || view.askBudget.remaining <= 0} onAsk={room.ask} />}
    </header>

    {room.error && <div className={styles.alert} role="alert" data-testid="control-error" data-code={room.error.code}>
      <span>{room.error.message}</span>
      {room.error.code === "BACKEND_MISSING" && process.env.NODE_ENV !== "production" && <span className={styles.muted}>开发时可加 <code>?fixture=1</code> 用假数据。</span>}
      <button type="button" className={styles.ghost} onClick={room.clearError}>知道了</button>
    </div>}

    <section className={styles.mapPane}>
      {view ? <ControlMap places={view.places} residents={view.residents} selected={room.selected} highlight={highlight}
        onSelect={id => { room.select(id); setSideOpen(true); }} />
        : <p className={styles.loading}>{room.error ? "河湾没有回应。" : "河湾正在醒来……"}</p>}
    </section>

    <TimeBar view={view} room={room} ended={ended} />

    <aside className={`${styles.side} ${sideOpen ? "" : styles.sideClosed}`} aria-label="居民">
      <button type="button" className={styles.sideToggle} aria-expanded={sideOpen} onClick={() => setSideOpen(open => !open)} data-testid="side-toggle">
        {sideOpen ? "收起居民栏" : `展开居民栏${resident ? ` · ${resident.name}` : ""}`}
      </button>
      {sideOpen && view && (resident
        ? <ControlDossier resident={resident} dossier={room.dossier?.residentId === resident.id ? room.dossier : null}
          residents={view.residents} places={view.places} budget={view.askBudget} asking={room.asking} debug={room.flags.debug}
          onSelect={room.select} onClose={() => room.select(null)} onAsk={question => room.ask(resident.id, question)} />
        : <ul className={styles.roster} data-testid="control-roster">
          {view.residents.map(item => <li key={item.id}>
            <button type="button" data-resident={item.id} onClick={() => room.select(item.id)}>
              <b>{item.name}</b><span className={styles.role}>{item.role}</span>
              <span className={styles.activity}>{item.activity}</span>
            </button>
          </li>)}
        </ul>)}
    </aside>

    <EventFeed view={view} filter={filter} setFilter={setFilter} highlight={highlight} setHighlight={setHighlight} />
  </main>;
}

function TimeBar({ view, room, ended }: { view: ControlObservation | null; room: ReturnType<typeof useControlRoom>; ended: boolean }) {
  const disabled = !view || ended;
  return <section className={styles.timebar} aria-label="时间">
    <output className={styles.clock} data-testid="control-clock" data-day={view?.clock.day} data-time={view?.clock.time}>
      {view ? <>第 {view.clock.day} 天 <b>{view.clock.time}</b></> : "——"}
    </output>
    <div className={styles.controls}>
      <button type="button" disabled={disabled} aria-pressed={room.playing} data-testid="time-play" onClick={() => room.setPlaying(!room.playing)}>
        {room.playing ? "暂停" : "播放"}
      </button>
      <button type="button" disabled={disabled || room.playing || room.busy} data-testid="time-step" onClick={() => void room.step()}>单步 +15 分</button>
      <div className={styles.speeds} role="group" aria-label="快进倍率">
        {SPEEDS.map(speed => <button key={speed} type="button" aria-pressed={room.speed === speed} data-testid={`time-speed-${speed}`}
          title={`每步推进 ${SPEED_MINUTES[speed]} 分钟`} onClick={() => room.setSpeed(speed)}>×{speed}</button>)}
      </div>
    </div>
    <span className={styles.muted}>
      {room.busy ? "时间推进中……" : view?.clock.endsAt ? `观察窗截至第 ${view.clock.endsAt.day} 天 ${view.clock.endsAt.time}` : ""}
    </span>
  </section>;
}

function EventFeed({ view, filter, setFilter, highlight, setHighlight }: {
  view: ControlObservation | null; filter: string; setFilter: (value: string) => void;
  highlight: Highlight; setHighlight: (value: Highlight) => void;
}) {
  const events = useMemo(() => (view?.events ?? []).filter(event => !filter || event.actorIds.includes(filter)), [view, filter]);
  const placeName = (id: string | null) => view?.places.find(place => place.id === id)?.name ?? "";
  const isLit = (event: ControlEvent) => highlight?.placeId === event.placeId && highlight.actorIds.join() === event.actorIds.join();
  return <section className={styles.feed} aria-label="事件流">
    <header>
      <h2>镇上发生的事</h2>
      <select value={filter} onChange={event => setFilter(event.target.value)} aria-label="按居民筛选" data-testid="feed-filter">
        <option value="">全部居民</option>
        {view?.residents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </header>
    {events.length === 0 ? <p className={styles.muted}>{view ? "还没有动静。让时间走一走。" : ""}</p>
      : <ol data-testid="control-events">
        {events.map(event => <li key={event.id}>
          <button type="button" aria-pressed={isLit(event)} data-event={event.id}
            onClick={() => setHighlight(isLit(event) ? null : { placeId: event.placeId, actorIds: event.actorIds })}>
            <time>第{event.day}天 {event.time}</time>
            <span>{event.summary}</span>
            {event.placeId && <span className={styles.muted}>{placeName(event.placeId)}</span>}
          </button>
        </li>)}
      </ol>}
  </section>;
}
