// Crash reporting first, so errors while the rest of the app loads are reported too.
import "@/core/crashReporter";
import "@/core/i18n";
import { Stack, router, usePathname } from "expo-router";
import { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { useTranslation } from "react-i18next";
import {
  IncomingShareProvider,
  useIncomingShare,
} from "@/core/platform/shareIntent";
import { SessionProvider, useSession } from "@/core/session";
import { handleTaps, refreshNotifications, startReminderSync, syncReminders } from "@/core/notifications";
import { AppState, Platform, Pressable, ScrollView, Text as RNText } from "react-native";
import { installCrashHandler, reportCrash } from "@/core/crash";
import { Jua_400Regular } from "@expo-google-fonts/jua";
import { GowunDodum_400Regular } from "@expo-google-fonts/gowun-dodum";
import { useFonts } from "expo-font";
import { ThemeProvider, useColors, useFontSet } from "@/components/ui";
import { UpdateGate } from "@/core/UpdateGate";

/** A share from another app (Android intent / iOS extension) opens the share screen. */
function ShareRedirect() {
  const { share } = useIncomingShare();
  const path = usePathname();
  useEffect(() => {
    if (share && path !== "/share") router.push("/share");
  }, [share, path]);
  return null;
}

/** Signed in: keep reminders scheduled (on start, on return to the app, after changes) and open tapped notifications. */
function Notifications() {
  const { state } = useSession();
  const signedIn = state.status === "signedIn";
  useEffect(() => {
    if (!signedIn) return;
    refreshNotifications();
    const stopSync = startReminderSync();
    const stopTaps = handleTaps();
    const sub = AppState.addEventListener("change", (s) => s === "active" && syncReminders(false).catch(() => {}));
    return () => {
      stopSync();
      stopTaps();
      sub.remove();
    };
  }, [signedIn]);
  return null;
}

installCrashHandler();

/** Instead of closing, a screen that fails shows what went wrong (and the server log gets it). */
/**
 * Web, after a new deploy: a page opened on the old version asks for code that's no longer there. Loading the
 * page again gets the new version. Once per minute at most, so a real bug can't reload forever.
 */
const STALE_CODE = /Requiring unknown module|Loading chunk|ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed/i;
function reloadForNewVersion(error: Error) {
  if (Platform.OS !== "web" || typeof window === "undefined" || !STALE_CODE.test(error.message)) return false;
  try {
    const last = Number(window.sessionStorage.getItem("wb-stale-reload") ?? 0);
    if (Date.now() - last < 60_000) return false;
    window.sessionStorage.setItem("wb-stale-reload", String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  useEffect(() => {
    if (!reloadForNewVersion(error)) reportCrash(error, "screen");
  }, [error]);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: "#FFF3F6" }} contentContainerStyle={{ padding: 24, paddingTop: 72, gap: 12 }}>
      <RNText style={{ fontSize: 22, fontWeight: "700", color: "#4B3340" }}>앱 오류 · Something went wrong</RNText>
      <RNText selectable style={{ fontSize: 15, color: "#D9506C" }}>{error.message}</RNText>
      <RNText selectable style={{ fontSize: 11, color: "#A08591" }}>{(error.stack ?? "").split("\n").slice(0, 12).join("\n")}</RNText>
      <Pressable onPress={() => (Platform.OS === "web" && STALE_CODE.test(error.message) ? window.location.reload() : retry())} style={{ backgroundColor: "#D4618B", borderRadius: 999, padding: 14, alignItems: "center" }}>
        <RNText style={{ color: "#fff", fontSize: 16, fontWeight: "700" }}>다시 시도 · Try again</RNText>
      </Pressable>
    </ScrollView>
  );
}

export default function RootLayout() {
  // The round fonts are bundled with the app; wait for them so nothing flashes in a system font.
  const [fontsReady, fontError] = useFonts({ Jua_400Regular, GowunDodum_400Regular });
  if (!fontsReady && !fontError) return null;
  return (
    <ThemeProvider>
      <AppStack />
    </ThemeProvider>
  );
}

