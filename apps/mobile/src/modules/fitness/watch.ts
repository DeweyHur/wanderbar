/** The Galaxy (Wear OS) watch app only pairs with the Android phone app; elsewhere there's no watch. */
export const watchSupported = false;
export const watchSend = async (_payload: Record<string, unknown>) => false;
export const onWatchMessage = (_cb: (message: unknown) => void) => () => {};
