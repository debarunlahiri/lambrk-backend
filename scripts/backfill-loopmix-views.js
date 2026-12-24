/*
 * Run once after deploying: LoopMix clips had no view total of their own. Gives each the number of different
 * people, other than its creator, already recorded as watching or seeing it. Running it again changes nothing.
 */
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const db = new PrismaClient();

db.$executeRaw`
  UPDATE posts p SET view_count = seen.people
  FROM (
    SELECT v.post_id, COUNT(DISTINCT v.user_id)::int AS people
    FROM (
      SELECT post_id, user_id FROM reel_views WHERE views > 0
      UNION SELECT post_id, user_id FROM post_views
    ) v
    JOIN posts owner ON owner.id = v.post_id AND owner.user_id <> v.user_id
    GROUP BY v.post_id
  ) seen
  WHERE p.id = seen.post_id AND p.is_loopmix AND p.view_count < seen.people`
  .then((count) => console.log(`Updated ${count} LoopMix clips`))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
