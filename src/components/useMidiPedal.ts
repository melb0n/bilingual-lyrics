"use client";

import { useEffect, useRef, useState } from "react";

/**
 * MIDI foot pedals (e.g. iRig BlueBoard) for the Music Stand, through the browser's Web MIDI.
 * Chrome and Edge have it (computers, Android); Safari, and so every iPhone and iPad browser, doesn't.
 *
 * The four switches, A to D, are read in any of the common ways pedals send them:
 *   notes C3, D3, E3, F3 (either numbering: 48–53 or 60–65), CC 20–23, or Program Change 1–4.
 */
export type PedalSwitch = "A" | "B" | "C" | "D";
export type PedalStatus = "off" | "unsupported" | "asking" | "ready" | "denied";

export const midiSupported = () => typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;

const NOTES: Record<number, PedalSwitch> = { 48: "A", 50: "B", 52: "C", 53: "D", 60: "A", 62: "B", 64: "C", 65: "D" };
const SWITCHES: PedalSwitch[] = ["A", "B", "C", "D"];

/** Which switch a MIDI message is a press of, if any (releases are ignored). */
export function pedalSwitch(data: Uint8Array): PedalSwitch | null {
  const [status, a, b] = data;
  const kind = status & 0xf0;
  if (kind === 0x90 && b > 0) return NOTES[a] ?? null;
  if (kind === 0xb0 && b > 0 && a >= 20 && a <= 23) return SWITCHES[a - 20];
  if (kind === 0xc0 && a <= 3) return SWITCHES[a];
  return null;
}

export function useMidiPedal(enabled: boolean, onPress: (s: PedalSwitch) => void) {
  const [status, setStatus] = useState<PedalStatus>("off");
  const [devices, setDevices] = useState<string[]>([]);
  const [last, setLast] = useState<PedalSwitch | null>(null);
  const press = useRef(onPress);
  press.current = onPress;

  useEffect(() => {
    if (!enabled) {
      setStatus("off");
      setDevices([]);
      return;
    }
    if (!midiSupported()) {
      setStatus("unsupported");
      return;
    }
    let access: MIDIAccess | null = null;
    let live = true;
    let lastAt = 0;
    let lastSwitch: PedalSwitch | null = null;
    const onMessage = (e: MIDIMessageEvent) => {
      if (!e.data) return;
      const s = pedalSwitch(e.data);
      if (!s) return;
      // Some pedals send two messages per press; one press, one action.
      const now = performance.now();
      if (s === lastSwitch && now - lastAt < 150) return;
      lastSwitch = s;
      lastAt = now;
      setLast(s);
      press.current(s);
    };
    const attach = () => {
      if (!access) return;
      const names: string[] = [];
      access.inputs.forEach((input) => {
        input.onmidimessage = onMessage;
        if (input.state === "connected") names.push(input.name || "MIDI device");
      });
      setDevices(names);
    };
    setStatus("asking");
    navigator
      .requestMIDIAccess()
      .then((a) => {
        if (!live) return;
        access = a;
        setStatus("ready");
        attach();
        // Pedals switched on (or paired) later are picked up too.
        a.onstatechange = attach;
      })
      .catch(() => live && setStatus("denied"));
    return () => {
      live = false;
      if (access) {
        access.onstatechange = null;
        access.inputs.forEach((input) => (input.onmidimessage = null));
      }
    };
  }, [enabled]);

  return { status, devices, last };
}
