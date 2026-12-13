import { PrismaClient } from '@prisma/client';

/** The one Prisma client (one connection pool) shared by every module. */
export const prisma = new PrismaClient({ log: ['error'] });
