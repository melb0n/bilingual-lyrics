"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * MIDI foot pedals (e.g. iRig BlueBoard) for the Music Stand, through the browser's Web MIDI.
 * Chrome and Edge have it (computers, Android); Safari, and so every iPhone and iPad browser, doesn't.
 *
 * The four switches, A to D, are read in any of the common ways pedals send them:
 *   notes C3, D3, E3, F3 (either numbering: 48–53 or 60–65), CC 20–23, or Program Change 1–4.
 *
 * Only one device is listened to: the pedal. Anything else plugged in (a MIDI keyboard, say) is left
 * alone, not even opened, so playing it never turns a page and other music apps keep it to themselves.
 * The stand only ever receives MIDI; it never sends any.
 */
export type PedalSwitch = "A" | "B" | "C" | "D";
export type PedalStatus = "off" | "unsupported" | "asking" | "ready" | "denied";

/** Device names that are clearly pedals, picked without asking. */
const PEDAL_NAME = /blue ?board|pedal|foot|page ?turn|blue ?turn|air ?turn|page ?flip|footswitch/i;
/** `device` value for "no pedal": listen to nothing. */
export const NO_PEDAL = "-";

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

/** One message received, for the log: its bytes in hex, and the switch it was read as (if any). */
export interface PedalLogEntry {
  id: number;
  hex: string;
  meaning: string;
  from: "pedal" | "simulator";
}

/** A human description of a MIDI message ("Note on C3 (48)", "CC 21 = 127"…). */
export function describeMidi(data: Uint8Array): string {
  const [status, a, b] = data;
  const kind = status & 0xf0;
  const ch = (status & 0x0f) + 1;
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  // Pedal makers number middle C either C3 or C4; show the C3 one, as IK Multimedia does.
  const note = (n: number) => `${names[n % 12]}${Math.floor(n / 12) - 2} (${n})`;
  if (kind === 0x90) return b > 0 ? `Note on ${note(a)} · ch ${ch}` : `Note off ${note(a)} · ch ${ch}`;
  if (kind === 0x80) return `Note off ${note(a)} · ch ${ch}`;
  if (kind === 0xb0) return `CC ${a} = ${b} · ch ${ch}`;
  if (kind === 0xc0) return `Program change ${a + 1} · ch ${ch}`;
  return "Other message";
}

export const hexBytes = (data: Uint8Array) => Array.from(data, (x) => x.toString(16).toUpperCase().padStart(2, "0")).join(" ");

/**
 * `device`: the name of the device chosen as the pedal ("" to pick one named like a pedal, NO_PEDAL for
 * none).
 */
export function useMidiPedal(enabled: boolean, device: string, onPress: (s: PedalSwitch) => void) {
  const [status, setStatus] = useState<PedalStatus>("off");
  const [devices, setDevices] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [last, setLast] = useState<PedalSwitch | null>(null);
  const [log, setLog] = useState<PedalLogEntry[]>([]);
  const press = useRef(onPress);
  press.current = onPress;
  const seen = useRef({ at: 0, s: null as PedalSwitch | null, n: 0 });

  /** Every message, from a real pedal or the simulator, goes through here. */
  const receive = useCallback((data: Uint8Array, from: PedalLogEntry["from"]) => {
    const s = pedalSwitch(data);
    const n = ++seen.current.n;
    setLog((l) => [{ id: n, hex: hexBytes(data), meaning: describeMidi(data) + (s ? ` → switch ${s}` : ""), from }, ...l].slice(0, 6));
    if (!s) return;
    // Some pedals send two messages per press; one press, one action.
    const now = performance.now();
    if (s === seen.current.s && now - seen.current.at < 150) return;
    seen.current.s = s;
    seen.current.at = now;
    setLast(s);
    press.current(s);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus("off");
      setDevices([]);
      setActive(null);
      return;
    }
    if (!midiSupported()) {
      setStatus("unsupported");
      return;
    }
    let access: MIDIAccess | null = null;
    let live = true;
    const onMessage = (e: MIDIMessageEvent) => {
      // Timing clock and active sensing would flood the log; pedals don't use them.
      const data = e?.data ? Uint8Array.from(e.data as ArrayLike<number>) : null;
      if (data && data.length && data[0] < 0xf0) receive(data, "pedal");
    };
    /** All inputs. MIDI apps on iPad (e.g. Web MIDI Browser) supply their own MIDIAccess, which may not be a Map. */
    const allInputs = (a: MIDIAccess): MIDIInput[] => {
      const out: MIDIInput[] = [];
      try {
        const ins = a.inputs as unknown as { forEach?: (f: (i: MIDIInput) => void) => void; values?: () => Iterable<MIDIInput> };
        if (typeof ins?.forEach === "function") ins.forEach((i) => out.push(i));
        else if (typeof ins?.values === "function") for (const i of ins.values()) out.push(i);
        else if (ins) for (const i of Object.values(ins as Record<string, MIDIInput>)) out.push(i);
      } catch {}
      return out.filter((i) => i && typeof i === "object");
    };
    /** Stop listening to an input and close it if it's open (where the browser lets us). */
    const release = (input: MIDIInput) => {
      try {
        input.onmidimessage = null;
        if (input.connection === "open" && typeof input.close === "function") Promise.resolve(input.close()).catch(() => {});
      } catch {}
    };
    const attach = () => {
      if (!access) return;
      const all = allInputs(access);
      const inputs = all.filter((i) => i.state !== "disconnected");
      const name = (i: MIDIInput) => i.name || "MIDI device";
      const pedal =
        device === NO_PEDAL ? undefined : device ? inputs.find((i) => name(i) === device) : inputs.find((i) => PEDAL_NAME.test(name(i)));
      all.forEach((input) => {
        if (input === pedal) input.onmidimessage = onMessage;
        // Leave every other device closed: not listened to, and free for other apps.
        else release(input);
      });
      setDevices(inputs.map(name));
      setActive(pedal ? name(pedal) : null);
    };
    setStatus("asking");
    Promise.resolve()
      .then(() => navigator.requestMIDIAccess())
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
        allInputs(access).forEach(release);
      }
    };
  }, [enabled, device, receive]);

  return { status, devices, active, last, log, simulate: (data: Uint8Array) => receive(data, "simulator") };
}
