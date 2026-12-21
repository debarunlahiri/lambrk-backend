import { prisma } from '../../../config/prisma';
import { Prisma } from '@prisma/client';

export function findFirstUser(username: string) {
  return prisma.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' } },
    select: { id: true },
  });
}

export function createUser(data: Prisma.UserCreateArgs['data']) {
  return prisma.user.create({
    data: data,
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bio: true,
      karma: true,
      createdAt: true,
    },
  });
}

export function createRefreshToken(refreshToken: string, id: string) {
  return prisma.refreshToken.create({
    data: {
      token: refreshToken,
      userId: id,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
    },
  });
}

export function listUsers(
  id: string,
  select: {
    readonly id: true;
    readonly username: true;
    readonly displayName: true;
    readonly avatarUrl: true;
    readonly bio: true;
    readonly password: true;
    readonly karma: true;
    readonly createdAt: true;
    readonly isBanned: true;
    readonly email: true;
    readonly emailVerifiedAt: true;
    readonly emailVerifyBy: true;
  },
) {
  return prisma.user.findMany({
    where: { email: { equals: id, mode: 'insensitive' } },
    select,
    take: 2,
  });
}

export function findUser(
  id: string,
  select: {
    readonly id: true;
    readonly username: true;
    readonly displayName: true;
    readonly avatarUrl: true;
    readonly bio: true;
    readonly password: true;
    readonly karma: true;
    readonly createdAt: true;
    readonly isBanned: true;
    readonly email: true;
    readonly emailVerifiedAt: true;
    readonly emailVerifyBy: true;
  },
) {
  return prisma.user.findUnique({ where: { username: id }, select });
}

export function findFirstUserForFindByIdentifier(
  id: string,
  select: {
    readonly id: true;
    readonly username: true;
    readonly displayName: true;
    readonly avatarUrl: true;
    readonly bio: true;
    readonly password: true;
    readonly karma: true;
    readonly createdAt: true;
    readonly isBanned: true;
    readonly email: true;
    readonly emailVerifiedAt: true;
    readonly emailVerifyBy: true;
  },
) {
  return prisma.user.findFirst({ where: { username: { equals: id, mode: 'insensitive' } }, select });
}

export function findFirstUserForRegisterWithEmail(email: string) {
  return prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true, username: true, emailVerifiedAt: true, emailVerifyBy: true },
  });
}

export function updateUser(
  byEmailId: string,
  select: { readonly id: true; readonly username: true; readonly displayName: true },
  data: Prisma.UserUpdateArgs['data'],
) {
  return prisma.user.update({
    where: { id: byEmailId },
    data: data,
    select,
  });
}

export function createUserForRegisterWithEmail(
  select: { readonly id: true; readonly username: true; readonly displayName: true },
  data: Prisma.UserCreateArgs['data'],
) {
  return prisma.user.create({
    data: data,
    select,
  });
}

export function findFirstUserForAddEmailBeforeSignIn(id: string, email: string) {
  return prisma.user.findFirst({
    where: { id: { not: id }, email: { equals: email, mode: 'insensitive' } },
    select: { id: true },
  });
}

export function findUserForRequestEmailCode(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, displayName: true, email: true, emailVerifiedAt: true },
  });
}

export function findFirstUserForRequestEmailCode(userId: string, email: string) {
  return prisma.user.findFirst({
    where: { id: { not: userId }, email: { equals: email, mode: 'insensitive' } },
    select: { id: true },
  });
}

export function createRefreshTokenForStartSession(refreshToken: string, userId: string, rememberMe: boolean) {
  return prisma.refreshToken.create({
    data: {
      token: refreshToken,
      userId,
      expiresAt: new Date(Date.now() + (rememberMe ? 30 : 7) * 24 * 60 * 60 * 1000),
    },
  });
}

export function findUserForSignInWithGoogle(
  uid: string,
  select: {
    readonly id: true;
    readonly username: true;
    readonly displayName: true;
    readonly avatarUrl: true;
    readonly bio: true;
    readonly karma: true;
    readonly createdAt: true;
    readonly isBanned: true;
  },
) {
  return prisma.user.findUnique({
    where: { firebaseUid: uid },
    select,
  });
}

export function createUserForSignInWithGoogle(
  select: {
    readonly id: true;
    readonly username: true;
    readonly displayName: true;
    readonly avatarUrl: true;
    readonly bio: true;
    readonly karma: true;
    readonly createdAt: true;
    readonly isBanned: true;
  },
  data: Prisma.UserCreateArgs['data'],
) {
  return prisma.user.create({
    data: data,
    select,
  });
}

export function createRefreshTokenForSignInWithGoogle(refreshToken: string, id: string) {
  return prisma.refreshToken.create({
    data: {
      token: refreshToken,
      userId: id,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
}

export function deleteManyRefreshTokens(refreshToken: string) {
  return prisma.refreshToken.deleteMany({
    where: { token: refreshToken },
  });
}

export function findUserForRecoverAccount(username: string) {
  return prisma.user.findUnique({
    where: { username },
    select: {
      id: true,
      username: true,
      recoveryTokenHash: true,
      isBanned: true,
    },
  });
}

export function updateUserForRecoverAccount(id: string, hashedNewPassword: string, newRecoveryTokenHash: string) {
  return prisma.user.update({
    where: { id: id },
    data: {
      password: hashedNewPassword,
      recoveryTokenHash: newRecoveryTokenHash,
    },
  });
}

export function findUserForRegenerateRecoveryToken(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      isBanned: true,
    },
  });
}

export function updateUserForRegenerateRecoveryToken(userId: string, newRecoveryTokenHash: string) {
  return prisma.user.update({
    where: { id: userId },
    data: {
      recoveryTokenHash: newRecoveryTokenHash,
    },
  });
}

export function findUserForChangePassword(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      password: true,
      isBanned: true,
    },
  });
}

export function updateUserForChangePassword(userId: string, hashedNewPassword: string) {
  return prisma.user.update({
    where: { id: userId },
    data: {
      password: hashedNewPassword,
    },
  });
}

export function findUserForGetProfile(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bio: true,
      location: true,
      website: true,
      karma: true,
      createdAt: true,
      isBanned: true,
      recoveryTokenHash: true,
      email: true,
      emailVerifiedAt: true,
      emailVerifyBy: true,
    },
  });
}

export function findRefreshToken(refreshToken: string) {
  return prisma.refreshToken.findUnique({
    where: { token: refreshToken },
  });
}

export function deleteRefreshToken(tokenRecordId: string) {
  return prisma.refreshToken.delete({
    where: { id: tokenRecordId },
  });
}

export function findUserForRefreshAccessToken(tokenRecordUserId: string) {
  return prisma.user.findUnique({
    where: { id: tokenRecordUserId },
    select: { isBanned: true, email: true, emailVerifiedAt: true, emailVerifyBy: true },
  });
}

export function deleteRefreshTokenForRefreshAccessToken(tokenRecordId: string) {
  return prisma.refreshToken.delete({ where: { id: tokenRecordId } });
}

export function createRefreshTokenForRefreshAccessToken(newRefreshToken: string, tokenRecordUserId: string) {
  return prisma.refreshToken.create({
    data: {
      token: newRefreshToken,
      userId: tokenRecordUserId,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  });
}
