import { z } from "zod";
import { authed, json } from "@/lib/http";
import { listingFromLink } from "@/lib/shortLinks";

const Body = z.object({ url: z.string().max(2000) });

/** POST { url }: a Zillow / Redfin / Realtor.com link (short ones like redf.in followed) as the house's address, or null. */
export const POST = authed(async (req) => {
  const { url } = Body.parse(await req.json());
  return json({ listing: await listingFromLink(url) });
});
