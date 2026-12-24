import { Response } from 'express';
import { Prisma } from '@prisma/client';

import * as crashRepo from '../repositories/crashAdminRepository';
import { contains, dayRange, orderOf, text, ticked } from '../listQuery';
import { h, pageOf } from '../utils';

const SORTS = {
  kind: 'fatal',
  error: 'type',
  device: 'model',
  android: 'androidVersion',
  version: 'appVersion',
  screen: 'screen',
  date: 'createdAt',
};

/** A condition matching [value] in any of [fields]. */
const anyOf = (value: string, fields: string[]): Prisma.CrashReportWhereInput => ({
  OR: fields.map((field) => ({ [field]: contains(value) })),
});

// GET /api/admin/crashes?q=&kind=fatal,handled&error=&user=&device=&android=&version=&screen=&dateFrom=&sort=&dir=
export const listCrashes = h(async (req, res: Response) => {
  const { limit, offset } = pageOf(req);
  const { query } = req;
  const conditions: Prisma.CrashReportWhereInput[] = [];
  const q = text(query.q);
  if (q) conditions.push(anyOf(q, ['type', 'message', 'model', 'appVersion', 'screen']));
  const kinds = ticked(query.kind);
  if (kinds?.length === 1) conditions.push({ fatal: kinds[0] === 'fatal' });
  if (text(query.error)) conditions.push(anyOf(text(query.error), ['type', 'message']));
  if (text(query.device)) conditions.push(anyOf(text(query.device), ['manufacturer', 'model']));
  if (text(query.android)) conditions.push({ androidVersion: contains(text(query.android)) });
  if (text(query.version)) conditions.push({ appVersion: contains(text(query.version)) });
  if (text(query.screen)) conditions.push({ screen: contains(text(query.screen)) });
  const user = text(query.user).replace(/^@/, '');
  if (user) conditions.push({ user: { username: contains(user) } });
  const created = dayRange(query, 'date');
  if (created) conditions.push({ createdAt: created });

  const [crashes, total] = await crashRepo.listAndCountCrashes(
    { AND: conditions },
    orderOf(query, SORTS, 'date'),
    limit,
    offset,
  );
  res.json({ success: true, data: { crashes, total } });
});
