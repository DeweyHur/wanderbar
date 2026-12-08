import { addressKey, CHECK_KEYS, parseListingUrl, QUICK, RE_LIMITS, ROOMS, SCORE_KEYS, STAGES } from "@wanderbar/route";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { externalLinks, groups, items, photos, propertyDetails, restaurantDetails, tours, users } from "../db/schema";
import { badRequest, forbidden, HttpError, notFound } from "./errors";
import { googleAvailable, placeDetails } from "./google";
import { requireMember } from "./groups";
import { coverPhotos, deletePhotoFilesOf } from "./photos";
import { todayIn } from "./plans";
import { displayName, notifyGroup } from "./push";

/**
 * Real-estate module: houses we saw (or want to see) at open houses, and each member's tour records.
 * A listing link (Zillow / Redfin / Realtor.com) only gives the address; it's read from the URL, never
 * fetched. Everything else is typed in.
 */

const money = z.number().int().min(0).max(RE_LIMITS.price).nullable();
const Facts = {
  price: money.optional(),
  beds: z.number().min(0).max(RE_LIMITS.beds).nullable().optional(),
  baths: z.number().min(0).max(RE_LIMITS.beds).nullable().optional(),
  sqft: z.number().int().min(0).max(RE_LIMITS.sqft).nullable().optional(),
  lotSqft: z.number().int().min(0).max(100_000_000).nullable().optional(),
  yearBuilt: z.number().int().min(1700).max(2100).nullable().optional(),
  hoaMonthly: z.number().int().min(0).max(1_000_000).nullable().optional(),
  openHouse: z.string().max(RE_LIMITS.note).optional(),
  memo: z.string().max(RE_LIMITS.text).optional(),
};
export const PropertyEditBody = z.object({
  address: z.string().trim().min(1).max(RE_LIMITS.address).optional(),
  stage: z.enum(STAGES).optional(),
  rejectReason: z.string().max(RE_LIMITS.note).optional(),
  /** Adds a listing link (Zillow / Redfin / Realtor.com). */
  url: z.string().max(2000).optional(),
  ...Facts,
});
export type PropertyEdit = z.infer<typeof PropertyEditBody>;

const score = z.number().int().min(1).max(5);
export const TourBody = z.object({
  visitedOn: z.iso.date().optional(),
  overall: z.number().int().min(1).max(10).nullable().optional(),
  quick: z.enum(QUICK).nullable().optional(),
  scores: z.partialRecord(z.enum(SCORE_KEYS), score.nullable()).optional(),
  checks: z.partialRecord(z.enum(CHECK_KEYS), z.boolean().nullable()).optional(),
  roomNotes: z.partialRecord(z.enum(ROOMS), z.string().max(RE_LIMITS.note)).optional(),
  pros: z.string().max(RE_LIMITS.text).optional(),
  cons: z.string().max(RE_LIMITS.text).optional(),
  agent: z.string().max(RE_LIMITS.note).optional(),
  heard: z.string().max(RE_LIMITS.text).optional(),
});
export type TourInput = z.infer<typeof TourBody>;

const duplicate = (id: string) => Object.assign(new HttpError(409, "property.duplicate"), { id });
const cityOf = (address: string) => address.split(",").map((s) => s.trim())[1] ?? "";
const zipOf = (address: string) => /\b(\d{5})(?:-\d{4})?\b(?!.*\b\d{5}\b)/.exec(address)?.[1] ?? "";
/** Drop nulls from score / check maps (null = cleared). */
const compact = <T>(m: Partial<Record<string, T | null>> | undefined) =>
  m ? (Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null && v !== undefined && v !== "")) as Record<string, T>) : undefined;

/** A house: a place of kind "home" (open houses are route stops) with its facts row, made the first time it's opened. */
async function memberProperty(db: Db, itemId: string, userId: string) {
  const load = () =>
    db
      .select({ item: items, detail: propertyDetails })
      .from(items)
      .innerJoin(propertyDetails, eq(propertyDetails.itemId, items.id))
      .where(eq(items.id, itemId));
  let [row] = await load();
  if (!row) {
    const [home] = await db
      .select({ groupId: items.groupId, address: restaurantDetails.address, name: items.name })
      .from(items)
      .innerJoin(restaurantDetails, eq(restaurantDetails.itemId, items.id))
      .where(and(eq(items.id, itemId), eq(restaurantDetails.placeType, "home")));
    if (home) {
      await requireMember(db, home.groupId, userId).catch(() => {
        throw notFound("property.not_found");
      });
      await ensureHome(db, home.groupId, itemId, home.address || home.name);
      [row] = await load();
    }
  }
  if (!row) throw notFound("property.not_found");
  const role = await requireMember(db, row.item.groupId, userId).catch(() => {
    throw notFound("property.not_found");
  });
  return { ...row, role };
}

