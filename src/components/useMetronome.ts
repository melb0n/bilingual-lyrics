"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Clicks per bar from a time signature: 4/4 → 4, 3/4 → 3, 6/8 → 2 (dotted quarters), 12/8 → 4. */
export function beatsPerBar(timeSignature?: string): number {
  const m = /^\s*(\d+)\s*\/\s*(\d+)/.exec(timeSignature ?? "");
  if (!m) return 4;
  const top = Number(m[1]);
  const bottom = Number(m[2]);
  if (bottom === 8 && top > 3 && top % 3 === 0) return top / 3;
  return Math.min(Math.max(top, 1), 12);
}

/** Milliseconds on this device's steady clock (doesn't jump when the device's time is adjusted). */
export const clockNow = () => performance.timeOrigin + performance.now();

/**
 * When the click runs: beat n sounds at `startAt + n × (60000 / bpm)` (this device's clock, in ms).
 * Stands that share an anchor (adjusted for the difference between their clocks) click together.
 */
export interface Anchor {
  startAt: number;
  bpm: number;
}

const clampBpm = (bpm: number) => Math.min(Math.max(bpm, 30), 300);
export const beatMs = (bpm: number) => 60000 / clampBpm(bpm);
/** An anchor at the next beat of `a` (from `from` on), for changing tempo without a stumble. */
export function reanchor(a: Anchor, bpm: number, from = clockNow() + 60): Anchor {
  const step = beatMs(a.bpm);
  const n = Math.max(0, Math.ceil((from - a.startAt) / step));
  return { startAt: a.startAt + n * step, bpm };
}

/**
 * A metronome on the Web Audio clock, so it keeps steady time even while the page is busy.
 * It plays while it has an anchor. Notes are scheduled a little ahead; `beat` follows what's heard,
 * for the visual pulse. With sound off it still keeps time, for a silent visual beat.
 * Browsers only allow sound after a tap: call `unlock()` from one before the first anchor.
 */
export function useMetronome(anchor: Anchor | null, beats: number, sound: boolean, nudgeMs = 0) {
  const [beat, setBeat] = useState(-1);
  const [count, setCount] = useState(0);
  const [unlocked, setUnlocked] = useState(false);
  const ctx = useRef<AudioContext | null>(null);
  const settings = useRef({ beats, sound, nudgeMs });
  settings.current = { beats, sound, nudgeMs };

  const unlock = useCallback(() => {
    if (!ctx.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx.current = new AC();
    }
    ctx.current.resume().catch(() => {});
    setUnlocked(true);
  }, []);

  const startAt = anchor?.startAt;
  const bpm = anchor?.bpm;
  useEffect(() => {
    const ac = ctx.current;
    if (startAt === undefined || bpm === undefined || !ac || !unlocked) {
      setBeat(-1);
      return;
    }
    const step = beatMs(bpm);
    /** The audio clock time at which a sound comes out of the speaker at clock time `at`. */
    // (The browser's output timestamp would be more precise, but some browsers, Safari among them,
    // report it on another time base, which puts the click at an arbitrary point in the beat.)
    const audioTime = (at: number) => {
      // The device's own output delay, where the browser reports it (and it's believable).
      const out = typeof ac.outputLatency === "number" && ac.outputLatency > 0 && ac.outputLatency < 0.5 ? ac.outputLatency : 0;
      return ac.currentTime + (at - clockNow() + settings.current.nudgeMs) / 1000 - out;
    };
    // Join mid-bar on the right beat when the anchor is already running.
    let n = Math.max(0, Math.ceil((clockNow() + 30 - startAt) / step));
    const queue: { at: number; beat: number }[] = [];
    const schedule = () => {
      const { beats, sound } = settings.current;
      for (;;) {
        const t = audioTime(startAt + n * step);
        if (t > ac.currentTime + 0.15) break;
        if (t >= ac.currentTime) {
          const b = n % beats;
          if (sound) {
            const osc = ac.createOscillator();
            const gain = ac.createGain();
            osc.frequency.value = b === 0 ? 1600 : 1000;
            gain.gain.setValueAtTime(b === 0 ? 0.9 : 0.55, t);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
            osc.connect(gain).connect(ac.destination);
            osc.start(t);
            osc.stop(t + 0.05);
          }
          queue.push({ at: t, beat: b });
        }
        n++;
      }
    };
    schedule();
    const timer = window.setInterval(schedule, 25);
    let raf = 0;
    const draw = () => {
      while (queue.length && queue[0].at <= ac.currentTime) {
        setBeat(queue.shift()!.beat);
        setCount((c) => c + 1);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      window.clearInterval(timer);
      cancelAnimationFrame(raf);
    };
  }, [startAt, bpm, unlocked]);

  useEffect(
    () => () => {
      ctx.current?.close().catch(() => {});
      ctx.current = null;
    },
    [],
  );

  return { running: Boolean(anchor) && unlocked, beat, count, unlock, unlocked };
}

/** Tap tempo: the average of the last few taps, or null until there are two. */
export function useTapTempo() {
  const taps = useRef<number[]>([]);
  return useCallback((): number | null => {
    const now = performance.now();
    const t = taps.current.filter((x) => now - x < 3000);
    t.push(now);
    taps.current = t.slice(-6);
    if (taps.current.length < 2) return null;
    const gaps = taps.current.slice(1).map((x, i) => x - taps.current[i]);
    return Math.round(60000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length));
  }, []);
}
