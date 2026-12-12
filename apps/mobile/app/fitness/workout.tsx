import {
  adjustRest,
  allDone,
  closeExercise,
  completeSet,
  currentSet,
  editLastSet,
  exerciseDone,
  finishWorkout,
  nextDay,
  openExercise,
  plannedWeight,
  restClock,
  secondsLeft,
  setsDone,
  startTimed,
  tick,
  workoutSummary,
  healthSession,
  watchState,
  sameWatchState,
  type WatchState,
  type DoneSet,
  type Workout,
} from "@wanderbar/route";
import { Stack, useLocalSearchParams } from "expo-router";
import { router } from "@/core/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import { useGroupLook } from "@/core/groupLook";
import { FormScroll } from "@/components/FormScroll";
import { Body, Button, Card, Chip, Loading, Text, TextInput, useColors } from "@/components/ui";
import { confirm } from "@/core/platform/confirm";
import { fitApi, type FitnessHome } from "@/modules/fitness/api";
import { BigButton } from "@/modules/fitness/FitnessHome";
import { setsText, targetText, volumeText } from "@/modules/fitness/format";
import { healthState, readWorkoutBody, saveSession } from "@/modules/fitness/health";
import { liveNotice } from "@/modules/fitness/liveNotice";
import { buzz, cancelRest, prepareRestAlarm, scheduleRest } from "@/modules/fitness/restAlarm";
import { workoutStore } from "@/modules/fitness/store";
import { watchSend } from "@/modules/fitness/watch";
import { liveHeart, startWatchSync, subscribeWatch, watchBody, watchStatus } from "@/modules/fitness/watchSync";

/**
 * Today's workout: pick any exercise (the machine may be taken) → "Set 2 of 4" with one big button →
 * rest countdown (a notification when it's over) → next set … → finish, and what's next in the cycle.
 */