/**
 * Gives a place of kind "home" its facts row (once) and files the listing link on it.
 * Another house in the group at the same address keeps its row; this one gets the address as typed.
 */
export async function ensureHome(db: Db, groupId: string, itemId: string, address: string, listing?: { source: "zillow" | "redfin" | "realtor"; url: string } | null) {
  const a = address.trim();
  const [taken] = await db
    .select({ itemId: propertyDetails.itemId })
    .from(propertyDetails)
    .where(and(eq(propertyDetails.groupId, groupId), eq(propertyDetails.addressKey, addressKey(a))));
  await db
    .insert(propertyDetails)
    .values({ itemId, groupId, address: a, addressKey: taken && taken.itemId !== itemId ? `${addressKey(a)}#${itemId}` : addressKey(a), city: cityOf(a), zip: zipOf(a) })
    .onConflictDoNothing();
  if (listing) await db.insert(externalLinks).values({ itemId, kind: listing.source, url: listing.url }).onConflictDoNothing();
}

/** The group's home place at this address, if any (so the same house shared twice is one place). */
export async function homeAt(db: Db, groupId: string, address: string) {
  const [row] = await db
    .select({ itemId: propertyDetails.itemId })
    .from(propertyDetails)
    .where(and(eq(propertyDetails.groupId, groupId), eq(propertyDetails.addressKey, addressKey(address))));
  return row?.itemId ?? null;
}

async function groupTz(db: Db, groupId: string) {
  const [g] = await db.select({ timezone: groups.timezone }).from(groups).where(eq(groups.id, groupId));
  return g?.timezone ?? "UTC";
}

const tourDto = (t: typeof tours.$inferSelect, who: { name: string | null; email: string }, me: string) => ({
  id: t.id,
  userId: t.userId,
  name: who.name || who.email.split("@")[0],
  mine: t.userId === me,
  visitedOn: t.visitedOn,
  overall: t.overall,
  quick: t.quick,
  scores: t.scores,
  checks: t.checks,
  roomNotes: t.roomNotes,
  pros: t.pros,
  cons: t.cons,
  agent: t.agent,
  heard: t.heard,
  updatedAt: t.updatedAt,
});

export async function getProperty(db: Db, id: string, userId: string) {
  const { item, detail, role } = await memberProperty(db, id, userId);
  const [links, tourRows] = await Promise.all([
    db.select({ id: externalLinks.id, kind: externalLinks.kind, url: externalLinks.url }).from(externalLinks).where(eq(externalLinks.itemId, id)).orderBy(asc(externalLinks.createdAt)),
    db
      .select({ tour: tours, name: users.name, email: users.email })
      .from(tours)
      .innerJoin(users, eq(users.id, tours.userId))
      .where(eq(tours.itemId, id))
      .orderBy(desc(tours.visitedOn), desc(tours.createdAt)),
  ]);
  const { itemId: _i, groupId: _g, addressKey: _k, ...facts } = detail;
  return {
    id: item.id,
    groupId: item.groupId,
    memo: item.memo,
    createdBy: item.createdBy,
    canDelete: item.createdBy === userId || role === "owner",
    ...facts,
    links,
    tours: tourRows.map((r) => tourDto(r.tour, r, userId)),
  };
}

export async function updateProperty(db: Db, id: string, userId: string, edit: PropertyEdit) {
  const { item } = await memberProperty(db, id, userId);
  const set: Partial<typeof propertyDetails.$inferInsert> = { updatedAt: new Date() };
  if (edit.address !== undefined) {
    const key = addressKey(edit.address);
    const [other] = await db
      .select({ itemId: propertyDetails.itemId })
      .from(propertyDetails)
      .where(and(eq(propertyDetails.groupId, item.groupId), eq(propertyDetails.addressKey, key)));
    if (other && other.itemId !== id) throw duplicate(other.itemId);
    Object.assign(set, { address: edit.address, addressKey: key, city: cityOf(edit.address), zip: zipOf(edit.address) });
    // The place keeps its name; its address follows.
    await db.update(restaurantDetails).set({ address: edit.address }).where(eq(restaurantDetails.itemId, id));
  }
  for (const k of ["price", "beds", "baths", "sqft", "lotSqft", "yearBuilt", "hoaMonthly", "openHouse", "stage", "rejectReason"] as const) {
    if (edit[k] !== undefined) (set as Record<string, unknown>)[k] = edit[k];
  }
  if (edit.memo !== undefined) await db.update(items).set({ memo: edit.memo, updatedAt: new Date() }).where(eq(items.id, id));
  await db.update(propertyDetails).set(set).where(eq(propertyDetails.itemId, id));
  if (edit.url?.trim()) {
    const parsed = parseListingUrl(edit.url);
    if (!parsed) throw badRequest("property.link_unreadable");
    await db.insert(externalLinks).values({ itemId: id, kind: parsed.source, url: parsed.url }).onConflictDoNothing();
  }
  return getProperty(db, id, userId);
}

