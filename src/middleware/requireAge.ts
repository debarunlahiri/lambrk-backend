import { NextFunction, Request, Response } from "express";
import { prisma } from "../config/prisma";
import { verifyAccessToken } from "../modules/auth/utils/crypto";
import { isAdult } from "../utils/age";

/** Signing in, giving the date of birth, reporting harm and admin work must not be behind the age check. */
const OPEN = /^\/(app|auth|age|safety|crashes|admin|links)(\/|$)/;

/** Accounts already found to be adults, so the database is asked once each. */
const adults = new Set<string>();
export const forgetAge = (userId: string) => adults.delete(userId);

/** A signed-in account can do nothing until it has given a date of birth that makes it an adult. */
export async function requireAge(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (OPEN.test(req.path) || !header?.startsWith("Bearer ")) return next();
  let userId: string;
  try {
    userId = verifyAccessToken(header.substring(7)).userId;
  } catch {
    return next(); // the route's own sign-in check answers that
  }
  if (adults.has(userId)) return next();
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true } });
    if (user?.dateOfBirth && isAdult(user.dateOfBirth)) {
      if (adults.size > 50_000) adults.clear();
      adults.add(userId);
      return next();
    }
    res.status(403).json({
      success: false,
      code: "DOB_REQUIRED",
      error: "Please add your date of birth to continue. Update the app if you don't see where.",
    });
  } catch (error) {
    next(error);
  }
}
