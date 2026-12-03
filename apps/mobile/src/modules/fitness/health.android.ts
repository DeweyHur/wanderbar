import { heartStats, type HealthSession, type WatchSummary } from "@wanderbar/route";
import { Linking } from "react-native";
import {
  ExerciseSegmentType,
  ExerciseType,
  SdkAvailabilityStatus,
  aggregateRecord,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  insertRecords,
  openHealthConnectSettings,
  readRecords,
  requestPermission,
} from "react-native-health-connect";

/**
 * Health Connect on Android: finished workouts are written as exercise sessions (Samsung Health syncs them
 * from there), and the heart rate and calories a watch recorded during the workout are read back for the
 * summary. Nothing here goes to our server.
 */
export const healthSupported = true;
export type HealthState = "unavailable" | "needsInstall" | "off" | "on";

const PERMISSIONS = [
  { accessType: "write", recordType: "ExerciseSession" },
  { accessType: "read", recordType: "HeartRate" },
  { accessType: "read", recordType: "ActiveCaloriesBurned" },
  // The Wanderbar watch app's heart rate and calories, saved with the workout.
  { accessType: "write", recordType: "HeartRate" },
  { accessType: "write", recordType: "ActiveCaloriesBurned" },
] as const;

let ready: Promise<boolean> | null = null;
const init = () => (ready ??= initialize().catch(() => false));

export async function healthState(): Promise<HealthState> {
  try {
    const status = await getSdkStatus();
    if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE) return "unavailable";
    if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return "needsInstall";
    if (!(await init())) return "unavailable";
    const granted = await getGrantedPermissions();
    // Every permission we ask for, so a new one (the watch's heart rate) brings the connect card back once.
    const all = PERMISSIONS.every((want) => granted.some((p) => p.recordType === want.recordType && p.accessType === want.accessType));
    return all ? "on" : "off";
  } catch {
    return "unavailable";
  }
}

/** Health Connect's own permission screen; true when saving workouts is allowed. */
export async function connectHealth() {
  try {
    if (!(await init())) return false;
    const granted = await requestPermission([...PERMISSIONS]);
    return granted.some((p) => "recordType" in p && p.recordType === "ExerciseSession" && p.accessType === "write");
  } catch {
    return false;
  }
}

export function openHealthSettings() {
  try {
    openHealthConnectSettings();
  } catch {
    // Older phones: the Health Connect app in the Play Store.
    Linking.openURL("market://details?id=com.google.android.apps.healthdata").catch(() => {});
  }
}

/**
 * Writes the workout (once: the workout id is the record's client id, so sending it again replaces it).
 * If Health Connect refuses the per-set segments, the session goes without them.
 */
export async function saveSession(s: HealthSession) {
  if (!(await init())) return false;
  const base = {
    recordType: "ExerciseSession" as const,
    // Samsung Health showed "strength training" as "Other workout"; weightlifting may land on its weights category.
    exerciseType: ExerciseType.WEIGHTLIFTING,
    startTime: s.startTime,
    endTime: s.endTime,
    title: s.title,
    notes: s.notes,
    metadata: { clientRecordId: s.id, clientRecordVersion: Date.now() },
  };
  const segments = s.segments.map((x) => ({ startTime: x.startTime, endTime: x.endTime, segmentType: ExerciseSegmentType[x.kind], repetitions: x.repetitions }));
  try {
    await insertRecords([{ ...base, segments }]);
    return true;
  } catch {
    try {
      await insertRecords([base]);
      return true;
    } catch {
      return false;
    }
  }
}

/** Heart rate (average, highest) and active calories during the workout, if a watch recorded them. */
export async function readWorkoutBody(from: string, to: string) {
  const timeRangeFilter = { operator: "between" as const, startTime: from, endTime: to };
  const out: { heart: { avg: number; max: number } | null; kcal: number | null } = { heart: null, kcal: null };
  if (!(await init())) return out;
  try {
    const { records } = await readRecords("HeartRate", { timeRangeFilter });
    const h = heartStats(records.flatMap((r) => r.samples));
    out.heart = h && { avg: h.avg, max: h.max };
  } catch {}
  try {
    const agg = await aggregateRecord({ recordType: "ActiveCaloriesBurned", timeRangeFilter });
    const kcal = Math.round(agg.ACTIVE_CALORIES_TOTAL.inKilocalories);
    out.kcal = kcal > 0 ? kcal : null;
  } catch {}
  return out;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The watch app's heart rate samples and calories for a workout (ids keep a re-send from duplicating them). */
export async function saveWatchBody(s: WatchSummary) {
  if (!(await init())) return false;
  const version = Date.now();
  const records: Parameters<typeof insertRecords>[0] = [];
  if (s.samples.length) {
    const first = s.samples[0][0];
    const last = s.samples[s.samples.length - 1][0];
    records.push({
      recordType: "HeartRate",
      startTime: iso(first),
      endTime: iso(Math.max(last, first) + 1000),
      samples: s.samples.map(([t, bpm]) => ({ time: iso(t), beatsPerMinute: bpm })),
      metadata: { clientRecordId: `${s.workoutId}-hr`, clientRecordVersion: version },
    });
  }
  if (s.kcal) {
    records.push({
      recordType: "ActiveCaloriesBurned",
      startTime: iso(s.startedAt),
      endTime: iso(s.endedAt),
      energy: { unit: "kilocalories", value: s.kcal },
      metadata: { clientRecordId: `${s.workoutId}-kcal`, clientRecordVersion: version },
    });
  }
  if (!records.length) return true;
  try {
    await insertRecords(records);
    return true;
  } catch {
    return false;
  }
}

/** Every heart-rate sample in a time range (a workout), oldest first, for the history chart. */
export async function readHeartSamples(from: string, to: string) {
  if (!(await init())) return [];
  try {
    const { records } = await readRecords("HeartRate", { timeRangeFilter: { operator: "between", startTime: from, endTime: to } });
    return records
      .flatMap((r) => r.samples)
      .map((s) => ({ time: Date.parse(s.time), bpm: s.beatsPerMinute }))
      .sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}
