import { useState } from "react";

export const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

/** What the box shows: exactly what was typed for as long as it still means the value, spaces and new lines included. */
export const shownText = <T,>(typed: string, value: T, read: (s: string) => T, show: (v: T) => string) =>
  show(read(typed)) === show(value) ? typed : show(value);

/** A list typed one item a line. It hands over the clean list, and never takes a space or a new line away while typing. */
export function ListBox<T>({ id, label, value, read, show, onChange, rows = 3, disabled }: {
  id: string; label: string; value: T; read: (s: string) => T; show: (v: T) => string; onChange: (v: T) => void;
  rows?: number; disabled?: boolean;
}) {
  const [typed, setTyped] = useState("");
  return (
    <div className="fld"><label htmlFor={id}>{label}</label>
      <textarea id={id} rows={rows} disabled={disabled} value={shownText(typed, value, read, show)}
        onChange={(e) => { setTyped(e.target.value); onChange(read(e.target.value)); }} /></div>
  );
}

/** The usual case: a plain list. */
export const LinesBox = ({ value, ...p }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) =>
  <ListBox {...p} value={value} read={lines} show={(v) => v.join("\n")} rows={Math.max(3, value.length + 1)} />;
