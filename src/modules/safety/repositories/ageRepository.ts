import { prisma } from '../../../config/prisma';
import { UNDERAGE_REASON } from '../../../utils/age';

export function findUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { dateOfBirth: true, dateOfBirthSetAt: true },
  });
}

export function updateUser(userId: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { isBanned: true, banReason: UNDERAGE_REASON, privateAccount: true, messageButtonEnabled: false },
  });
}

export function updateUserForSaveAge(userId: string, birth: Date, firstSetAt: Date | null) {
  return prisma.user.update({
    where: { id: userId },
    data: { dateOfBirth: birth, dateOfBirthSetAt: firstSetAt ?? new Date() },
  });
}
