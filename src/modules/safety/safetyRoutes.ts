import { Router } from "express";
import rateLimit from "express-rate-limit";
import { AuthenticatedRequest, optionalAuthenticate } from "../../middleware/authenticate";
import { apiError } from "../../utils/apiError";
import { fileChildSafetyReport } from "./report";

/** Anyone, signed in or not, can report a child safety concern. */
const router = Router();

router.post(
  "/report",
  rateLimit({ windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false }),
  optionalAuthenticate,
  async (req: AuthenticatedRequest, res) => {
    try {
      const details = String(req.body?.details ?? "").trim();
      if (details.length < 10) return void res.status(400).json({ success: false, error: "Please tell us what happened" });
      await fileChildSafetyReport({
        reporterId: req.user?.userId,
        targetType: "general",
        targetId: String(req.body?.about ?? "").trim() || null,
        details,
      });
      res.status(201).json({ success: true, data: {} });
    } catch (error: any) {
      const e = apiError(error);
      res.status(e.status).json({ success: false, error: e.message });
    }
  },
);

export default router;
