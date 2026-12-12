import { router as globalRouter, useRouter, type ImperativeRouter } from "expo-router";
import { useLayoutEffect } from "react";

/**
 * The app's router. Use this instead of `router` from "expo-router".
 *
 * Expo Router's exported `router` only works while the navigation container has it bound; at any other
 * moment every call throws "The imperative router is unavailable before the first render has finished."
 * That fatal crash came in from Android 0.19.1 and 0.19.2 when a button was tapped at the wrong moment.
 * The router from `useRouter()` sends navigation through Expo Router's queue instead, which is set up
 * above the container and never throws: a tap that comes early simply runs once the container is ready.
 * `<BindRouter />` in the root layout keeps that router here, so code outside components (notification
 * taps) and the many `onPress` handlers can keep calling `router.push(...)` as before.
 */
let bound: ImperativeRouter | null = null;

export function BindRouter() {
  const r = useRouter();
  // Bound while the root layout is mounted. Layout effects run before any tap can reach the screen.
  useLayoutEffect(() => {
    bound = r;
    return () => {
      if (bound === r) bound = null;
    };
  }, [r]);
  return null;
}

const current = (): ImperativeRouter => bound ?? globalRouter;

export const router: ImperativeRouter = new Proxy({} as ImperativeRouter, {
  get: (_target, key) => {
    const r = current();
    const value = r[key as keyof ImperativeRouter];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(r) : value;
  },
});