function AppStack() {
  const { t } = useTranslation();
  const palette = useColors();
  const font = useFontSet();
  return (
    <IncomingShareProvider>
      <SessionProvider>
        <StatusBar style={palette.dark ? "light" : "dark"} />
        <ShareRedirect />
        <Notifications />
        <Stack
          screenOptions={{
            headerBackButtonDisplayMode: "minimal",
            headerShadowVisible: false,
            headerStyle: { backgroundColor: palette.bg },
            headerTintColor: palette.accent,
            headerTitleStyle: font.heading ? { fontFamily: font.heading, color: palette.text, fontSize: 20 } : { color: palette.text, fontSize: 20, fontWeight: "700" },
            contentStyle: { backgroundColor: palette.bg },
          }}
        >
          <Stack.Screen
            name="index"
            options={{ headerShown: false, title: t("appName") }}
          />
          <Stack.Screen
            name="group/[id]/index"
            options={{ title: t("group.title") }}
          />
          <Stack.Screen
            name="group/[id]/members"
            options={{ title: t("food:route.members") }}
          />
          <Stack.Screen name="group/[id]/look" options={{ title: t("group.lookTitle") }} />
          <Stack.Screen
            name="plan/[id]/index"
            options={{ title: t("food:route.title") }}
          />
          <Stack.Screen name="trip/new" options={{ title: t("food:trip.new") }} />
          <Stack.Screen name="trip/[id]" options={{ title: t("food:trip.title") }} />
          <Stack.Screen
            name="plan/[id]/map"
            options={{ title: t("food:route.map") }}
          />
          <Stack.Screen
            name="plan/[id]/stop/[stopId]"
            options={{ title: t("food:stop.edit") }}
          />
          <Stack.Screen
            name="restaurant/new"
            options={{ title: t("food:restaurant.add") }}
          />
          <Stack.Screen
            name="restaurant/[id]"
            options={{ title: t("food:restaurant.title") }}
          />
          <Stack.Screen
            name="dish/[id]"
            options={{ title: t("food:dish.title") }}
          />
          <Stack.Screen
            name="menu/[id]"
            options={{ title: t("food:menu.title") }}
          />
          <Stack.Screen
            name="group/[id]/chat"
            options={{ title: t("chat.title") }}
          />
          <Stack.Screen
            name="groups"
            options={{ title: t("group.mine") }}
          />
          <Stack.Screen
            name="group/new"
            options={{ title: t("group.newTitle") }}
          />
          <Stack.Screen
            name="night/[id]"
            options={{ title: t("boardgame:night.title") }}
          />
          <Stack.Screen
            name="game/new"
            options={{ title: t("boardgame:game.add") }}
          />
          <Stack.Screen
            name="game/[id]"
            options={{ title: t("boardgame:game.title") }}
          />
          <Stack.Screen
            name="meetup/schedule"
            options={{ title: t("boardgame:schedule.title") }}
          />
          <Stack.Screen
            name="fitness/routine"
            options={{ title: t("fitness:routine.title") }}
          />
          <Stack.Screen
            name="fitness/workout"
            options={{ title: t("fitness:workout.title") }}
          />
          <Stack.Screen
            name="fitness/history"
            options={{ title: t("fitness:home.history") }}
          />
          <Stack.Screen
            name="property/new"
            options={{ title: t("realestate:new.title") }}
          />
          <Stack.Screen
            name="property/[id]"
            options={{ title: t("realestate:detail.title") }}
          />
          <Stack.Screen
            name="tour/[id]"
            options={{ title: t("realestate:tour.title") }}
          />
          <Stack.Screen
            name="privacy"
            options={{ title: t("privacy.title") }}
          />
          <Stack.Screen
            name="invite/[token]"
            options={{ title: t("invite.title") }}
          />
          <Stack.Screen
            name="settings"
            options={{ title: t("settings.title") }}
          />
          <Stack.Screen
            name="share"
            options={{ title: t("food:share.title") }}
          />
        </Stack>
        <UpdateGate />
      </SessionProvider>
    </IncomingShareProvider>
  );
}
