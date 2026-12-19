import { Router } from "express";
import { prisma } from "../../config/prisma";
import { authenticate, AuthenticatedRequest } from "../../middleware/authenticate";
import { forgetAge } from "../../middleware/requireAge";
import { isAdult, MINIMUM_AGE, parseBirthDate, UNDERAGE_REASON } from "../../utils/age";
import { apiError } from "../../utils/apiError";

/** A person's own date of birth. It is never part of a profile and nobody else can read it. */
const router = Router();
router.use(authenticate);

/** A mistake can be corrected for this long after the date is first given; then it is fixed. */
const CHANGE_DAYS = 30;

async function record(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true, dateOfBirthSetAt: true } });
  const changeUntil = user?.dateOfBirth && user.dateOfBirthSetAt
    ? new Date(user.dateOfBirthSetAt.getTime() + CHANGE_DAYS * 24 * 60 * 60 * 1000)
    : null;
  return {
    dateOfBirth: user?.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    firstSetAt: user?.dateOfBirthSetAt ?? null,
    changeUntil: changeUntil?.toISOString() ?? null,
    canChange: !changeUntil || changeUntil.getTime() > Date.now(),
    minimumAge: MINIMUM_AGE,
  };
}

router.get("/", async (req: AuthenticatedRequest, res) => {
  try {
    const { firstSetAt: _, ...data } = await record(req.user!.userId);
    res.json({ success: true, data });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
});

router.put("/", async (req: AuthenticatedRequest, res) => {
  try {
    const birth = parseBirthDate(req.body?.dateOfBirth);
    if (!birth) return void res.status(400).json({ success: false, error: "Enter a valid date of birth" });
    const userId = req.user!.userId;
    const before = await record(userId);
    // Before the age check: a locked date can't be changed to anything.
    if (!before.canChange) {
      return void res.status(409).json({
        success: false,
        code: "DOB_LOCKED",
        error: `Your date of birth can't be changed more than ${CHANGE_DAYS} days after you added it. Contact us if it's wrong.`,
      });
    }
    forgetAge(userId);
    if (!isAdult(birth)) {
      // Closed at once, and the date itself is not kept: no more is collected from a child than needed.
      await prisma.user.update({
        where: { id: userId },
        data: { isBanned: true, banReason: UNDERAGE_REASON, privateAccount: true, messageButtonEnabled: false },
      });
      return void res.status(403).json({
        success: false,
        code: "UNDERAGE",
        error: `You must be at least ${MINIMUM_AGE} to use Lambrk. This account has been closed.`,
      });
    }
    // The 30 days run from the first time, so correcting it doesn't start them again.
    await prisma.user.update({ where: { id: userId }, data: { dateOfBirth: birth, dateOfBirthSetAt: before.firstSetAt ?? new Date() } });
    const { firstSetAt: _, ...data } = await record(userId);
    res.json({ success: true, data });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
});

export default router;
