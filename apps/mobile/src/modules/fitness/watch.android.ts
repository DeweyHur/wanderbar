import { addMessageListener, sendJsonMessage } from "expo-wearable-messaging";

/** Messages to and from the Wanderbar watch app (Wear OS Data Layer). Nothing happens without a watch. */
export const watchSupported = true;

export async function watchSend(payload: Record<string, unknown>) {
  try {
    await sendJsonMessage(payload);
    return true;
  } catch {
    return false;
  }
}

export function onWatchMessage(cb: (message: unknown) => void) {
  try {
    return addMessageListener(cb);
  } catch {
    return () => {};
  }
}
