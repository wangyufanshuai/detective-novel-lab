"use client";
import { useMemo, useRef, useState } from "react";
import { AskComposer } from "./AskComposer";
import { ControlDossier } from "./ControlDossier";
import { ControlMap, type Highlight } from "./ControlMap";
import { isNotable, type CauseChain, type ControlEvent, type ControlObservation, type ControlResident } from "./control-types";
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
  const replay = room.sourceKind === "replay";
  const ended = Boolean(view && (room.error?.code === "DAY_COMPLETE" || (left !== null && left < 15)
    || (room.frame !== null && room.frame.index >= room.frame.count - 1)));

  return <main className={styles.room} lang="zh-CN" data-testid="control-room" data-source={room.sourceKind ?? "loading"}
    data-contract-checked={room.contract.checked} data-contract-errors={room.contract.errors.length}>
    <header className={styles.top}>
      <div className={styles.brand}>
        <h1>河湾 · 天道</h1>
        <span className={styles.badge}>{room.sourceKind === "fixture" ? "假数据固件" : room.sourceKind === "server" ? "河湾后端" : replay ? "静态回放" : room.flags.runtime === "static" ? "正在录制回放……" : "连接中"}</span>
        {room.contract.errors.length > 0 && <span className={`${styles.badge} ${styles.contractBad}`} data-testid="contract-issues"
          title={room.contract.errors.slice(-5).map(issue => `${issue.at} ${issue.path}: ${issue.problem}`).join("\n")}>
          契约不符 {room.contract.errors.length} 处（详见控制台）
        </span>}
      </div>
      {view && !replay && <AskComposer residents={view.residents} disabled={room.asking || view.askBudget.remaining <= 0} onAsk={room.ask} />}
      {room.flags.runtime === "static" && <ReplayFiles room={room} />}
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
          residents={view.residents} places={view.places} budget={view.askBudget} asking={room.asking} debug={room.flags.debug} readOnly={replay}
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

    <EventFeed view={view} filter={filter} setFilter={setFilter} highlight={highlight} setHighlight={setHighlight} explain={room.cause} />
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
    {room.frame ? <label className={styles.scrub}>
      <span className={styles.muted}>回放 {room.frame.index + 1}/{room.frame.count}</span>
      <input type="range" min={0} max={room.frame.count - 1} step={1} value={room.frame.index} data-testid="replay-scrub"
        aria-label="拖动回放时刻" onChange={event => void room.seek(Number(event.target.value))} />
    </label>
      : <span className={styles.muted}>
        {room.busy ? "时间推进中……" : view?.clock.endsAt ? `观察窗截至第 ${view.clock.endsAt.day} 天 ${view.clock.endsAt.time}` : ""}
      </span>}
  </section>;
}

function ReplayFiles({ room }: { room: ReturnType<typeof useControlRoom> }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className={styles.replayFiles}>
    <button type="button" className={styles.ghost} onClick={() => input.current?.click()}>载入回放文件</button>
    <input ref={input} type="file" accept="application/json,.json" hidden data-testid="replay-file"
      onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void room.loadReplay(file); }} />
    {room.sourceKind === "replay" && <button type="button" className={styles.ghost} data-testid="replay-download" onClick={() => void room.downloadReplay()}>下载这份回放</button>}
  </div>;
}

type FeedMode = "all" | "world" | "notable";

