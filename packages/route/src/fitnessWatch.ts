/**
 * What the phone and the watch app say to each other during a workout (JSON over the Wear Data Layer).
 * Phone → watch: start, state (after every change), finish, cancel, sync (send me what I missed), ack.
 * Watch → phone: watch_status (recording or why not), summary (heart rate and calories, until acked).
 */
import { currentSet, type Workout } from "./fitness";

export type WatchStart = { type: "start"; workoutId: string; dayName: string; startedAt: number };
export type WatchState = {
  type: "state";
  workoutId: string;
  exercise: string | null;
  set: number;
  total: number;
  phase: "work" | "timed" | "rest" | null;
  endsAt: number | null;
  target: string | null;
};
export type WatchToPhone =
  /** `alerts`: whether the watch can show notifications (false = notifications are off for the watch app). */
  | { type: "watch_status"; workoutId: string; status: "recording" | "other_app" | "no_permission" | "failed"; alerts?: boolean }
  /** The heart rate right now (every few seconds while the watch app's workout service runs). */
  | { type: "hr"; workoutId: string; bpm: number; at: number }
  | WatchSummary;
export type WatchSummary = {
  type: "summary";
  workoutId: string;
  startedAt: number;
  endedAt: number;
  avg: number | null;
  max: number | null;
  kcal: number | null;
  /** [epoch ms, bpm], oldest first. */
  samples: [number, number][];
};

export const watchStart = (w: Pick<Workout, "id" | "dayName" | "startedAt">): WatchStart => ({ type: "start", workoutId: w.id, dayName: w.dayName, startedAt: Date.parse(w.startedAt) });

/** The screen the watch should mirror now. `target` is the phone's own wording of the set's goal. */
export function watchState(w: Workout, target: (e: NonNullable<ReturnType<typeof currentSet>>["exercise"]) => string): WatchState {
  const cur = currentSet(w);
  const p = w.phase;
  return {
    type: "state",
    workoutId: w.id,
    exercise: cur?.exercise.name ?? null,
    set: cur?.set ?? 0,
    total: cur?.total ?? 0,
    phase: p?.kind ?? null,
    endsAt: p && p.kind !== "work" ? Date.parse(p.endsAt) : null,
    target: cur ? target(cur.exercise) : null,
  };
}

/** Same screen as before? (Then there's nothing to send.) */
export const sameWatchState = (a: WatchState | null, b: WatchState) => !!a && JSON.stringify(a) === JSON.stringify(b);

const num = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);

/** Reads a message from the watch, or null if it isn't one we know. */
export function parseWatchMessage(raw: unknown): WatchToPhone | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const workoutId = typeof m.workoutId === "string" && /^[\w-]{1,64}$/.test(m.workoutId) ? m.workoutId : null;
  if (!workoutId) return null;
  if (m.type === "watch_status" && (m.status === "recording" || m.status === "other_app" || m.status === "no_permission" || m.status === "failed")) {
    return typeof m.alerts === "boolean" ? { type: "watch_status", workoutId, status: m.status, alerts: m.alerts } : { type: "watch_status", workoutId, status: m.status };
  }
  if (m.type === "hr") {
    const bpm = num(m.bpm, 25, 250);
    const at = num(m.at, 1e12, 1e13);
    return bpm != null && at != null ? { type: "hr", workoutId, bpm: Math.round(bpm), at } : null;
  }
  if (m.type !== "summary") return null;
  const startedAt = num(m.startedAt, 1e12, 1e13);
  const endedAt = num(m.endedAt, 1e12, 1e13);
  if (startedAt == null || endedAt == null || endedAt < startedAt) return null;
  const samples = (Array.isArray(m.samples) ? m.samples : [])
    .map((s): [number, number] | null => {
      if (!Array.isArray(s)) return null;
      const t = num(s[0], startedAt - 60_000, endedAt + 60_000);
      const b = num(s[1], 25, 250);
      return t != null && b != null ? [t, Math.round(b)] : null;
    })
    .filter((s): s is [number, number] => s != null)
    .sort((a, b) => a[0] - b[0]);
  const round = (v: number | null) => (v == null ? null : Math.round(v));
  return {
    type: "summary",
    workoutId,
    startedAt,
    endedAt,
    avg: round(num(m.avg, 25, 250)),
    max: round(num(m.max, 25, 250)),
    kcal: round(num(m.kcal, 1, 10_000)),
    samples,
  };
}

/** A live heart rate counts while it's this fresh (the watch sends every few seconds). */
export const LIVE_HEART_MS = 20_000;
export const liveBpm = (last: { bpm: number; at: number } | null | undefined, now: number) => (last && now - last.at <= LIVE_HEART_MS ? last.bpm : null);
