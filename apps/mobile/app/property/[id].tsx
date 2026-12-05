import { Stack, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, View } from "react-native";
import { FormScroll } from "@/components/FormScroll";
import { Body, Chip, ErrorText, Text, useColors } from "@/components/ui";
import { errorText } from "@/core/errors";
import { confirm } from "@/core/platform/confirm";
import { PhotoStrip } from "@/core/photos/PhotoStrip";
import { reApi, type Property } from "@/modules/realestate/api";
import { HouseSection } from "@/modules/realestate/HouseSection";

/** A house in an older real-estate group (open houses now live in the route as "home" places). */
export default function PropertyScreen() {
  const { id, existing } = useLocalSearchParams<{ id: string; existing?: string }>();
  const { t } = useTranslation();
  const c = useColors();
  const [p, setP] = useState<Property | null>(null);
  const [error, setError] = useState("");
  const [photoKey, setPhotoKey] = useState(0);
  useFocusEffect(useCallback(() => setPhotoKey((k) => k + 1), []));

  const remove = async () => {
    if (!(await confirm(t("realestate:detail.confirmDelete"), t("common.delete"), t("common.cancel")))) return;
    try {
      await reApi.remove(id);
      router.back();
    } catch (e) {
      setError(errorText(t, e));
    }
  };

  return (
    <FormScroll testID="property" style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 820, width: "100%", alignSelf: "center" }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t("realestate:detail.title") }} />
      {existing ? <Body muted>{t("realestate:new.existing")}</Body> : null}
      {p && (
        <Text testID="property-address" style={{ color: c.text, fontSize: 22, fontWeight: "700" }}>
          {p.address}
        </Text>
      )}
      {p?.memo ? <Body>{p.memo}</Body> : null}
      {p && (
        <View style={{ flexDirection: "row" }}>
          <Chip label={t("realestate:detail.maps")} onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}`)} />
        </View>
      )}
      <HouseSection id={id} onLoaded={setP} />
      <Text style={{ color: c.muted, fontSize: 14, fontWeight: "700", marginTop: 6 }}>{t("realestate:detail.photos")}</Text>
      <PhotoStrip key={photoKey} itemId={id} />
      {p?.canDelete && (
        <View style={{ flexDirection: "row", marginTop: 12 }}>
          <Chip label={t("realestate:detail.delete")} onPress={remove} />
        </View>
      )}
      <ErrorText>{error}</ErrorText>
    </FormScroll>
  );
}
