import { Router, Request, Response } from "express";
import { authenticate } from "../../middleware/authenticate";
import { placesLimiter } from "../../middleware/rateLimiter";

/**
 * Place suggestions for the profile location, from Google Places API (New).
 * The app asks here so the Google key stays on the server.
 */

const AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";
/** Areas only (no businesses or street addresses); Google allows five types at most. */
const AREA_TYPES = [
  "locality",
  "sublocality",
  "administrative_area_level_3",
  "administrative_area_level_1",
  "country",
];

const router = Router();

router.get("/autocomplete", authenticate, placesLimiter, async (req: Request, res: Response) => {
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  if (q.length < 2) return void res.json({ success: true, data: { places: [] } });

  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key)
    return void res
      .status(503)
      .json({ success: false, error: "Location search is not set up" });

  try {
    const google = await fetch(AUTOCOMPLETE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text",
      },
      body: JSON.stringify({ input: q, includedPrimaryTypes: AREA_TYPES }),
      signal: AbortSignal.timeout(5000),
    });
    if (!google.ok) throw new Error(`Google Places ${google.status}: ${await google.text()}`);

    const body: any = await google.json();
    const places = (body.suggestions ?? [])
      .map((s: any) => ({
        id: s.placePrediction?.placeId,
        description: s.placePrediction?.text?.text,
      }))
      .filter((p: any) => p.id && p.description);
    res.json({ success: true, data: { places } });
  } catch (e) {
    console.error("Places autocomplete failed:", e);
    res.status(502).json({ success: false, error: "Location search is unavailable right now" });
  }
});

export default router;
