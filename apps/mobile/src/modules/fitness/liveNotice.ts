import { requireOptionalNativeModule } from "expo";

/**
 * Android: the workout's notification that stays up for the whole workout — what's on now, a countdown
 * during a rest, and a buzz when the rest is over (an exact alarm in native code, so it comes with the app
 * closed). Elsewhere (iOS, web) it isn't there and `liveNotice.supported` is false.
 */
type Native = {
  show(title: string, text: string, restEndsAt: number, url: string, overTitle: string, overText: string, goText: string): void;
  hide(): void;
};

const native = requireOptionalNativeModule<Native>("WorkoutNotice");

export type NoticeContent = { title: string; text: string; restEndsAt: number; url: string; overTitle: string; overText: string; goText: string };

let last = "";
export const liveNotice = {
  supported: native != null,
  show(c: NoticeContent) {
    const key = JSON.stringify(c);
    if (!native || key === last) return;
    last = key;
    try {
      native.show(c.title, c.text, c.restEndsAt, c.url, c.overTitle, c.overText, c.goText);
    } catch {}
  },
  hide() {
    last = "";
    try {
      native?.hide();
    } catch {}
  },
};