export default function WorkoutScreen() {
  const { group: groupId } = useLocalSearchParams<{ group: string }>();
  const { t } = useTranslation();
  const c = useColors();
  const [w, setW] = useState<Workout | null>(null);
  const [missing, setMissing] = useState(false);
  const [synced, setSynced] = useState(true);
  const [home, setHome] = useState<FitnessHome | null>(null);
  const [now, setNow] = useState(() => new Date());
  const latest = useRef<Workout | null>(null);
  // The watch app mirrors the screen (set, rest end time); only changes are sent.
  const sentToWatch = useRef<WatchState | null>(null);
  const [, setWatchTick] = useState(0);
  useEffect(() => {
    startWatchSync();
    return subscribeWatch(() => setWatchTick((n) => n + 1));
  }, []);
  // Health Connect, once the workout is done: saved there, then the watch's heart rate and calories.
  const [health, setHealth] = useState<{ saved: boolean | null; heart: { avg: number; max: number } | null; kcal: number | null; checked: boolean }>({ saved: null, heart: null, kcal: null, checked: false });
  const readBody = useCallback(async (from: string, to: string) => {
    const body = await readWorkoutBody(from, to);
    setHealth((h) => ({ ...h, ...body, checked: true }));
  }, []);
  const endedAt = w?.endedAt ?? null;
  useEffect(() => {
    const done = latest.current;
    if (!done?.endedAt) return;
    let live = true;
    (async () => {
      if ((await healthState()) !== "on") return;
      const base = healthSession(done);
      // A short summary in the title, in case Samsung Health shows it ("Legs · abs · 4 exercises, 15 sets").
      const session = base && {
        ...base,
        title: t("fitness:workout.health.title", { day: done.dayName, exercises: new Set(done.sets.map((x) => x.exerciseId)).size, sets: done.sets.length }),
      };
      const saved = session ? await saveSession(session) : null;
      if (live) setHealth((h) => ({ ...h, saved }));
      if (live) await readBody(done.startedAt, done.endedAt!);
    })();
    return () => {
      live = false;
    };
  }, [endedAt, readBody, t]);
  useGroupLook(groupId);

  /** Android: the notification that stays up for the whole workout (with the rest countdown in it). */
  const showNotice = useCallback(
    (x: Workout) => {
      if (!liveNotice.supported) return;
      if (x.endedAt) return liveNotice.hide();
      const cur = currentSet(x);
      const url = `wanderbar://fitness/workout?group=${groupId}`;
      const base = { url, overTitle: t("fitness:workout.restOverTitle"), restEndsAt: 0, goText: "" };
      if (!cur || !x.phase) return liveNotice.show({ ...base, title: x.dayName, text: t("fitness:workout.notice.list", { count: x.sets.length }), overText: "" });
      const e = cur.exercise;
      const at = { n: cur.set, total: cur.total };
      const content = {
        ...base,
        title: e.name,
        overText: t("fitness:workout.restOverBody", { name: e.name, ...at }),
        goText: t("fitness:workout.notice.go", at),
      };
      if (x.phase.kind === "rest") return liveNotice.show({ ...content, text: t("fitness:workout.notice.resting", at), restEndsAt: Date.parse(x.phase.endsAt) });
      if (x.phase.kind === "timed") return liveNotice.show({ ...content, text: `${t("fitness:workout.setOf", at)} · ${t("fitness:workout.holding")}` });
      liveNotice.show({ ...content, text: `${t("fitness:workout.setOf", at)} · ${targetText(t, { ...e, weight: plannedWeight(x, e) })}` });
    },
    [groupId, t],
  );

  useEffect(() => {
    workoutStore.load(groupId).then((s) => {
      if (!s) return setMissing(true);
      latest.current = s.workout;
      setW(s.workout);
      showNotice(s.workout);
      setSynced(s.synced);
    });
    fitApi.home(groupId).then(setHome, () => {});
    prepareRestAlarm(t("fitness:workout.channel")).catch(() => {});
  }, [groupId, t, showNotice]);

  /** Every change: on the phone first, then to the server (which may fail at the gym; it's retried). */
  const commit = useCallback(
    (next: Workout) => {
      const before = latest.current;
      if (next === before) return;
      latest.current = next;
      setW(next);
      workoutStore.save(groupId, { workout: next, synced: false });
      showNotice(next);
      const restChanged = next.phase?.kind === "rest" ? !(before?.phase?.kind === "rest" && before.phase.endsAt === next.phase.endsAt) : before?.phase?.kind === "rest";
      if (restChanged) {
        // The phone always says when a rest is over (the watch only counts down). On Android the workout
        // notification does it (native alarm); elsewhere a scheduled notification.
        if (next.phase?.kind === "rest" && !liveNotice.supported) {
          const cur = currentSet(next)!;
          scheduleRest(new Date(next.phase.endsAt), {
            title: t("fitness:workout.restOverTitle"),
            body: t("fitness:workout.restOverBody", { name: cur.exercise.name, n: cur.set, total: cur.total }),
            path: `/fitness/workout?group=${groupId}`,
          });
        } else cancelRest();
      }
      if (next.endedAt && !before?.endedAt) watchSend({ type: "finish", workoutId: next.id, endedAt: Date.parse(next.endedAt) });
      else if (!next.endedAt) {
        const mirror = watchState(next, (e) => targetText(t, { ...e, weight: plannedWeight(next, e) }));
        if (!sameWatchState(sentToWatch.current, mirror)) {
          sentToWatch.current = mirror;
          watchSend(mirror);
        }
      }
      const setsChanged = !before || before.sets !== next.sets || before.endedAt !== next.endedAt;
      if (!setsChanged) return;
      fitApi.saveWorkout(next).then(
        () => {
          if (latest.current !== next) return;
          setSynced(true);
          workoutStore.save(groupId, { workout: next, synced: true });
        },
        () => setSynced(false),
      );
    },
    [groupId, t, showNotice],
  );

  // The clock: finishes timed sets and rests, even ones that ran out while the app was closed.
  useEffect(() => {
    if (!w || w.endedAt) return;
    const id = setInterval(() => {
      const at = new Date();
      setNow(at);
      const cur = latest.current;
      if (!cur) return;
      const next = tick(cur, at);
      if (next !== cur) {
        if (cur.phase?.kind === "rest" && next.phase?.kind === "work") buzz();
        commit(tick(next, at));
      }
    }, 250);
    return () => clearInterval(id);
  }, [w?.id, w?.endedAt, commit]);

  if (missing) {
    return (
      <View style={{ flex: 1, padding: 20, backgroundColor: c.bg }}>
        <Button label={t("fitness:workout.backToGroup")} onPress={() => router.replace({ pathname: "/group/[id]", params: { id: groupId } })} />
      </View>
    );
  }
  if (!w) return <Loading />;

  const lastSets = home?.lastSets ?? {};
  const cur = currentSet(w);
  const left = secondsLeft(w, now);
  const header = <Stack.Screen options={{ title: w.dayName }} />;
  const offline = !synced ? <Body muted>{t("fitness:workout.offline")}</Body> : null;

  // ---- Done for today ----
  if (w.endedAt) {
    // The watch app's numbers when it recorded the workout, else what Health Connect has (from Samsung Health).
    const fromWatch = watchBody(w.id);
    const heart = fromWatch?.avg && fromWatch.max ? { avg: fromWatch.avg, max: fromWatch.max } : health.heart;
    const kcal = fromWatch?.kcal ?? health.kcal;
    const sum = workoutSummary(w);
    const next = home?.routine ? nextDay(home.routine.days, w.dayId) : null;
    const leave = async () => {
      if (synced) await workoutStore.clear(groupId);
      router.replace({ pathname: "/group/[id]", params: { id: groupId } });
    };
    return (
      <FormScroll testID="workout-done" style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 20, gap: 14 }}>
        {header}
        <Text style={{ color: c.text, fontSize: 28, fontWeight: "700", textAlign: "center" }}>{t("fitness:workout.doneTitle", { day: w.dayName })}</Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Stat label={t("fitness:workout.minutes")} value={t("fitness:home.minutes", { n: sum.minutes })} />
          <Stat label={t("fitness:workout.sets")} value={String(sum.sets)} />
          <Stat label={t("fitness:workout.volume")} value={volumeText(sum.volume)} />
        </View>
        {heart || kcal ? (
          <View testID="workout-body" style={{ flexDirection: "row", gap: 10 }}>
            {heart ? <Stat label={t("fitness:workout.health.heart")} value={t("fitness:workout.health.heartValue", heart)} /> : null}
            {kcal ? <Stat label={t("fitness:workout.health.kcal")} value={t("fitness:workout.health.kcalValue", { n: kcal })} /> : null}
          </View>
        ) : health.checked ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Body muted>{t("fitness:workout.health.noHeart")}</Body>
            <Chip label={t("fitness:workout.health.reload")} onPress={() => readBody(w.startedAt, w.endedAt!)} />
          </View>
        ) : null}
        {health.saved != null ? <Body muted>{t(health.saved ? "fitness:workout.health.saved" : "fitness:workout.health.failed")}</Body> : null}
        {next ? (
          <Card highlight testID="next-cycle">
            <Body muted>{t("fitness:workout.nextCycle")}</Body>
            <Text style={{ color: c.text, fontSize: 26, fontWeight: "700" }}>{next.name}</Text>
          </Card>
        ) : null}
        {offline}
        <Button label={t("fitness:workout.backToGroup")} onPress={leave} />
      </FormScroll>
    );
  }

  // ---- The exercise list ----
  if (!cur) {
    const done = allDone(w);
    const finish = () => commit(finishWorkout(w, new Date()));
    const cancel = async () => {
      if (!(await confirm(t("fitness:workout.cancelConfirm"), t("fitness:workout.cancelOk"), t("fitness:workout.keep")))) return;
      await cancelRest();
      liveNotice.hide();
      watchSend({ type: "cancel", workoutId: w.id });
      await fitApi.deleteWorkout(w.id).catch(() => {});
      await workoutStore.clear(groupId);
      router.replace({ pathname: "/group/[id]", params: { id: groupId } });
    };
    const elapsed = Math.max(0, Math.floor((now.getTime() - new Date(w.startedAt).getTime()) / 60_000));
    // The last set of an exercise lands back here: record what was really done.
    const lastSet = w.sets.at(-1);
    const lastEx = lastSet && w.exercises.find((x) => x.id === lastSet.exerciseId);
    return (
      <FormScroll testID="exercise-list" style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 20, gap: 12 }}>
        {header}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Body muted>{t("fitness:workout.elapsed", { n: elapsed })}</Body>
          <Heart bpm={liveHeart(w.id, now.getTime())} />
        </View>
        {watchStatus(w.id) ? <Body muted>{t(`fitness:workout.watch.${watchStatus(w.id)}`)}</Body> : null}
        {lastSet && lastEx ? (
          <JustDid
            set={lastSet}
            label={t("fitness:workout.justDidOf", { name: lastSet.name, n: lastSet.set })}
            step={lastSet.unit === "lb" ? 5 : 2.5}
            onEdit={(patch) => commit(editLastSet(w, lastSet.exerciseId, patch))}
          />
        ) : null}
        {w.exercises.map((e) => {
          const n = setsDone(w, e.id);
          const finished = exerciseDone(w, e);
          const last = setsText(lastSets[e.id]);
          const today = setsText(w.sets.filter((s) => s.exerciseId === e.id));
          return (
            <Pressable
              key={e.id}
              accessibilityRole="button"
              accessibilityLabel={e.name}
              testID={`exercise-${e.id}`}
              disabled={finished}
              onPress={() => commit(openExercise(w, e.id, new Date()))}
              style={{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1.5, borderRadius: 24, padding: 18, gap: 4, opacity: finished ? 0.5 : 1 }}
            >
              <Text style={{ color: c.text, fontSize: 20, fontWeight: "700" }}>
                {finished ? "✓ " : ""}
                {e.name}
              </Text>
              <Text style={{ color: c.text }}>
                {t("fitness:workout.progress", { done: n, total: e.sets })} · {targetText(t, { ...e, weight: plannedWeight(w, e) })}
              </Text>
              {today ? <Text testID="today-sets" style={{ color: c.text }}>{t("fitness:workout.today", { sets: today })}</Text> : null}
              {last ? <Text style={{ color: c.muted }}>{t("fitness:workout.last", { sets: last })}</Text> : null}
            </Pressable>
          );
        })}
        {offline}
        {done ? <BigButton label={t("fitness:workout.finish")} onPress={finish} /> : <Button kind="plain" label={t("fitness:workout.finishEarly")} onPress={finish} />}
        <Chip label={t("fitness:workout.cancel")} onPress={cancel} />
      </FormScroll>
    );
  }

  // ---- One exercise: set / timed set / rest ----
  const e = cur.exercise;
  const phase = w.phase!;
  const lastHere = setsText(lastSets[e.id]);
  const lastOfThis: DoneSet | undefined = [...w.sets].reverse().find((s) => s.exerciseId === e.id);
  const justDid = phase.kind === "rest" ? lastOfThis : undefined;
  const isLast = cur.set >= cur.total;
  const weightStep = e.unit === "lb" ? 5 : 2.5;
  return (
    <View testID="exercise-screen" style={{ flex: 1, backgroundColor: c.bg, padding: 20, gap: 14 }}>
      {header}
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Chip label={`‹ ${t("fitness:workout.back")}`} onPress={() => commit(closeExercise(w))} />
        <Heart bpm={liveHeart(w.id, now.getTime())} />
      </View>
      <Text style={{ color: c.text, fontSize: 24, fontWeight: "700", textAlign: "center" }}>{e.name}</Text>

      {phase.kind === "rest" ? (
        <>
          <Text testID="set-counter" style={{ color: c.muted, fontSize: 22, textAlign: "center" }}>
            {t("fitness:workout.nextSet", { n: cur.set, total: cur.total })}
          </Text>
          <Text accessibilityLabel={t("fitness:workout.rest")} testID="rest-timer" style={{ color: c.text, fontSize: 88, fontWeight: "700", textAlign: "center" }}>
            {restClock(left)}
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "center", gap: 10 }}>
            <Chip label={t("fitness:workout.minus15")} onPress={() => commit(adjustRest(w, -15, new Date()))} />
            <Chip label={t("fitness:workout.plus30")} onPress={() => commit(adjustRest(w, 30, new Date()))} />
          </View>
          {justDid ? <JustDid set={justDid} label={t("fitness:workout.justDid", { n: justDid.set })} step={weightStep} onEdit={(patch) => commit(editLastSet(w, e.id, patch))} /> : null}
        </>
      ) : (
        <>
          <Text testID="set-counter" style={{ color: c.text, fontSize: 56, fontWeight: "700", textAlign: "center" }}>
            {t("fitness:workout.setOf", { n: cur.set, total: cur.total })}
          </Text>
          <Text style={{ color: c.text, fontSize: 20, textAlign: "center" }}>{targetText(t, { ...e, weight: plannedWeight(w, e) })}</Text>
          {/* Up here, not at the bottom edge where a palm or the gesture bar sets it off by mistake. */}
          {phase.kind !== "timed" ? (
            <BigButton
              testID="set-done"
              height={160}
              label={e.target === "time" ? t("fitness:workout.startTimed", { sec: e.seconds ?? 0 }) : isLast || e.restSec <= 0 ? t("fitness:workout.doneLast") : t("fitness:workout.doneSet")}
              onPress={() => commit(e.target === "time" ? startTimed(w, new Date()) : completeSet(w, new Date()))}
            />
          ) : null}
          {/* No rest between sets: the set just done can still be fixed here. */}
          {phase.kind === "work" && lastOfThis ? (
            <JustDid set={lastOfThis} label={t("fitness:workout.justDid", { n: lastOfThis.set })} step={weightStep} onEdit={(patch) => commit(editLastSet(w, e.id, patch))} />
          ) : null}
          {lastHere ? <Text style={{ color: c.muted, textAlign: "center" }}>{t("fitness:workout.last", { sets: lastHere })}</Text> : null}
          {e.note ? <Text style={{ color: c.muted, textAlign: "center" }}>{e.note}</Text> : null}
          {phase.kind === "timed" ? (
            <>
              <Text style={{ color: c.muted, fontSize: 20, textAlign: "center" }}>{t("fitness:workout.holding")}</Text>
              <Text testID="timed-timer" style={{ color: c.text, fontSize: 88, fontWeight: "700", textAlign: "center" }}>
                {restClock(left)}
              </Text>
              <View style={{ flex: 1 }} />
              <BigButton label={t("fitness:workout.endEarly")} height={200} onPress={() => commit(completeSet(w, new Date()))} />
            </>
          ) : null}
        </>
      )}
      {offline}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const c = useColors();
  return (
    <View style={{ flex: 1, backgroundColor: c.card, borderRadius: 18, padding: 12, gap: 2 }}>
      <Text style={{ color: c.muted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: c.text, fontSize: 20, fontWeight: "700" }}>{value}</Text>
    </View>
  );
}

