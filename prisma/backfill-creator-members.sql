-- One-off: add the creator of every existing community as a member.
-- Safe to run more than once.
INSERT INTO community_members (id, community_id, user_id, created_at)
SELECT gen_random_uuid()::text, c.id, c.creator_id, c.created_at
FROM communities c
ON CONFLICT (community_id, user_id) DO NOTHING;