function EventFeed({ view, filter, setFilter, highlight, setHighlight, explain }: {
  view: ControlObservation | null; filter: string; setFilter: (value: string) => void;
  highlight: Highlight; setHighlight: (value: Highlight) => void;
  explain: (eventId: string) => Promise<CauseChain | null>;
}) {
  const [mode, setMode] = useState<FeedMode>("all");
  const [open, setOpen] = useState<{ eventId: string; chain: CauseChain | null } | null>(null);
  const events = useMemo(() => (view?.events ?? []).filter(event => (!filter || event.actorIds.includes(filter))
    && (mode === "all" || (mode === "world" ? event.changesWorld === true : isNotable(event)))), [view, filter, mode]);
  const placeName = (id: string | null) => view?.places.find(place => place.id === id)?.name ?? "";
  const isLit = (event: ControlEvent) => highlight?.placeId === event.placeId && highlight.actorIds.join() === event.actorIds.join();
  const toggleMode = (next: FeedMode) => setMode(current => current === next ? "all" : next);
  const why = async (eventId: string) => {
    if (open?.eventId === eventId) { setOpen(null); return; }
    setOpen({ eventId, chain: null });
    const chain = await explain(eventId);
    setOpen(current => current?.eventId === eventId ? { eventId, chain } : current);
  };
  return <section className={styles.feed} aria-label="事件流">
    <header>
      <h2>镇上发生的事</h2>
      <div className={styles.feedTools}>
        <button type="button" aria-pressed={mode === "world"} data-testid="feed-world-only" onClick={() => toggleMode("world")}
          title="只留下东西易手、欠下或还清、状态被改动的事">只看改变世界的事</button>
        <button type="button" aria-pressed={mode === "notable"} data-testid="feed-notable" onClick={() => toggleMode("notable")}
          title="改变世界的事、被回绝的请求，以及两人以上在一起的场面">值得看</button>
        <select value={filter} onChange={event => setFilter(event.target.value)} aria-label="按居民筛选" data-testid="feed-filter">
          <option value="">全部居民</option>
          {view?.residents.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
    </header>
    {events.length === 0 ? <p className={styles.muted}>{!view ? "" : mode !== "all" || filter ? "这样筛下来，暂时没有事。" : "还没有动静。让时间走一走。"}</p>
      : <ol data-testid="control-events">
        {events.map(event => <li key={event.id} data-changes-world={event.changesWorld ? "true" : undefined}>
          <div className={styles.eventRow}>
            <button type="button" aria-pressed={isLit(event)} data-event={event.id}
              onClick={() => setHighlight(isLit(event) ? null : { placeId: event.placeId, actorIds: event.actorIds })}>
              <time>第{event.day}天 {event.time}</time>
              <span>{event.summary}</span>
              {event.placeId && <span className={`${styles.muted} ${styles.eventPlace}`}>{placeName(event.placeId)}</span>}
              {event.changesWorld && <span className={styles.tagWorld}>改变世界</span>}
              {event.refusal && <span className={styles.tagRefusal}>被回绝</span>}
            </button>
            {event.decisionId && <button type="button" className={styles.why} aria-expanded={open?.eventId === event.id}
              data-testid="event-why" onClick={() => void why(event.id)}>为什么</button>}
          </div>
          {open?.eventId === event.id && <CauseList chain={open.chain} residents={view?.residents ?? []} placeName={placeName} />}
        </li>)}
      </ol>}
  </section>;
}

const SOURCE_LABEL = { model: "模型决定", rules: "规则决定", fallback: "兜底规则" } as const;
const yuan = (fen: number) => `${Math.round(fen / 100)} 元`;

function CauseList({ chain, residents, placeName }: { chain: CauseChain | null; residents: ControlResident[]; placeName: (id: string | null) => string }) {
  const nameOf = (id: string) => residents.find(item => item.id === id)?.name ?? id;
  if (!chain) return <p className={styles.muted}>翻因果……</p>;
  return <ol className={styles.causes} data-testid="cause-chain" aria-label="这件事的来由">
    {chain.links.map((link, index) => <li key={link.event.id}>
      <p className={styles.causeEvent}><span className={styles.muted}>{index === 0 ? "这件事" : "起因"} · 第{link.event.day}天 {link.event.time}</span>{link.event.summary}</p>
      {link.decisions.map(decision => <p key={decision.id} className={styles.causeDecision}>
        <b>{nameOf(decision.residentId)}</b>：{decision.label}——{decision.reason}
        <span className={styles.sourceTag} data-source={decision.source}>{SOURCE_LABEL[decision.source]}</span>
      </p>)}
      {link.context && <p className={styles.causeContext}>
        当时在{placeName(link.context.placeId) || "路上"}，在场：{link.context.presentIds.length ? link.context.presentIds.map(nameOf).join("、") : "没有别人"}；
        饥饿 {link.context.needs.hunger}、钱的压力 {link.context.needs.money}，手头 {yuan(link.context.money)}
      </p>}
    </li>)}
  </ol>;
}