function Stepper({ value, less, more, onChange }: { value: string; less: string; more: string; onChange: (d: number) => void }) {
  const c = useColors();
  const btn = (label: string, sign: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onChange(d)}
      hitSlop={8}
      style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.pinkSoft, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={{ color: c.text, fontSize: 26, fontWeight: "700" }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      {btn(less, "−", -1)}
      <Text style={{ color: c.text, fontSize: 22, fontWeight: "700" }}>{value}</Text>
      {btn(more, "+", 1)}
    </View>
  );
}

/** −/+ by a plate step, or type it in. 0 / empty = bodyweight. */
function WeightStepper({ weight, unit, step, onChange }: { weight: number | null; unit: string; step: number; onChange: (w: number | null) => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const [text, setText] = useState(weight ? String(weight) : "");
  useEffect(() => {
    if ((Number(text) || null) !== weight) setText(weight ? String(weight) : "");
    // Only when it changes from outside (the buttons, the next set).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weight]);
  const btn = (label: string, sign: string, d: number) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onChange(Math.max(0, (weight ?? 0) + d * step) || null)}
      hitSlop={8}
      style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.pinkSoft, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={{ color: c.text, fontSize: 26, fontWeight: "700" }}>{sign}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      {btn(t("fitness:workout.lessWeight"), "−", -1)}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
        <TextInput
          accessibilityLabel={t("fitness:workout.weight", { unit })}
          testID="weight-input"
          value={text}
          placeholder={t("fitness:workout.bodyweight")}
          placeholderTextColor={c.muted}
          keyboardType="decimal-pad"
          onChangeText={(s) => {
            const clean = s.replace(/[^\d.]/g, "");
            setText(clean);
            const n = Number(clean);
            onChange(clean && Number.isFinite(n) && n > 0 ? n : null);
          }}
          style={{ color: c.text, fontSize: 24, minWidth: 64, maxWidth: 120, textAlign: "center", borderBottomWidth: 1.5, borderColor: c.border, paddingVertical: 4 }}
        />
        <Text style={{ color: c.text, fontSize: 20 }}>{unit}</Text>
      </View>
      {btn(t("fitness:workout.moreWeight"), "+", 1)}
    </View>
  );
}

/** The set just done, as it really went: reps (or seconds) and the weight used. */
function JustDid({ set, label, step, onEdit }: { set: DoneSet; label: string; step: number; onEdit: (patch: { reps?: number; seconds?: number; weight?: number | null }) => void }) {
  const { t } = useTranslation();
  return (
    <Card testID="just-did">
      <Body muted>{label}</Body>
      {set.seconds != null ? (
        <Stepper
          value={`${set.seconds}s`}
          less={t("fitness:workout.lessTime")}
          more={t("fitness:workout.moreTime")}
          onChange={(d) => onEdit({ seconds: Math.max(0, (set.seconds ?? 0) + d * 5) })}
        />
      ) : (
        <Stepper
          value={t("fitness:workout.reps", { n: set.reps ?? 0 })}
          less={t("fitness:workout.fewerReps")}
          more={t("fitness:workout.moreReps")}
          onChange={(d) => onEdit({ reps: Math.max(0, (set.reps ?? 0) + d) })}
        />
      )}
      <WeightStepper weight={set.weight} unit={set.unit} step={step} onChange={(weight) => onEdit({ weight })} />
    </Card>
  );
}

/** The watch's heart rate right now (nothing when the watch isn't measuring). */
function Heart({ bpm }: { bpm: number | null }) {
  const c = useColors();
  if (bpm == null) return null;
  return (
    <Text testID="live-heart" accessibilityLabel={`${bpm} bpm`} style={{ color: c.pink, fontSize: 22, fontWeight: "700" }}>
      ♥ {bpm}
    </Text>
  );
}
