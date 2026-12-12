import { Links, parseSharedText, TESLA_FORMATS, teslaShareText, type Destination } from "@wanderbar/route";
import { Stack, useLocalSearchParams } from "expo-router";
import { router } from "@/core/router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View } from "react-native";
import { Body, Button, Card, Chip, ErrorText, Field, Loading, useColors, Text } from "@/components/ui";
import { errorText } from "@/core/errors";
import { confirm } from "@/core/platform/confirm";
import { canSendToTesla, sendToTesla } from "@/core/platform/tesla";
import { HoursBadge } from "@/modules/food/route/HoursBadge";
import { routeApi, type Stop } from "@/modules/food/route/api";
import { useGoogleAvailable } from "@/modules/food/route/google";
import { useNow, useTeslaFormat } from "@/modules/food/route/hooks";
import { planPhase, today } from "@/modules/food/route/dates";
import { FixedTimeEditor } from "@/modules/food/route/FixedTime";
import { ShareMenu } from "@/modules/food/route/ShareMenu";
import { PlaceSearch } from "@/modules/food/route/PlaceSearch";
import { RestaurantView } from "@/modules/food/restaurants/RestaurantView";
import { FormScroll } from "@/components/FormScroll";

/** Place detail + edit, status actions, and the Tesla format tester (as in the old app). */
export default function StopScreen() {
  const { id: planId, stopId } = useLocalSearchParams<{ id: string; stopId: string }>();
  const { t } = useTranslation();
  const c = useColors();
  const now = useNow();
  const googleAvailable = useGoogleAvailable();
  const [stop, setStop] = useState<Stop | null>(null);
  const [groupId, setGroupId] = useState<string | undefined>();
  /** Past day: a record (went / didn't). Future day: planning, nothing to start yet. Today: live. */
  const [phase, setPhase] = useState<"past" | "today" | "future">("today");
  /** The route's day (fixed times are on it). */
  const [day, setDay] = useState(today());
  const [form, setForm] = useState({ name: "", address: "", mapsUrl: "", hoursRaw: "", memo: "" });
  const [geo, setGeo] = useState<{ lat: number | null; lng: number | null; googlePlaceId: string } | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    routeApi
      .get(planId)
      .then((p) => {
        const s = p.stops.find((x) => x.id === stopId);
        if (!s) return setError(t("errors.not_found"));
        setStop(s);
        setGroupId(p.groupId);
        setPhase(planPhase(p.date));
        setDay(p.date ?? today());
        setForm({ name: s.name, address: s.address, mapsUrl: s.mapsUrl, hoursRaw: s.hoursRaw, memo: s.memo });
      })
      .catch((e) => setError(errorText(t, e)));
  }, [planId, stopId, t]);

  if (!stop) return error ? <View style={{ flex: 1, padding: 20, backgroundColor: c.bg }}><ErrorText>{error}</ErrorText></View> : <Loading />;

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  /** Pasting a whole Google Maps share fills name/address and keeps just the link. */
  const onMapsUrl = (v: string) => {
    if (/\n/.test(v) || (/https?:\/\//.test(v) && !/^https?:\/\/\S+$/.test(v.trim()))) {
      const p = parseSharedText(v);
      setForm((f) => ({ ...f, mapsUrl: p.mapsUrl ?? "", name: f.name || p.name, address: f.address || p.address }));
    } else set("mapsUrl")(v);
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      setStop(await routeApi.updateStop(stop.id, { ...form, ...(geo ?? {}) }));
      setGeo(null);
      setNotice(t("food:stop.saved"));
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setSaving(false);
    }
  };

  const flow = async (action: "setCurrent" | "drop" | "restore" | "complete" | "postpone") => {
    try {
      const stops = await routeApi.flow(planId, { action, stopId: stop.id });
      setStop(stops.find((s) => s.id === stop.id) ?? stop);
      if (action === "setCurrent") router.back();
    } catch (e) {
      setError(errorText(t, e));
    }
  };

  const dest = { ...stop, ...form, ...(geo ?? {}) };
  const removeStop = async () => {
    if (!(await confirm(t("food:route.confirmDeleteStop"), t("common.delete"), t("common.cancel")))) return;
    await routeApi.deleteStop(stop.id).then(() => router.back(), (e) => setError(errorText(t, e)));
  };

  // A restaurant stop is the restaurant's own page with the route controls on top.
  if (stop.itemId)
    return (
      <RestaurantView
        id={stop.itemId}
        refreshKey={stop.status}
        top={
          <Card testID="route-widget" highlight={stop.status === "current"}>
            <Text style={{ color: c.accent, fontSize: 13, fontWeight: "700" }}>
              {t("food:route.inRoute", { status: t(`food:route.status.${stop.status}`) })}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {phase === "today" && stop.status === "current" && <Chip label={t("food:route.done")} onPress={() => flow("complete")} />}
              {phase === "today" && stop.status === "current" && <Chip label={t("food:route.skip")} onPress={() => flow("postpone")} />}
              {phase === "today" && stop.status !== "current" && stop.status !== "done" && <Chip label={t("food:route.goHere")} onPress={() => flow("setCurrent")} />}
              {phase === "today" && (stop.status === "pending" || stop.status === "current") && <Chip label={t("food:route.drop")} onPress={() => flow("drop")} />}
              {phase === "today" && (stop.status === "done" || stop.status === "skipped") && <Chip label={t("food:route.restore")} onPress={() => flow("restore")} />}
              {phase === "past" && <Chip label={stop.status === "done" ? t("food:route.unmarkVisited") : t("food:route.markVisitedShort")} selected={stop.status === "done"} onPress={() => flow(stop.status === "done" ? "restore" : "complete")} />}
              <Chip label={t("food:route.directions")} onPress={() => Linking.openURL(Links.googleDirections(stop.name, stop.address, stop.googlePlaceId))} />
              <Chip label={t("food:route.deleteStop")} onPress={removeStop} />
            </View>
            <FixedTimeEditor stop={stop} day={day} readOnly={phase === "past"} onSaved={(s) => setStop((old) => (old ? { ...old, fixedAt: s.fixedAt } : old))} />
            <TeslaTester dest={stop} onError={setError} />
            <ErrorText>{error}</ErrorText>
          </Card>
        }
      />
    );

  return (
    <FormScroll style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: stop.name }} />
      <Body muted>{phase === "past" ? `${t("food:route.pastStop")} · ${stop.status === "done" ? t("food:route.visited") : t("food:route.notVisited")}` : phase === "future" ? t("food:route.futureStop") : t(`food:route.status.${stop.status}`)}</Body>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {phase === "today" && stop.status !== "current" && stop.status !== "done" && <Chip label={t("food:route.goHere")} onPress={() => flow("setCurrent")} />}
        {phase === "today" && (stop.status === "pending" || stop.status === "current") && <Chip label={t("food:route.drop")} onPress={() => flow("drop")} />}
        {phase === "today" && (stop.status === "done" || stop.status === "skipped") && <Chip label={t("food:route.restore")} onPress={() => flow("restore")} />}
        {phase === "past" && <Chip label={stop.status === "done" ? t("food:route.unmarkVisited") : t("food:route.markVisitedShort")} selected={stop.status === "done"} onPress={() => flow(stop.status === "done" ? "restore" : "complete")} />}
        <Chip label={t("food:route.directions")} onPress={() => Linking.openURL(Links.googleDirections(dest.name, dest.address, dest.googlePlaceId))} />
        <Chip label="Google Maps" onPress={() => Linking.openURL(Links.googlePlace(dest.name, dest.address, dest.googlePlaceId, dest.mapsUrl))} />
      </View>
      <FixedTimeEditor stop={stop} day={day} readOnly={phase === "past"} onSaved={(s) => setStop((old) => (old ? { ...old, fixedAt: s.fixedAt } : old))} />

      {googleAvailable && (
        <PlaceSearch
          label={t("food:stop.searchGoogle")}
          hint={t("food:stop.searchGoogleHint")}
          value={search}
          onChangeText={setSearch}
          near={stop.lat != null && stop.lng != null ? { lat: stop.lat, lng: stop.lng } : null}
          around
          visitedGroupId={groupId}
          onPick={(d) => {
            setSearch("");
            setForm((f) => ({ ...f, name: d.name || f.name, address: d.address, mapsUrl: d.mapsUrl, hoursRaw: d.hoursRaw || f.hoursRaw }));
            setGeo({ lat: d.lat, lng: d.lng, googlePlaceId: d.googlePlaceId });
          }}
        />
      )}
      <Field label={t("food:stop.name")} value={form.name} onChangeText={set("name")} />
      <Field label={t("food:stop.address")} value={form.address} onChangeText={set("address")} />
      <Field label={t("food:stop.mapsUrl")} value={form.mapsUrl} onChangeText={onMapsUrl} hint={t("food:stop.mapsUrlHint")} multiline />
      <Field label={t("food:stop.hours")} value={form.hoursRaw} onChangeText={set("hoursRaw")} hint={t("food:stop.hoursHint")} multiline />
      <HoursBadge hoursRaw={form.hoursRaw} now={now} />
      <Field label={t("food:stop.memo")} value={form.memo} onChangeText={set("memo")} multiline />
      <Button label={t("food:stop.save")} busy={saving} disabled={!form.name.trim()} onPress={save} />
      {notice ? <Body muted>{notice}</Body> : null}
      <ErrorText>{error}</ErrorText>

      <ShareMenu place={dest} onNotice={setNotice} kind="plain" />
      <TeslaTester dest={dest} onError={setError} />

      <Chip label={t("food:route.deleteStop")} onPress={removeStop} />
    </FormScroll>
  );
}

