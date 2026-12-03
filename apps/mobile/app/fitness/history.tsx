import { heartColumns, heartStats, workoutSummary, type DoneSet } from "@wanderbar/route";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import { FormScroll } from "@/components/FormScroll";
import { Body, Card, ErrorText, Loading, Text, useColors } from "@/components/ui";
import { errorText } from "@/core/errors";
import { fitApi, type PastWorkout } from "@/modules/fitness/api";
import { setText, volumeText, whenText } from "@/modules/fitness/format";
import { healthState, healthSupported, readHeartSamples, readWorkoutBody } from "@/modules/fitness/health";

/** My finished workouts here: each one's sets by exercise, and (Android) the watch's heart rate from Health Connect. */
export default function HistoryScreen() {
  const { group: groupId } = useLocalSearchParams<{ group: string }>();
  const { t, i18n } = useTranslation();
  const c = useColors();
  const [list, setList] = useState<PastWorkout[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fitApi.myWorkouts(groupId).then(
      (r) => {
        setList(r.workouts);
        setOpen(r.workouts[0]?.id ?? null);
      },
      (e) => setError(errorText(t, e)),
    );
  }, [groupId, t]);

  if (!list) return error ? <ErrorText>{error}</ErrorText> : <Loading />;
  return (
    <FormScroll testID="workout-history" style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <Stack.Screen options={{ title: t("fitness:home.history") }} />
      {list.length === 0 ? <Body muted>{t("fitness:history.empty")}</Body> : null}
      {list.map((w) => {
        const sum = workoutSummary(w);
        const expanded = open === w.id;
        return (
          <Pressable key={w.id} testID="past-workout" accessibilityRole="button" onPress={() => setOpen(expanded ? null : w.id)}>
            <Card>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "700" }}>{w.dayName}</Text>
              <Body muted>
                {[whenText(w.startedAt, i18n.language), t("fitness:home.minutes", { n: sum.minutes }), t("fitness:home.sets", { count: sum.sets }), volumeText(sum.volume)].join(" · ")}
              </Body>
              {expanded ? <Detail w={w} /> : null}
            </Card>
          </Pressable>
        );
      })}
      <ErrorText>{error}</ErrorText>
    </FormScroll>
  );
}

/** Sets by exercise in the order they were done, then heart rate. */
function Detail({ w }: { w: PastWorkout }) {
  const { t } = useTranslation();
  const c = useColors();
  const byName = new Map<string, DoneSet[]>();
  for (const s of w.sets) byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  return (
    <View testID="workout-detail" style={{ gap: 8, marginTop: 6 }}>
      {[...byName].map(([name, sets]) => (
        <View key={name} style={{ gap: 2 }}>
          <Text style={{ color: c.text, fontWeight: "700" }}>{name}</Text>
          <Text style={{ color: c.text }}>{sets.map(setText).join(", ")}</Text>
        </View>
      ))}
      {healthSupported && w.endedAt ? <HeartChart from={w.startedAt} to={w.endedAt} /> : null}
      {!healthSupported ? <Body muted>{t("fitness:history.noHeart")}</Body> : null}
    </View>
  );
}

const COLUMNS = 48;

/** Heart rate over the workout (Health Connect: our watch app, or Samsung Health's own), with average, max and calories. */
function HeartChart({ from, to }: { from: string; to: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const [data, setData] = useState<{ cols: (number | null)[]; min: number | null; max: number | null; avg: number | null; top: number | null; kcal: number | null } | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      if ((await healthState()) !== "on") return live && setData({ cols: [], min: null, max: null, avg: null, top: null, kcal: null });
      const samples = await readHeartSamples(from, to);
      const body = await readWorkoutBody(from, to);
      const cols = heartColumns(samples, Date.parse(from), Date.parse(to), COLUMNS);
      const stats = heartStats(samples.map((s) => ({ beatsPerMinute: s.bpm })));
      if (live) setData({ ...cols, avg: stats?.avg ?? body.heart?.avg ?? null, top: stats?.max ?? body.heart?.max ?? null, kcal: body.kcal });
    })();
    return () => {
      live = false;
    };
  }, [from, to]);
  if (!data) return null;
  if (data.min == null && data.avg == null) return <Body muted>{t("fitness:history.noHeart")}</Body>;
  const lo = Math.max(40, (data.min ?? 60) - 10);
  const hi = (data.max ?? 160) + 5;
  return (
    <View testID="heart-chart" style={{ gap: 6, marginTop: 6 }}>
      <Text style={{ color: c.text, fontWeight: "700" }}>
        ♥ {[data.avg != null ? t("fitness:history.avg", { n: data.avg }) : null, data.top != null ? t("fitness:history.max", { n: data.top }) : null, data.kcal ? t("fitness:workout.health.kcalValue", { n: data.kcal }) : null].filter(Boolean).join(" · ")}
      </Text>
      {data.cols.some((v) => v != null) ? (
        <View style={{ flexDirection: "row", alignItems: "flex-end", height: 80, gap: 1 }}>
          {data.cols.map((v, i) => (
            <View key={i} style={{ flex: 1, height: v == null ? 2 : Math.max(4, ((v - lo) / (hi - lo)) * 80), backgroundColor: v == null ? c.pinkSoft : c.pink, borderRadius: 2 }} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