export async function removeLink(db: Db, id: string, linkId: string, userId: string) {
  await memberProperty(db, id, userId);
  await db.delete(externalLinks).where(and(eq(externalLinks.id, linkId), eq(externalLinks.itemId, id)));
  return getProperty(db, id, userId);
}

function tourValues(input: TourInput) {
  const v: Partial<typeof tours.$inferInsert> = {};
  if (input.visitedOn !== undefined) v.visitedOn = input.visitedOn;
  if (input.overall !== undefined) v.overall = input.overall;
  if (input.quick !== undefined) v.quick = input.quick;
  if (input.scores !== undefined) v.scores = compact(input.scores);
  if (input.checks !== undefined) v.checks = compact(input.checks);
  if (input.roomNotes !== undefined) v.roomNotes = compact(input.roomNotes);
  for (const k of ["pros", "cons", "agent", "heard"] as const) if (input[k] !== undefined) v[k] = input[k];
  return v;
}

/** Starts my record of a visit (today in the group's time zone unless given). Moves a house we hadn't seen yet to "toured". */
export async function createTour(db: Db, propertyId: string, userId: string, input: TourInput, now = new Date()) {
  const { item, detail } = await memberProperty(db, propertyId, userId);
  const visitedOn = input.visitedOn ?? todayIn(await groupTz(db, item.groupId), now);
  if (visitedOn > todayIn("Pacific/Kiritimati", now)) throw badRequest("tour.future");
  const [row] = await db
    .insert(tours)
    .values({ groupId: item.groupId, itemId: propertyId, userId, ...tourValues(input), visitedOn })
    .returning();
  if (detail.stage === "interested" || detail.stage === "to_tour") await db.update(propertyDetails).set({ stage: "toured", updatedAt: now }).where(eq(propertyDetails.itemId, propertyId));
  else await db.update(propertyDetails).set({ updatedAt: now }).where(eq(propertyDetails.itemId, propertyId));
  return tourOf(db, row.id, userId);
}

async function myTour(db: Db, tourId: string, userId: string) {
  const [t] = await db.select().from(tours).where(eq(tours.id, tourId));
  if (!t) throw notFound("tour.not_found");
  await requireMember(db, t.groupId, userId).catch(() => {
    throw notFound("tour.not_found");
  });
  return t;
}

export async function tourOf(db: Db, tourId: string, userId: string) {
  const t = await myTour(db, tourId, userId);
  const [who] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, t.userId));
  const [d] = await db.select({ address: propertyDetails.address }).from(propertyDetails).where(eq(propertyDetails.itemId, t.itemId));
  return { ...tourDto(t, who, userId), propertyId: t.itemId, address: d?.address ?? "" };
}

/** Only my own tour. The first time it gets an overall score the group hears about it. */
export async function updateTour(db: Db, tourId: string, userId: string, input: TourInput, now = new Date()) {
  const t = await myTour(db, tourId, userId);
  if (t.userId !== userId) throw forbidden("tour.not_yours");
  const v = tourValues(input);
  if (v.visitedOn && v.visitedOn > todayIn("Pacific/Kiritimati", now)) throw badRequest("tour.future");
  await db.update(tours).set({ ...v, updatedAt: now }).where(eq(tours.id, tourId));
  await db.update(propertyDetails).set({ updatedAt: now }).where(eq(propertyDetails.itemId, t.itemId));
  if (t.overall === null && typeof v.overall === "number") {
    const [it] = await db.select({ name: items.name }).from(items).where(eq(items.id, t.itemId));
    notifyGroup(db, t.groupId, userId, { type: "tour", who: await displayName(db, userId), name: it?.name ?? "", score: v.overall, itemId: t.itemId });
  }
  return tourOf(db, tourId, userId);
}

export async function deleteTour(db: Db, tourId: string, userId: string) {
  const t = await myTour(db, tourId, userId);
  if (t.userId !== userId) throw forbidden("tour.not_yours");
  await db.update(photos).set({ tourId: null }).where(eq(photos.tourId, tourId));
  await db.delete(tours).where(eq(tours.id, tourId));
  return { ok: true };
}
