import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { signIn } from "@/lib/auth";
import { acceptInvite, createGroup, createInvite } from "@/lib/groups";
import { addPhoto } from "@/lib/photos";
import { addStops, applyFlow, createPlan, getPlan } from "@/lib/plans";
import { pushPath, pushText } from "@/lib/push";
import { createTour, deleteTour, getProperty, tourOf, TourBody, updateProperty, updateTour } from "@/lib/realestate";
import { createRestaurant, getRestaurant, listRestaurants, updateRestaurant } from "@/lib/restaurants";
import { profile, testDb } from "./db";

/** Open houses live in the route: a listing link is a route stop and a place of kind "home". */
let db: Db;
let me: string;
let friend: string;
let groupId: string;
const ZILLOW = "https://www.zillow.com/homedetails/1234-W-Main-St-Torrance-CA-90501/12345678_zpid/";
const REDFIN = "https://www.redfin.com/CA/Torrance/1234-W-Main-St-90501/home/555";
const NOW = new Date("2026-12-06T21:00:00Z");
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => e.status as number);

beforeEach(async () => {
  db = await testDb();
  me = (await signIn(db, profile("me"))).user.id;
  friend = (await signIn(db, profile("friend"))).user.id;
  groupId = (await createGroup(db, me, { name: "g" })).id;
  await acceptInvite(db, (await createInvite(db, groupId, me)).token, friend);
});

describe("open houses in the route", () => {
  it("a stop from a listing link becomes a home place with the listing; visits are recorded on it", async () => {
    const plan = await createPlan(db, groupId, me, "", "2026-12-06");
    await addStops(db, plan.id, me, [
      { name: "Coffee" },
      { name: "1234 W Main St", address: "1234 W Main St, Torrance, CA 90501", listingUrl: `${ZILLOW}?utm=share` },
    ]);
    const { stops } = await getPlan(db, plan.id, me);
    const house = stops.find((s) => s.listingUrl)!;
    expect(house).toMatchObject({ placeKind: "home" });
    expect(house.itemId).toBeTruthy();

    const place = await getRestaurant(db, house.itemId!, friend);
    expect(place).toMatchObject({ name: "1234 W Main St", placeType: "home", address: "1234 W Main St, Torrance, CA 90501" });
    const facts = await getProperty(db, house.itemId!, friend);
    expect(facts).toMatchObject({ address: "1234 W Main St, Torrance, CA 90501", city: "Torrance", zip: "90501", stage: "interested" });
    expect(facts.links.map((l) => l.url)).toEqual([ZILLOW]);

    // Facts typed in; my visit with a score; the house moves to "seen".
    await updateProperty(db, house.itemId!, me, { price: 950000, beds: 3, openHouse: "Sun 1–4pm" });
    const tour = await createTour(db, house.itemId!, me, {}, NOW);
    expect(tour).toMatchObject({ propertyId: house.itemId, address: "1234 W Main St, Torrance, CA 90501" });
    await updateTour(db, tour.id, me, { overall: 8, pros: "big yard" }, NOW);
    const after = await getProperty(db, house.itemId!, friend);
    expect(after).toMatchObject({ price: 950000, beds: 3, stage: "toured", openHouse: "Sun 1–4pm" });
    expect(after.tours.map((t) => [t.name, t.overall, t.pros])).toEqual([["me", 8, "big yard"]]);

    // Address edits on a home place keep its name and move the place's address too.
    await updateProperty(db, house.itemId!, me, { address: "1234 W Main St Unit B, Torrance, CA 90501" });
    expect(await getRestaurant(db, house.itemId!, me)).toMatchObject({ name: "1234 W Main St", address: "1234 W Main St Unit B, Torrance, CA 90501" });

    // Finishing the stop logs a place visit as for any stop.
    await applyFlow(db, plan.id, me, { action: "complete", stopId: stops[0].id });
    await applyFlow(db, plan.id, me, { action: "complete", stopId: house.id });
    expect((await getRestaurant(db, house.itemId!, me)).visits).toHaveLength(1);
  });

  it("sharing a listing saves a home place; the same house from another site is the same place", async () => {
    const a = await createRestaurant(db, groupId, me, { listingUrl: ZILLOW });
    expect(a.created).toBe(true);
    expect(a.restaurant).toMatchObject({ name: "1234 W Main St", placeType: "home" });
    const b = await createRestaurant(db, groupId, friend, { listingUrl: REDFIN });
    expect(b).toMatchObject({ created: false, restaurant: { id: a.restaurant.id } });
    expect((await getProperty(db, a.restaurant.id, me)).links.map((l) => l.kind)).toEqual(["zillow", "redfin"]);
    expect(await status(createRestaurant(db, groupId, me, { listingUrl: "https://www.zillow.com/torrance-ca/" }))).toBe(400);
    // In the places list it is a home.
    expect((await listRestaurants(db, groupId, me)).map((r) => [r.name, r.placeType])).toEqual([["1234 W Main St", "home"]]);
  });

  it("a place switched to 'home' gets house facts; outsiders see nothing; photos carry the room", async () => {
    const { restaurant } = await createRestaurant(db, groupId, me, { name: "Larch house", address: "15520 Larch Ave, Lawndale, CA 90260" });
    expect(await status(getProperty(db, restaurant.id, me))).toBe(404);
    await updateRestaurant(db, restaurant.id, me, { placeType: "home" });
    expect(await getProperty(db, restaurant.id, friend)).toMatchObject({ address: "15520 Larch Ave, Lawndale, CA 90260", city: "Lawndale", zip: "90260" });
    const outsider = (await signIn(db, profile("outsider"))).user.id;
    expect(await status(getProperty(db, restaurant.id, outsider))).toBe(404);

    const tour = await createTour(db, restaurant.id, me, {}, NOW);
    const p = await addPhoto(db, restaurant.id, me, { body: new Uint8Array(10).fill(1), contentType: "image/jpeg", takenAt: NOW, room: "kitchen", tourId: tour.id });
    expect(p).toMatchObject({ room: "kitchen", tourId: tour.id });
    // A visit photo doesn't add a second place visit.
    expect((await getRestaurant(db, restaurant.id, me)).visits).toHaveLength(0);
    expect((await tourOf(db, tour.id, friend)).propertyId).toBe(restaurant.id);
  });

  it("a visit's push opens the place page", () => {
    expect(pushText("ko", { type: "tour", who: "지수", name: "1 A St", score: 8, itemId: "p1" })).toBe("🏠 지수님이 1 A St에 다녀와서 8/10점을 줬어요");
    expect(pushPath({ type: "tour", who: "a", name: "x", score: 8, itemId: "p1" })).toBe("/restaurant/p1");
  });

  it("visits: only my own can change; scores are checked; null clears; no future dates; facts edits refuse another house's address", async () => {
    const { restaurant: a } = await createRestaurant(db, groupId, me, { listingUrl: ZILLOW });
    const { restaurant: b } = await createRestaurant(db, groupId, me, { listingUrl: "https://www.redfin.com/CA/Hawthorne/13915-Cerise-Ave-90250/home/7" });
    const mine = await createTour(db, a.id, me, {}, NOW);
    const saved = await updateTour(db, mine.id, me, TourBody.parse({ scores: { light: 5, noise: 2 }, checks: { ac: true, roofWorry: false }, roomNotes: { kitchen: "dark" }, quick: "again" }), NOW);
    expect(saved).toMatchObject({ scores: { light: 5, noise: 2 }, checks: { ac: true, roofWorry: false }, roomNotes: { kitchen: "dark" }, quick: "again" });
    expect((await updateTour(db, mine.id, me, TourBody.parse({ scores: { light: 5, noise: null } }), NOW)).scores).toEqual({ light: 5 });
    expect(await status(updateTour(db, mine.id, friend, { overall: 1 }))).toBe(403);
    expect(await status(deleteTour(db, mine.id, friend))).toBe(403);
    expect(() => TourBody.parse({ overall: 11 })).toThrow();
    expect(() => TourBody.parse({ scores: { light: 6 } })).toThrow();
    expect(() => TourBody.parse({ scores: { nope: 3 } })).toThrow();
    expect(await status(createTour(db, a.id, me, { visitedOn: "2026-12-31" }, NOW))).toBe(400);
    expect(await status(updateProperty(db, b.id, me, { address: "1234 West Main Street, Torrance, CA 90501" }))).toBe(409);
    expect(await status(updateProperty(db, b.id, me, { url: "https://example.com" }))).toBe(400);
    expect((await updateProperty(db, a.id, friend, { stage: "rejected", rejectReason: "freeway noise" })).rejectReason).toBe("freeway noise");
  });
});

