import * as ageRepo from '../repositories/ageRepository';
import { Response } from 'express';

import { MINIMUM_AGE, parseBirthDate, isAdult } from '../../../utils/age';
import { AuthenticatedRequest } from '../../../middleware/authenticate';
import { apiError } from '../../../utils/apiError';
import { forgetAge } from '../../../middleware/requireAge';

/** A mistake can be corrected for this long after the date is first given; then it is fixed. */
const CHANGE_DAYS = 30;

async function record(userId: string) {
  const user = await ageRepo.findUser(userId);
  const changeUntil =
    user?.dateOfBirth && user.dateOfBirthSetAt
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

export const getAge = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { firstSetAt: _, ...data } = await record(req.user!.userId);
    res.json({ success: true, data });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
};

export const saveAge = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const birth = parseBirthDate(req.body?.dateOfBirth);
    if (!birth) return void res.status(400).json({ success: false, error: 'Enter a valid date of birth' });
    const userId = req.user!.userId;
    const before = await record(userId);
    // Before the age check: a locked date can't be changed to anything.
    if (!before.canChange) {
      return void res.status(409).json({
        success: false,
        code: 'DOB_LOCKED',
        error: `Your date of birth can't be changed more than ${CHANGE_DAYS} days after you added it. Contact us if it's wrong.`,
      });
    }
    forgetAge(userId);
    if (!isAdult(birth)) {
      // Closed at once, and the date itself is not kept: no more is collected from a child than needed.
      await ageRepo.updateUser(userId);
      return void res.status(403).json({
        success: false,
        code: 'UNDERAGE',
        error: `You must be at least ${MINIMUM_AGE} to use Lambrk. This account has been closed.`,
      });
    }
    // The 30 days run from the first time, so correcting it doesn't start them again.
    await ageRepo.updateUserForSaveAge(userId, birth, before.firstSetAt);
    const { firstSetAt: _, ...data } = await record(userId);
    res.json({ success: true, data });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
};
