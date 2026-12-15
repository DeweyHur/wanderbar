import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { autocomplete, computeRoute, findPlaceId, googleFakeEnabled, PhotoExpired, photoUrl, placeDetails, placePhotoName, zipCenter, type Fetch } from "@/lib/google";

const calls: { url: string; init: RequestInit }[] = [];
const fakeFetch = (body: unknown, status = 200): Fetch =>
  (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as Fetch;
const header = (i: number, name: string) => (calls[i].init.headers as Record<string, string>)[name];

beforeEach(() => {
  calls.length = 0;
  process.env.GOOGLE_SERVER_KEY = "server-key";
});
afterEach(() => {
  delete process.env.GOOGLE_SERVER_KEY;
});

describe("server-side Google", () => {
  it("autocomplete sends the server key, session and location bias, and maps suggestions", async () => {
    const f = fakeFetch({
      suggestions: [{ placePrediction: { placeId: "p1", structuredFormat: { mainText: { text: "Blue Bottle" }, secondaryText: { text: "SF" } } } }, {}],
    });
    expect(await autocomplete("blue", "session-123", { lat: 37.7, lng: -122.4 }, f)).toEqual([{ placeId: "p1", primary: "Blue Bottle", secondary: "SF", distanceMeters: null }]);
    expect(header(0, "X-Goog-Api-Key")).toBe("server-key");
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ input: "blue", sessionToken: "session-123", locationBias: { circle: { center: { latitude: 37.7, longitude: -122.4 } } } });
  });

  it("measures distances from an origin (you, or a ZIP) and leans toward it", async () => {
    const f = fakeFetch({ suggestions: [{ placePrediction: { placeId: "p1", distanceMeters: 812, structuredFormat: { mainText: { text: "Tacos" } } } }] });
    expect(await autocomplete("tacos", "session-123", null, f, { lat: 34.02, lng: -118.4 })).toEqual([
      { placeId: "p1", primary: "Tacos", secondary: "", distanceMeters: 812 },
    ]);
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.origin).toEqual({ latitude: 34.02, longitude: -118.4 });
    expect(body.locationBias.circle.center).toEqual({ latitude: 34.02, longitude: -118.4 });
  });

  it("finds a ZIP code's center", async () => {
    const f = fakeFetch({ places: [{ location: { latitude: 34.0211, longitude: -118.3965 }, formattedAddress: "Culver City, CA 90230, USA" }] });
    expect(await zipCenter("90230", f)).toEqual({ lat: 34.0211, lng: -118.3965, label: "Culver City, CA 90230" });
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ textQuery: "90230, USA", regionCode: "US" });
    await expect(zipCenter("00000", fakeFetch({ places: [] }))).rejects.toMatchObject({ status: 404 });
  });

  it("details asks only for the fields we use and converts opening hours", async () => {
    const f = fakeFetch({
      displayName: { text: "SFJAZZ" },
      formattedAddress: "201 Franklin St",
      location: { latitude: 37.77, longitude: -122.42 },
      googleMapsUri: "https://maps.google.com/?cid=9",
      regularOpeningHours: { periods: [{ open: { day: 5, hour: 18 }, close: { day: 6, hour: 2 } }] },
      primaryType: "concert_hall",
      photos: [{ name: "places/p9/photos/abc" }],
    });
    expect(await placeDetails("p9", "session-123", f)).toEqual({
      googlePlaceId: "p9",
      name: "SFJAZZ",
      address: "201 Franklin St",
      lat: 37.77,
      lng: -122.42,
      mapsUrl: "https://maps.google.com/?cid=9",
      hoursRaw: "Fri 18:00-02:00",
      primaryType: "concert_hall",
      types: [],
      photoName: "places/p9/photos/abc",
    });
    expect(calls[0].url).toContain("/places/p9?sessionToken=session-123");
    expect(header(0, "X-Goog-FieldMask")).toBe("id,displayName,formattedAddress,location,googleMapsUri,regularOpeningHours,primaryType,types,photos");
  });

  it("routes sum the legs", async () => {
    const f = fakeFetch({ routes: [{ legs: [{ duration: "600s", distanceMeters: 3000, polyline: { encodedPolyline: "abc" } }, { duration: "120s", distanceMeters: 500 }] }] });
    const r = await computeRoute([{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, { lat: 3, lng: 3 }], f);
    expect(r).toEqual({ seconds: 720, meters: 3500, legs: [{ seconds: 600, meters: 3000, polyline: "abc" }, { seconds: 120, meters: 500, polyline: "" }] });
    expect(JSON.parse(calls[0].init.body as string).intermediates).toHaveLength(1);
  });

  it("finds a place id for 'name, address' asking for ids only", async () => {
    const f = fakeFetch({ places: [{ id: "p42" }] });
    expect(await findPlaceId("Mensho Tokyo, 672 Geary St", { lat: 37.7, lng: -122.4 }, f)).toBe("p42");
    expect(calls[0].url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(header(0, "X-Goog-FieldMask")).toBe("places.id");
    expect(JSON.parse(calls[0].init.body as string)).toMatchObject({ textQuery: "Mensho Tokyo, 672 Geary St", pageSize: 1 });
    expect(await findPlaceId("nowhere", null, fakeFetch({}))).toBeNull();
    expect(await findPlaceId("  ", null, fakeFetch({}))).toBeNull();
  });

  it("photos: a fresh image URL; a stale photo name is told apart from other Google errors", async () => {
    expect(await photoUrl("places/p9/photos/abc", 800, fakeFetch({ photoUri: "https://lh3.example/img" }))).toBe("https://lh3.example/img");
    expect(calls[0].url).toBe("https://places.googleapis.com/v1/places/p9/photos/abc/media?maxWidthPx=800&skipHttpRedirect=true");
    const stale = fakeFetch({ error: { message: "The photo resource in the request is invalid. Please retrieve it from Places API endpoints." } }, 400);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(photoUrl("places/p9/photos/abc", 800, stale)).rejects.toBeInstanceOf(PhotoExpired);
    // A stale name is handled by the caller, so it is a warning, not an error report.
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).toHaveBeenCalledWith("[google]", 400, expect.stringContaining("photo resource"));
    errors.mockRestore();
    warnings.mockRestore();
    await expect(photoUrl("places/p9/photos/abc", 800, fakeFetch({}, 500))).rejects.toMatchObject({ status: 502, code: "google.failed" });
    await expect(photoUrl("../secrets", 800, fakeFetch({}))).rejects.toMatchObject({ status: 400 });
  });

  it("asks a place for its current photo only", async () => {
    expect(await placePhotoName("p9", fakeFetch({ photos: [{ name: "places/p9/photos/new" }, { name: "places/p9/photos/other" }] }))).toBe("places/p9/photos/new");
    expect(calls[0].url).toBe("https://places.googleapis.com/v1/places/p9");
    expect(header(0, "X-Goog-FieldMask")).toBe("photos");
    expect(await placePhotoName("p9", fakeFetch({}))).toBe("");
  });

  it("no key: 503 google.unavailable; Google errors: 502", async () => {
    delete process.env.GOOGLE_SERVER_KEY;
    await expect(autocomplete("x", "session-123", null, fakeFetch({}))).rejects.toMatchObject({ status: 503, code: "google.unavailable" });
    process.env.GOOGLE_SERVER_KEY = "k";
    await expect(autocomplete("x", "session-123", null, fakeFetch({ error: { message: "denied" } }, 403))).rejects.toMatchObject({ status: 502, code: "google.failed" });
  });

  it("the fake mode is only for tests on the in-memory database, never on Vercel", () => {
    expect(googleFakeEnabled({})).toBe(false);
    expect(googleFakeEnabled({ E2E_FAKE_GOOGLE: "1", DATABASE_URL: "postgres://neon" })).toBe(false);
    expect(googleFakeEnabled({ E2E_FAKE_GOOGLE: "1", DATABASE_URL: "pglite:memory", VERCEL: "1" })).toBe(false);
    expect(googleFakeEnabled({ E2E_FAKE_GOOGLE: "1", DATABASE_URL: "pglite:memory" })).toBe(true);
  });
});
