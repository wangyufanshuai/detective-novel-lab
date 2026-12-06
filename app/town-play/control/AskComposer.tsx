"use client";
import { useMemo, useRef, useState } from "react";
import { ASK_MAX_LENGTH, type ControlResident } from "./control-types";
import styles from "./control.module.css";

/** Global `/ask @名字 问题` box. Typing `@` offers resident names. */
export function parseAsk(text: string, residents: ControlResident[]) {
  const match = text.trim().match(/^(?:\/ask\s+)?@(\S+?)\s+([\s\S]+)$/);
  if (!match) return { error: "格式是 /ask @名字 问题" } as const;
  const resident = residents.find(item => item.name === match[1]);
  if (!resident) return { error: `河湾没有叫"${match[1]}"的人。` } as const;
  const question = match[2].trim();
  if (question.length > ASK_MAX_LENGTH) return { error: `问题最多 ${ASK_MAX_LENGTH} 字。` } as const;
  return { residentId: resident.id, question } as const;
}

export function AskComposer({ residents, disabled, onAsk }: {
  residents: ControlResident[]; disabled: boolean; onAsk: (residentId: string, question: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(""), [hint, setHint] = useState(""), [cursor, setCursor] = useState(0), [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const mention = useMemo(() => {
    if (cursor < 0) return null;
    const before = text.slice(0, cursor), at = before.lastIndexOf("@");
    if (at < 0 || /\s/.test(before.slice(at + 1))) return null;
    return { start: at, query: before.slice(at + 1) };
  }, [text, cursor]);
  const options = mention ? residents.filter(item => item.name.includes(mention.query)).slice(0, 6) : [];

  const pick = (resident: ControlResident) => {
    if (!mention) return;
    const next = `${text.slice(0, mention.start)}@${resident.name} ${text.slice(cursor)}`;
    const caret = mention.start + resident.name.length + 2;
    setText(next); setCursor(caret); setActive(0);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(caret, caret); });
  };
  const submit = async () => {
    const parsed = parseAsk(text, residents);
    if ("error" in parsed) { setHint(parsed.error ?? ""); return; }
    setHint("");
    if (await onAsk(parsed.residentId, parsed.question)) setText("");
  };

  return <form className={styles.composer} onSubmit={event => { event.preventDefault(); if (options.length) pick(options[active]); else void submit(); }}>
    <input ref={input} value={text} disabled={disabled} placeholder="/ask @名字 问题" aria-label="向居民提问" data-testid="ask-composer"
      role="combobox" aria-expanded={options.length > 0} aria-controls="ask-mentions" aria-autocomplete="list"
      onChange={event => { setText(event.target.value); setCursor(event.target.selectionStart ?? event.target.value.length); setActive(0); setHint(""); }}
      onClick={event => setCursor(event.currentTarget.selectionStart ?? 0)}
      onKeyUp={event => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) setCursor(event.currentTarget.selectionStart ?? 0); }}
      onKeyDown={event => {
        if (!options.length) return;
        if (event.key === "ArrowDown") { event.preventDefault(); setActive(index => (index + 1) % options.length); }
        if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => (index - 1 + options.length) % options.length); }
        if (event.key === "Escape") setCursor(-1);
      }} />
    {options.length > 0 && <ul id="ask-mentions" className={styles.mentions} role="listbox">
      {options.map((resident, index) => <li key={resident.id} role="option" aria-selected={index === active}
        onMouseDown={event => { event.preventDefault(); pick(resident); }}>
        <b>{resident.name}</b><span>{resident.role}</span>
      </li>)}
    </ul>}
    {hint && <p className={styles.composerHint} role="alert">{hint}</p>}
  </form>;
}
