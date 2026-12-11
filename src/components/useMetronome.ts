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

/**
 * A metronome on the Web Audio clock, so it keeps steady time even while the page is busy.
 * Notes are scheduled a little ahead; `beat` follows what's heard, for the visual pulse.
 * With sound off it still keeps time, for a silent visual beat.
 */
export function useMetronome(bpm: number, beats: number, sound: boolean) {
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [count, setCount] = useState(0);
  const ctx = useRef<AudioContext | null>(null);
  const settings = useRef({ bpm, beats, sound });
  settings.current = { bpm, beats, sound };

  const stop = useCallback(() => setRunning(false), []);
  const toggle = useCallback(() => {
    if (!ctx.current) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx.current = new AC();
    }
    // Browsers only allow sound to start from a tap, so resume here.
    ctx.current.resume().catch(() => {});
    setRunning((r) => !r);
  }, []);

  useEffect(() => {
    const ac = ctx.current;
    if (!running || !ac) {
      setBeat(-1);
      return;
    }
    let next = ac.currentTime + 0.06;
    let count = 0;
    const queue: { at: number; beat: number }[] = [];
    const schedule = () => {
      const { bpm, beats, sound } = settings.current;
      while (next < ac.currentTime + 0.12) {
        const b = count % beats;
        if (sound) {
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.frequency.value = b === 0 ? 1600 : 1000;
          gain.gain.setValueAtTime(b === 0 ? 0.9 : 0.55, next);
          gain.gain.exponentialRampToValueAtTime(0.001, next + 0.04);
          osc.connect(gain).connect(ac.destination);
          osc.start(next);
          osc.stop(next + 0.05);
        }
        queue.push({ at: next, beat: b });
        next += 60 / Math.min(Math.max(bpm, 30), 300);
        count++;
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
  }, [running]);

  useEffect(
    () => () => {
      ctx.current?.close().catch(() => {});
      ctx.current = null;
    },
    [],
  );

  return { running, beat, count, toggle, stop };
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
