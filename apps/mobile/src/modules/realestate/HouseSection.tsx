import { CHECK_KEYS, pricePerSqft, SCORE_KEYS, scoreAverage } from "@wanderbar/route";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View } from "react-native";
import { Body, Button, Card, Chip, ErrorText, Field, Loading, Text, useColors } from "@/components/ui";
import { errorText } from "@/core/errors";
import { reApi, type Property, type Tour } from "./api";
import { factsLine, money, numText, parseNum, SectionTitle, StageBadge, StagePicker } from "./parts";

/** Today on this device, YYYY-MM-DD. */
const localToday = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const LINK_LABEL = { zillow: "Zillow", redfin: "Redfin", realtor: "Realtor.com" } as const;

/** Opens my visit to this house today (starting one if there's none yet). */
export async function openVisit(houseId: string, known?: Tour[]) {
  const tours = known ?? (await reApi.get(houseId)).tours;
  const today = localToday();
  const mine = tours.find((x) => x.mine && x.visitedOn === today);
  const id = mine?.id ?? (await reApi.startTour(houseId)).id;
  router.push({ pathname: "/tour/[id]", params: { id } });
}

/**
 * A house to see: listing facts and links, the visit button, where it stands, everyone's visits.
 * Shown on a "home" place (and so on its route stop) and on an older real-estate group's house page.
 */