/** Tries each text format on the Tesla app; the one that lands in the car is saved for this phone. */
function TeslaTester({ dest, onError }: { dest: Destination; onError: (s: string) => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const tesla = useTeslaFormat();
  const [tester, setTester] = useState(false);
  return (
    <>
      {canSendToTesla && (
        <View style={{ flexDirection: "row" }}>
          <Chip label={t("food:tesla.tester")} selected={tester} onPress={() => setTester(!tester)} />
        </View>
      )}
      {canSendToTesla && tester && (
        <Card>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: "700" }}>{t("food:tesla.tester")}</Text>
          <Body muted>{t("food:tesla.testerHint")}</Body>
          {TESLA_FORMATS.map((f) => {
            const text = teslaShareText(f, dest);
            const inUse = tesla.format === f;
            return (
              <View key={f} style={{ gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: c.border }}>
                <Text style={{ color: c.text, fontWeight: "600" }}>
                  {t(`food:tesla.format.${f}`)}
                  {inUse ? ` · ${t("food:tesla.inUse")}` : ""}
                </Text>
                <Text style={{ color: c.muted, fontFamily: "monospace", fontSize: 13 }}>{text ?? t("food:tesla.unavailable")}</Text>
                {text && (
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Chip label={t("food:tesla.send")} onPress={() => sendToTesla(text)} />
                    {!inUse && <Chip label={t("food:tesla.useThis")} onPress={() => tesla.save(f).catch((e) => onError(errorText(t, e)))} />}
                  </View>
                )}
              </View>
            );
          })}
        </Card>
      )}

    </>
  );
}
