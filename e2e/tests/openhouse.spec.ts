import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { current, openHome, openMore, pickDay, signIn, WEB } from "./helpers";

/** Open houses live in the route: a listing link is a stop and a "home" place with visit records. */
const FIXTURE = path.join(__dirname, "..", "fixtures", "dinner-exif.jpg");
const ZILLOW = "https://www.zillow.com/homedetails/1234-W-Main-St-Torrance-CA-90501/12345678_zpid/";
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).filter({ visible: true });
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true }).filter({ visible: true });
const visible = (page: Page, testId: string) => page.getByTestId(testId).filter({ visible: true });

test("a shared Zillow listing goes into today's route; the stop records the visit; Done asks for it; the place keeps it", async ({ page, browser }) => {
  await signIn(page, "Dewey");
  const groupId = await openHome(page);

  // Share (paste on the web) a Zillow listing: the address comes from the link.
  await openMore(page);
  await button(page, "Add from a link").click();
  await page.getByLabel("Paste a Google Maps or Yelp share").fill(`Check out this home I found on Zillow. ${ZILLOW}`);
  await expect(page.getByText("From a listing", { exact: false }).filter({ visible: true })).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("1234 W Main St");
  await button(page, "Add to a route").click();
  await button(page, "New route").click();
  await pickDay(page);
  await page.getByPlaceholder(/cafe, park, jazz bar/i).fill("Coffee after");
  await page.getByPlaceholder(/cafe, park, jazz bar/i).press("Enter");
  await expect(current(page)).toContainText("1234 W Main St");

  // The stop is a house: facts, the listing link, and "Record a visit".
  const { plans } = await (await page.request.get(`/api/groups/${groupId}/plans`)).json();
  const plan = await (await page.request.get(`/api/plans/${plans[0].id}`)).json();
  const stop = plan.stops.find((s: { listingUrl: string }) => s.listingUrl);
  expect(stop).toMatchObject({ placeKind: "home", listingUrl: ZILLOW });
  await page.goto(`/plan/${plan.id}/stop/${stop.id}`);
  const house = visible(page, "house");
  await expect(house).toBeVisible();
  await expect(button(page, "Zillow")).toBeVisible();
  await button(page, "Edit details").click();
  await field(page, "Price").fill("950000");
  await field(page, "Beds").fill("3");
  await field(page, "Baths").fill("2");
  await field(page, "Sq ft").fill("1400");
  await button(page, "Save").click();
  await expect(house).toContainText("$950,000 · 3 bd · 2 ba · 1,400 sq ft");

  // The visit: a kitchen photo and note, scores, overall.
  await button(page, "📝 Record a visit").click();
  await expect(visible(page, "tour")).toBeVisible();
  await button(page, "Kitchen").click();
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Add Kitchen photos").click();
  await (await chooser).setFiles(FIXTURE);
  await expect(visible(page, "tour-photo")).toHaveCount(1);
  await field(page, "Kitchen note").fill("North window, dark");
  await button(page, "Light 2").click();
  await button(page, "8/10").click();
  await button(page, "See it again").click();
  await field(page, "Concerns").fill("Close to the 405");
  await button(page, "Save").last().click();
  await expect(visible(page, "tour-saved")).toHaveText("Saved");

  // Back on the route: Done on the house asks to record the visit, which reopens today's.
  await page.goto(`/plan/${plan.id}`);
  await current(page).getByRole("button", { name: "Done" }).click();
  await expect(visible(page, "visit-prompt")).toContainText("How was 1234 W Main St?");
  await visible(page, "visit-prompt").getByRole("button", { name: "Record the visit" }).click();
  await expect(visible(page, "tour")).toBeVisible();
  await expect(button(page, "8/10")).toBeVisible();

  // The place page: a house to see, with the visit and where it stands (moved to "Seen").
  await page.goto(`/restaurant/${stop.itemId}`);
  await expect(page.getByTestId("place-type").filter({ visible: true })).toContainText("House to see");
  const tour = visible(page, "tour-card");
  await expect(tour).toContainText("8/10");
  await expect(tour).toContainText("Kitchen: North window, dark");
  await expect(house).toContainText("Seen");
  await button(page, "Thinking about an offer").click();
  await expect(house.getByText("Thinking about an offer").first()).toBeVisible();

  // In the places list it shows as a house.
  const places = await (await page.request.get(`/api/groups/${groupId}/restaurants`)).json();
  expect(places.restaurants.map((r: { name: string; placeType: string }) => [r.name, r.placeType])).toContainEqual(["1234 W Main St", "home"]);

  // A friend in the group sees the visit but can't change it.
  const { token } = await (await page.request.post(`/api/groups/${groupId}/invites`, { headers: WEB })).json();
  const ctx = await browser.newContext();
  const friend = await ctx.newPage();
  await signIn(friend, "Friend");
  expect((await friend.request.post(`/api/invites/${token}/accept`, { headers: WEB })).ok()).toBeTruthy();
  await friend.goto(`/restaurant/${stop.itemId}`);
  await expect(visible(friend, "tour-card")).toContainText("Dewey");
  await expect(button(friend, "Edit my visit")).toHaveCount(0);
  await ctx.close();
});

test("the Redfin app's short link (redf.in) fills the house's address and saves it as a house", async ({ page }) => {
  await signIn(page, "Redfin");
  await openHome(page);
  await openMore(page);
  await button(page, "Add from a link").click();
  await page.getByLabel("Paste a Google Maps or Yelp share").fill("https://redf.in/oregon");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("7026 Oregon St");
  await expect(page.getByLabel("Address", { exact: true })).toHaveValue("7026 Oregon St, Buena Park, CA 90621");
  await expect(page.getByText("Saved as a house to see", { exact: false }).filter({ visible: true })).toBeVisible();
  await button(page, "Save as a place").click();
  await expect(page.getByTestId("place-type").filter({ visible: true })).toContainText("House to see");
  await expect(button(page, "Redfin")).toBeVisible();
});