export function HouseSection({ id, onLoaded }: { id: string; onLoaded?: (p: Property) => void }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const [p, setP] = useState<Property | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useFocusEffect(
    useCallback(() => {
      reApi.get(id).then(
        (x) => {
          setP(x);
          setError("");
          onLoaded?.(x);
        },
        (e) => setError(errorText(t, e)),
      );
    }, [id, t]), // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (!p) return error ? <ErrorText>{error}</ErrorText> : <Loading />;

  const update = async (e: Parameters<typeof reApi.update>[1]) => {
    setError("");
    try {
      setP(await reApi.update(id, e));
      return true;
    } catch (err) {
      setError(errorText(t, err));
      return false;
    }
  };
  const mineToday = p.tours.find((x) => x.mine && x.visitedOn === localToday());
  const visit = async () => {
    setBusy(true);
    try {
      await openVisit(id, p.tours);
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  const ppsf = pricePerSqft(p.price, p.sqft);
  const extra = [
    ppsf ? t("realestate:facts.perSqft", { n: ppsf }) : "",
    p.yearBuilt ? t("realestate:facts.built", { year: p.yearBuilt }) : "",
    p.hoaMonthly ? t("realestate:facts.hoa", { n: money(p.hoaMonthly, i18n.language) }) : "",
    p.lotSqft ? `${t("realestate:facts.lotSqft")} ${p.lotSqft.toLocaleString("en-US")}` : "",
  ].filter(Boolean);

  return (
    <View testID="house" style={{ gap: 12 }}>
      <StageBadge stage={p.stage} />
      {factsLine(t, i18n.language, p) ? <Text style={{ color: c.text, fontSize: 16 }}>{factsLine(t, i18n.language, p)}</Text> : null}
      {extra.length > 0 && <Body muted>{extra.join(" · ")}</Body>}
      {p.openHouse ? <Body>🕐 {t("realestate:facts.openHouse")}: {p.openHouse}</Body> : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {p.links.map((l) => (
          <Chip key={l.id} label={LINK_LABEL[l.kind] ?? l.kind} onPress={() => Linking.openURL(l.url)} />
        ))}
        <Chip label={t("realestate:detail.edit")} selected={editing} onPress={() => setEditing(!editing)} />
      </View>
      {editing && <EditFacts p={p} onSave={async (e) => (await update(e)) && setEditing(false)} />}

      <Button label={mineToday ? t("realestate:detail.continueTour") : `📝 ${t("realestate:detail.startTour")}`} busy={busy} onPress={visit} />

      <SectionTitle>{t("realestate:detail.stage")}</SectionTitle>
      <StagePicker value={p.stage} onChange={(stage) => update({ stage })} />
      {p.stage === "rejected" && <RejectReason value={p.rejectReason} onSave={(rejectReason) => update({ rejectReason })} />}

      <SectionTitle>{t("realestate:detail.tours")}</SectionTitle>
      {p.tours.length === 0 && <Body muted>{t("realestate:detail.noTours")}</Body>}
      {p.tours.map((x) => (
        <TourCard key={x.id} tour={x} />
      ))}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

function RejectReason({ value, onSave }: { value: string; onSave: (s: string) => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState(value);
  return (
    <View style={{ gap: 6 }}>
      <Field label={t("realestate:detail.rejectReason")} value={v} onChangeText={setV} onSubmitEditing={() => onSave(v)} />
      {v !== value && (
        <View style={{ flexDirection: "row" }}>
          <Chip label={t("realestate:detail.save")} onPress={() => onSave(v)} />
        </View>
      )}
    </View>
  );
}

function EditFacts({ p, onSave }: { p: Property; onSave: (e: Parameters<typeof reApi.update>[1]) => void }) {
  const { t } = useTranslation();
  const [address, setAddress] = useState(p.address);
  const [f, setF] = useState({
    price: numText(p.price),
    beds: numText(p.beds),
    baths: numText(p.baths),
    sqft: numText(p.sqft),
    lotSqft: numText(p.lotSqft),
    yearBuilt: numText(p.yearBuilt),
    hoaMonthly: numText(p.hoaMonthly),
  });
  const [openHouse, setOpenHouse] = useState(p.openHouse);
  const [memo, setMemo] = useState(p.memo);
  const [url, setUrl] = useState("");
  const [bad, setBad] = useState(false);
  const field = (k: keyof typeof f, basis = 110) => (
    <View key={k} style={{ flexBasis: basis, flexGrow: 1 }}>
      <Field label={t(`realestate:facts.${k}`)} value={f[k]} onChangeText={(v) => setF({ ...f, [k]: v })} />
    </View>
  );
  const save = () => {
    const nums = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, parseNum(v, !(k === "beds" || k === "baths"))]));
    if (Object.values(nums).some((v) => v === undefined)) return setBad(true);
    setBad(false);
    onSave({ ...(nums as Record<string, number | null>), ...(address.trim() !== p.address ? { address: address.trim() } : {}), openHouse, memo, ...(url.trim() ? { url: url.trim() } : {}) });
  };
  return (
    <Card>
      <Field label={t("realestate:new.address")} value={address} onChangeText={setAddress} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
        {field("price", 160)}
        {field("beds", 70)}
        {field("baths", 70)}
        {field("sqft")}
        {field("lotSqft")}
        {field("yearBuilt")}
        {field("hoaMonthly")}
      </View>
      <Field label={t("realestate:facts.openHouse")} value={openHouse} onChangeText={setOpenHouse} placeholder={t("realestate:facts.openHousePlaceholder")} />
      <Field label={t("realestate:facts.memo")} value={memo} onChangeText={setMemo} multiline />
      <Field label={t("realestate:detail.addLink")} value={url} onChangeText={setUrl} placeholder="https://www.redfin.com/…" />
      {bad && <ErrorText>{t("realestate:new.badNumbers")}</ErrorText>}
      <Button label={t("realestate:detail.save")} onPress={save} />
    </Card>
  );
}

function TourCard({ tour }: { tour: Tour }) {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${tour.visitedOn}T00:00:00Z`));
  const avg = scoreAverage(tour.scores);
  const scored = SCORE_KEYS.filter((k) => tour.scores[k] != null);
  const checks = CHECK_KEYS.filter((k) => tour.checks[k] != null);
  return (
    <Card testID="tour-card">
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: c.text, fontWeight: "700", fontSize: 16, flex: 1 }}>{t("realestate:tour.by", { name: tour.name, date })}</Text>
        {tour.overall != null && <Text style={{ color: c.accent, fontWeight: "700", fontSize: 18 }}>{t("realestate:tour.outOf", { score: tour.overall })}</Text>}
      </View>
      {tour.quick && <Body>{t(`realestate:quick.${tour.quick}`)}</Body>}
      {tour.pros ? <Body>👍 {tour.pros}</Body> : null}
      {tour.cons ? <Body>⚠️ {tour.cons}</Body> : null}
      {scored.length > 0 && (
        <Body muted>
          {avg != null ? `★ ${avg} · ` : ""}
          {scored.map((k) => `${t(`realestate:score.${k}`)} ${tour.scores[k]}`).join(" · ")}
        </Body>
      )}
      {checks.length > 0 && <Body muted>{checks.map((k) => `${tour.checks[k] ? "✓" : "✗"} ${t(`realestate:check.${k}`)}`).join("  ")}</Body>}
      {Object.entries(tour.roomNotes).map(([room, note]) => (note ? <Body key={room} muted>{`${t(`realestate:room.${room}`)}: ${note}`}</Body> : null))}
      {tour.agent ? <Body muted>{`${t("realestate:tour.agent")}: ${tour.agent}`}</Body> : null}
      {tour.heard ? <Body muted>{`${t("realestate:tour.heard")}: ${tour.heard}`}</Body> : null}
      {tour.mine && (
        <View style={{ flexDirection: "row" }}>
          <Chip label={t("realestate:tour.edit")} onPress={() => router.push({ pathname: "/tour/[id]", params: { id: tour.id } })} />
        </View>
      )}
    </Card>
  );
}