describe("Redfin short links (redf.in)", () => {
  const redirect = (to: string) => new Response(null, { status: 301, headers: { location: to } });
  it("are followed to the listing (only the Location header), and other hosts are never fetched", async () => {
    const { listingFromLink } = await import("@/lib/shortLinks");
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      return redirect("https://www.redfin.com/CA/Buena-Park/7026-Oregon-St-90621/home/112727202?utm_source=android_share");
    }) as unknown as typeof fetch;
    expect(await listingFromLink("Check out this home on Redfin https://redf.in/q9F5qx", f)).toMatchObject({
      source: "redfin",
      address: "7026 Oregon St, Buena Park, CA 90621",
      url: "https://www.redfin.com/CA/Buena-Park/7026-Oregon-St-90621/home/112727202",
    });
    expect(seen).toEqual(["https://redf.in/q9F5qx"]);
    // A full listing link needs no fetch; a plain link isn't a listing.
    expect(await listingFromLink("https://www.zillow.com/homedetails/1234-W-Main-St-Torrance-CA-90501/1_zpid/", f)).toMatchObject({ city: "Torrance" });
    expect(await listingFromLink("https://example.com/x", f)).toBeNull();
    expect(seen).toHaveLength(1);
    // A redirect somewhere else stops there (not followed, not a listing).
    const g = (async () => redirect("https://evil.example/CA/X/1-A-St-90000/home/1")) as unknown as typeof fetch;
    expect(await listingFromLink("https://redf.in/zzz", g)).toBeNull();
  });
});
