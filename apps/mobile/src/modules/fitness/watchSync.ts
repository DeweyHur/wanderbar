import { liveBpm, parseWatchMessage, type WatchSummary } from "@wanderbar/route";
import { healthState, saveWatchBody } from "./health";
import { onWatchMessage, watchSend, watchSupported } from "./watch";

/**
 * What the watch sent back: whether it's recording each workout, and after a workout its heart rate and
 * calories. Those go to Health Connect (so Samsung Health has them) and are acknowledged, so the watch drops
 * its copy; until then it sends them again whenever the phone asks.
 */
type WatchStatus = "recording" | "other_app" | "no_permission" | "failed";
const bodies = new Map<string, WatchSummary>();
const statuses = new Map<string, WatchStatus>();
/** Workouts whose watch said its notifications are off (it can't buzz at the end of a rest). */
const mute = new Set<string>();
const live = new Map<string, { bpm: number; at: number }>();
const subscribers = new Set<() => void>();
let listening = false;
const notify = () => subscribers.forEach((s) => s());

export function startWatchSync() {
  if (listening || !watchSupported) return;
  listening = true;
  onWatchMessage(async (raw) => {
    const m = parseWatchMessage(raw);
    if (!m) return;
    if (m.type === "hr") {
      live.set(m.workoutId, { bpm: m.bpm, at: m.at });
      return notify();
    }
    if (m.type === "watch_status") {
      statuses.set(m.workoutId, m.status);
      if (m.alerts === false) mute.add(m.workoutId);
      else mute.delete(m.workoutId);
      return notify();
    }
    bodies.set(m.workoutId, m);
    notify();
    if ((await healthState()) === "on") await saveWatchBody(m);
    await watchSend({ type: "ack", workoutId: m.workoutId });
  });
}

/** Ask the watch for anything it couldn't deliver (the phone app was closed when the workout ended). */
export const askWatch = () => (watchSupported ? watchSend({ type: "sync" }) : Promise.resolve(false));

export const watchBody = (workoutId: string) => bodies.get(workoutId) ?? null;
export const watchStatus = (workoutId: string) => statuses.get(workoutId) ?? null;
/** The watch is recording and will buzz at the end of a rest itself (then the phone stays quiet). */
export const watchAlerts = (workoutId: string) => statuses.get(workoutId) === "recording" && !mute.has(workoutId);
/** The watch's heart rate right now, or null when it hasn't sent one lately. */
export const liveHeart = (workoutId: string, now = Date.now()) => liveBpm(live.get(workoutId), now);

export function subscribeWatch(cb: () => void) {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}
