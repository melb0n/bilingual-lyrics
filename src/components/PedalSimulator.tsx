"use client";

import { useState } from "react";
import type { PedalLogEntry, PedalSwitch } from "@/components/useMidiPedal";

type Mode = "notes" | "cc" | "pc";
const SWITCHES: { id: PedalSwitch; mark?: string; does: string }[] = [
  { id: "A", mark: "▲", does: "‹ page" },
  { id: "B", mark: "▼", does: "page ›" },
  { id: "C", does: "‹ song" },
  { id: "D", does: "song ›" },
];
/** iRig BlueBoard factory messages: notes C3–F3 (mode 1), CC 20–23 (mode 2), or Program Change 1–4. */
const NOTE = { A: 60, B: 62, C: 64, D: 65 };
const INDEX = { A: 0, B: 1, C: 2, D: 3 };

/** The bytes a real pedal sends for pressing (and letting go of) a switch. */
function messages(mode: Mode, s: PedalSwitch): Uint8Array[] {
  if (mode === "notes") return [new Uint8Array([0x90, NOTE[s], 100]), new Uint8Array([0x80, NOTE[s], 0])];
  if (mode === "cc") return [new Uint8Array([0xb0, 20 + INDEX[s], 127]), new Uint8Array([0xb0, 20 + INDEX[s], 0])];
  return [new Uint8Array([0xc0, INDEX[s]])];
}

/**
 * An on-screen iRig BlueBoard: its switches send the same MIDI messages as the real pedal, through the
 * same handling, so pedal control can be tried anywhere (including iPad, where browsers can't do MIDI).
 */
export default function PedalSimulator({
  send,
  log,
  onClose,
}: {
  send: (data: Uint8Array) => void;
  log: PedalLogEntry[];
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>("notes");
  const [down, setDown] = useState<PedalSwitch | null>(null);
  const press = (s: PedalSwitch) => {
    const [on, off] = messages(mode, s);
    setDown(s);
    send(on);
    if (off) window.setTimeout(() => send(off), 120);
    window.setTimeout(() => setDown((d) => (d === s ? null : d)), 160);
  };
  return (
    <div
      role="group"
      aria-label="Pedal simulator"
      className="fixed inset-x-0 bottom-16 z-30 mx-auto w-[min(560px,calc(100%-24px))] rounded-2xl border border-border bg-[#111] p-3 text-white shadow-[var(--shadow-lg)]"
    >
      <div className="mb-2 flex items-center gap-2 text-xs">
        <span className="font-semibold">
          <span className="text-[#5b8def]">Blue</span>Board simulator
        </span>
        <select
          className="ml-auto rounded-md border border-white/20 bg-transparent px-1.5 py-1 text-xs"
          value={mode}
          onChange={(e) => setMode(e.target.value as Mode)}
          aria-label="What the switches send"
        >
          <option className="text-black" value="notes">
            Mode 1: notes C3–F3
          </option>
          <option className="text-black" value="cc">
            Mode 2: CC 20–23
          </option>
          <option className="text-black" value="pc">
            Program change 1–4
          </option>
        </select>
        <button
          type="button"
          className="rounded-md px-2 py-1 text-white/70 hover:bg-white/10"
          onClick={onClose}
          aria-label="Close the simulator"
        >
          ✕
        </button>
      </div>
      <div className="grid grid-cols-4 gap-3">
        {SWITCHES.map((s) => (
          <button
            key={s.id}
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              press(s.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                press(s.id);
              }
            }}
            aria-label={`Switch ${s.id}: ${s.does}`}
            className={`flex h-16 select-none flex-col items-center justify-center rounded-lg border-b-4 font-bold text-black transition-transform ${
              down === s.id ? "translate-y-0.5 border-b-2 bg-[#cfcfcf]" : "border-[#9a9a9a] bg-[#ececec]"
            }`}
          >
            <span className="text-xl leading-none">
              {s.id}
              {s.mark && <span className="ml-0.5 align-bottom text-[10px]">{s.mark}</span>}
            </span>
            <span className="mt-1 text-[10px] font-medium text-black/60">{s.does}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 min-h-[3.25rem] space-y-0.5 font-mono text-[10px] leading-tight text-white/70" aria-live="polite">
        {log.length ? (
          log.slice(0, 3).map((m) => (
            <div key={m.id} className="truncate">
              <span className={m.from === "pedal" ? "text-[#5b8def]" : "text-white/40"}>{m.from === "pedal" ? "pedal" : "sim  "}</span>{" "}
              {m.hex} · {m.meaning}
            </div>
          ))
        ) : (
          <div className="text-white/40">Press a switch. Messages appear here (from a real pedal too).</div>
        )}
      </div>
    </div>
  );
}
