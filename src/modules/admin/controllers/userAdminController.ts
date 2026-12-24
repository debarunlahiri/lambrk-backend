import { Response } from 'express';
import { Prisma } from '@prisma/client';

import * as userRepo from '../repositories/userAdminRepository';
import { h, notFound, pageOf, UUID_RE } from '../utils';

const toUser = ({ _count, emailVerifiedAt, ...u }: any) => ({
  ...u,
  emailVerified: !!emailVerifiedAt,
  posts: _count.posts,
  comments: _count.comments,
});

const text = (value: unknown) =>
  String(value ?? '')
    .trim()
    .slice(0, 100);

/** A contains-pattern in which what was typed is only ever taken literally. */
const like = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

/** The ticked values of a filter, or none where all or nothing is ticked. */
function ticked<T extends string>(value: unknown, choices: Record<T, Prisma.Sql>): Prisma.Sql | null {
  const picked = text(value)
    .split(',')
    .filter((v): v is T => Object.prototype.hasOwnProperty.call(choices, v));
  if (!picked.length) return null;
  return Prisma.sql`(${Prisma.join(
    picked.map((v) => choices[v]),
    ' OR ',
  )})`;
}

function conditionsOf(query: Record<string, unknown>): Prisma.Sql[] {
  const conditions: (Prisma.Sql | null)[] = [];
  const q = text(query.q).replace(/^@/, '');
  const user = text(query.user).replace(/^@/, '');
  const email = text(query.email);
  if (q) {
    conditions.push(
      Prisma.sql`(u.username ILIKE ${like(q)} OR u.display_name ILIKE ${like(q)} OR u.email ILIKE ${like(q)})`,
    );
  }
  if (user) conditions.push(Prisma.sql`(u.username ILIKE ${like(user)} OR u.display_name ILIKE ${like(user)})`);
  if (email) conditions.push(Prisma.sql`u.email ILIKE ${like(email)}`);
  conditions.push(
    ticked(query.emailState, {
      verified: Prisma.sql`(u.email IS NOT NULL AND u.email_verified_at IS NOT NULL)`,
      unverified: Prisma.sql`(u.email IS NOT NULL AND u.email_verified_at IS NULL)`,
      none: Prisma.sql`u.email IS NULL`,
    }),
    ticked(query.gender, {
      WOMAN: Prisma.sql`u.gender = 'WOMAN'`,
      MAN: Prisma.sql`u.gender = 'MAN'`,
      NONBINARY: Prisma.sql`u.gender = 'NONBINARY'`,
      unset: Prisma.sql`u.gender IS NULL`,
    }),
    ticked(query.status, { active: Prisma.sql`NOT u.is_banned`, banned: Prisma.sql`u.is_banned` }),
  );
  for (const [name, column] of Object.entries(userRepo.COUNTS)) {
    const min = text(query[`${name}Min`]);
    const max = text(query[`${name}Max`]);
    if (/^-?\d{1,9}$/.test(min)) conditions.push(Prisma.sql`${column} >= ${Number(min)}`);
    if (/^-?\d{1,9}$/.test(max)) conditions.push(Prisma.sql`${column} <= ${Number(max)}`);
  }
  for (const [name, column] of Object.entries(userRepo.DATES)) {
    const from = text(query[`${name}From`]);
    const to = text(query[`${name}To`]);
    // Whole days in UTC, the last one included.
    const day = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
    if (day(from)) conditions.push(Prisma.sql`${column} >= ${from}::date`);
    if (day(to)) conditions.push(Prisma.sql`${column} < ${to}::date + 1`);
  }
  return conditions.filter((c): c is Prisma.Sql => !!c);
}

// GET /api/admin/users?q=&user=&email=&emailState=&status=&postsMin=&joinedFrom=&sort=&dir=&limit=&offset=
export const listUsers = h(async (req, res: Response) => {
  const { limit, offset } = pageOf(req);
  const asked = text(req.query.sort);
  const sort = Object.prototype.hasOwnProperty.call(userRepo.SORTS, asked)
    ? (asked as keyof typeof userRepo.SORTS)
    : 'joined';
  const descending = req.query.dir !== 'asc';
  res.json({
    success: true,
    data: await userRepo.listAndCountUsers(conditionsOf(req.query), sort, descending, limit, offset),
  });
});

// POST /api/admin/users/:id/ban  { banned: boolean, reason? }
export const banUser = h(async (req, res: Response) => {
  const { id } = req.params;
  if (!UUID_RE.test(id) || !(await userRepo.findUserId(id))) return notFound(res, 'User');
  const banned = req.body?.banned;
  const reason = String(req.body?.reason ?? '')
    .trim()
    .slice(0, 500);
  if (typeof banned !== 'boolean' || (banned && !reason)) {
    res.status(400).json({ success: false, error: 'Say whether to ban, and give a reason when banning' });
    return;
  }
  const [user] = await userRepo.setBan(id, banned, banned ? reason : null);
  res.json({ success: true, data: toUser(user) });
});
