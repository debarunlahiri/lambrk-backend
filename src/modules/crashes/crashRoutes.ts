import { Router } from "express";
import { prisma } from "../../config/prisma";
import { AuthenticatedRequest, optionalAuthenticate } from "../../middleware/authenticate";
import { apiError } from "../../utils/apiError";

const router = Router();

/** Anyone can post here (an app can crash before sign-in), so one address is held to this many an hour. */
const PER_HOUR = 30;
const recent = new Map<string, { count: number; until: number }>();

function tooMany(ip: string): boolean {
  const now = Date.now();
  if (recent.size > 10_000) recent.clear();
  const entry = recent.get(ip);
  if (!entry || entry.until < now) {
    recent.set(ip, { count: 1, until: now + 60 * 60 * 1000 });
    return false;
  }
  return ++entry.count > PER_HOUR;
}

const text = (value: unknown, max: number) => String(value ?? "").slice(0, max);
const whole = (value: unknown) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 0 && n < 2_000_000_000 ? n : null;
};

router.post("/", optionalAuthenticate, async (req: AuthenticatedRequest, res) => {
  try {
    if (tooMany(req.ip ?? "")) {
      res.status(429).json({ success: false, error: "Too many reports" });
      return;
    }
    const b = req.body ?? {};
    if (!b.type || !b.stackTrace) {
      res.status(400).json({ success: false, error: "That report is incomplete" });
      return;
    }
    const occurred = new Date(b.occurredAt);
    await prisma.crashReport.create({
      data: {
        // Only ever the account that is sending it, and only if the crash happened on it.
        userId: req.user && req.user.userId === b.userId ? req.user.userId : null,
        fatal: b.fatal === true,
        type: text(b.type, 200),
        message: text(b.message, 1000),
        stackTrace: text(b.stackTrace, 20_000),
        thread: text(b.thread, 100),
        screen: text(b.screen, 100) || null,
        installId: text(b.installId, 64),
        manufacturer: text(b.manufacturer, 100),
        brand: text(b.brand, 100),
        model: text(b.model, 100),
        device: text(b.device, 100),
        androidVersion: text(b.androidVersion, 40),
        sdkInt: whole(b.sdkInt),
        securityPatch: text(b.securityPatch, 40) || null,
        locale: text(b.locale, 40),
        network: text(b.network, 20),
        screenSize: text(b.screenSize, 40),
        freeMemoryMb: whole(b.freeMemoryMb),
        totalMemoryMb: whole(b.totalMemoryMb),
        freeStorageMb: whole(b.freeStorageMb),
        appVersion: text(b.appVersion, 40),
        versionCode: whole(b.versionCode),
        buildType: text(b.buildType, 20),
        occurredAt: Number.isNaN(occurred.getTime()) ? new Date() : occurred,
      },
    });
    res.status(201).json({ success: true, data: {} });
  } catch (error: any) {
    const failure = apiError(error, 500, "Failed to save the report");
    res.status(failure.status).json({ success: false, error: failure.message });
  }
});

export default router;
