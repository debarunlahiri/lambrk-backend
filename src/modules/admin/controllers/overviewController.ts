import { Response } from 'express';

import * as overviewRepo from '../repositories/overviewRepository';
import { h } from '../utils';

const DAY = 24 * 60 * 60 * 1000;
const CHART_DAYS = 14;

// GET /api/admin/overview
export const getOverview = h(async (_req, res: Response) => {
  const now = Date.now();
  // Whole UTC days, today included.
  const first = new Date(Math.floor(now / DAY) * DAY - (CHART_DAYS - 1) * DAY);
  const [counts, joined] = await Promise.all([
    overviewRepo.countEverything(new Date(now - 7 * DAY), new Date(now - DAY)),
    overviewRepo.listSignupTimes(first),
  ]);
  const [users, newUsers, bannedUsers, activeUsers, posts, comments, flags, postReports, chatReports, safety, crashes] =
    counts;
  const signups = Array.from({ length: CHART_DAYS }, (_, i) => ({
    date: new Date(first.getTime() + i * DAY).toISOString().slice(0, 10),
    count: 0,
  }));
  for (const { createdAt } of joined) {
    const day = signups[Math.floor((createdAt.getTime() - first.getTime()) / DAY)];
    if (day) day.count += 1;
  }
  res.json({
    success: true,
    data: {
      users: { total: users, newThisWeek: newUsers, banned: bannedUsers, activeToday: activeUsers },
      content: { posts, comments },
      queue: { flags, postReports, chatReports, safetyReports: safety },
      crashesToday: crashes,
      signups,
    },
  });
});
