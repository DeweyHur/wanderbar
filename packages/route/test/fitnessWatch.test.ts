import { describe, expect, it } from "vitest";
import { completeSet, openExercise, startWorkout, type RoutineDay } from "../src/fitness";
import { parseWatchMessage, sameWatchState, watchStart, watchState } from "../src/fitnessWatch";

const T0 = new Date("2026-12-01T18:00:00Z");
const day: RoutineDay = {
  id: "d",
  name: "Chest · shoulders · triceps",
  exercises: [{ id: "bench", name: "Bench press", sets: 3, target: "reps", reps: 10, seconds: null, weight: 60, unit: "kg", restSec: 90, note: "" }],
};
const target = () => "10 reps · 60 kg";

describe("phone → watch", () => {
  it("start, then the set, then the rest with its end time", () => {
    let w = startWorkout({ id: "w-1", groupId: "g", day, now: T0 });
    expect(watchStart(w)).toEqual({ type: "start", workoutId: "w-1", dayName: "Chest · shoulders · triceps", startedAt: T0.getTime() });
    expect(watchState(w, target)).toMatchObject({ exercise: null, phase: null, set: 0, total: 0, endsAt: null, target: null });
    w = openExercise(w, "bench");
    const work = watchState(w, target);
    expect(work).toEqual({ type: "state", workoutId: "w-1", exercise: "Bench press", set: 1, total: 3, phase: "work", endsAt: null, target: "10 reps · 60 kg" });
    w = completeSet(w, new Date(T0.getTime() + 60_000));
    // During the rest the watch already says the next set, and rings at endsAt on its own.
    expect(watchState(w, target)).toMatchObject({ set: 2, total: 3, phase: "rest", endsAt: T0.getTime() + 150_000 });
    expect(sameWatchState(work, watchState(openExercise(startWorkout({ id: "w-1", groupId: "g", day, now: T0 }), "bench"), target))).toBe(true);
    expect(sameWatchState(null, work)).toBe(false);
  });
});

describe("watch → phone", () => {
  const start = T0.getTime();
  const end = start + 50 * 60_000;
  it("a summary: samples cleaned and sorted, numbers rounded", () => {
    const s = parseWatchMessage({
      type: "summary",
      workoutId: "w-1",
      startedAt: start,
      endedAt: end,
      avg: 118.6,
      max: 162,
      kcal: 311.4,
      samples: [[start + 10_000, 120], [start + 5_000, 95.4], [start + 15_000, 400], ["x", 1], [start - 3_600_000, 100]],
    });
    expect(s).toEqual({ type: "summary", workoutId: "w-1", startedAt: start, endedAt: end, avg: 119, max: 162, kcal: 311, samples: [[start + 5_000, 95], [start + 10_000, 120]] });
  });

  it("missing heart rate is fine; junk is ignored", () => {
    expect(parseWatchMessage({ type: "summary", workoutId: "w-1", startedAt: start, endedAt: end, avg: null, max: null, kcal: null, samples: [] })).toMatchObject({ avg: null, kcal: null, samples: [] });
    expect(parseWatchMessage({ type: "watch_status", workoutId: "w-1", status: "other_app" })).toEqual({ type: "watch_status", workoutId: "w-1", status: "other_app" });
    expect(parseWatchMessage({ type: "watch_status", workoutId: "w-1", status: "recording", alerts: false })).toEqual({ type: "watch_status", workoutId: "w-1", status: "recording", alerts: false });
    expect(parseWatchMessage({ type: "watch_status", workoutId: "w-1", status: "recording", alerts: "no" })).toEqual({ type: "watch_status", workoutId: "w-1", status: "recording" });
    expect(parseWatchMessage({ type: "summary", workoutId: "w-1", startedAt: end, endedAt: start })).toBeNull();
    expect(parseWatchMessage({ type: "summary", workoutId: "../x", startedAt: start, endedAt: end })).toBeNull();
    expect(parseWatchMessage({ type: "nope", workoutId: "w-1" })).toBeNull();
    expect(parseWatchMessage("hi")).toBeNull();
  });
});

describe("live heart rate", () => {
  it("parses and goes stale", async () => {
    const { liveBpm } = await import("../src/fitnessWatch");
    const at = Date.parse("2026-12-02T20:00:00Z");
    expect(parseWatchMessage({ type: "hr", workoutId: "w-1", bpm: 118.4, at })).toEqual({ type: "hr", workoutId: "w-1", bpm: 118, at });
    expect(parseWatchMessage({ type: "hr", workoutId: "w-1", bpm: 999, at })).toBeNull();
    expect(liveBpm({ bpm: 118, at }, at + 5_000)).toBe(118);
    expect(liveBpm({ bpm: 118, at }, at + 60_000)).toBeNull();
    expect(liveBpm(null, at)).toBeNull();
  });
});
