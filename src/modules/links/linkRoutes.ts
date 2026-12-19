import { Router } from "express";
import { prisma } from "../../config/prisma";
import { AuthenticatedRequest, optionalAuthenticate } from "../../middleware/authenticate";
import { apiError } from "../../utils/apiError";
import { SHORT_CODE } from "../../utils/shortCode";

/**
 * A record of share links: when one was shared and where to, and when one was opened. The app and website
 * send the link itself; what it points to is worked out here, so a made-up target can't be recorded.
 */
const router = Router();

const KINDS = ["SHARE", "OPEN"];
const SOURCES = ["android", "web"];

async function targetOf(link: string) {
  let parts: string[];
  try {
    const url = new URL(link);
    parts = url.pathname.split("/").filter(Boolean);
  } catch {
    return null;
  }
  const [first, second] = parts;
  const postKey = parts.length === 2 && first === "post" ? second : parts.length === 1 && SHORT_CODE.test(first) ? first : null;
  if (postKey) {
    const post = await prisma.post.findFirst({
      where: SHORT_CODE.test(postKey) ? { shortCode: postKey } : { id: postKey },
      select: { id: true, userId: true },
    });
    return post && { targetType: "post", targetId: post.id, ownerId: post.userId };
  }
  const username = parts.length === 2 && first === "user" ? second : parts.length === 1 ? first : null;
  if (!username) return null;
  const user = await prisma.user.findFirst({
    where: { username: { equals: username, mode: "insensitive" } },
    select: { id: true },
  });
  return user && { targetType: "profile", targetId: user.id, ownerId: user.id };
}

router.post("/events", optionalAuthenticate, async (req: AuthenticatedRequest, res) => {
  try {
    const { kind, link, channel, source } = req.body ?? {};
    if (!KINDS.includes(kind) || !SOURCES.includes(source) || typeof link !== "string" || link.length > 300) {
      return void res.status(400).json({ success: false, error: "That record is not valid" });
    }
    const target = await targetOf(link);
    // A link to nothing is not worth keeping, and saying so would tell a stranger what exists.
    if (target) {
      await prisma.linkEvent.create({
        data: {
          kind,
          source,
          link: link.slice(0, 300),
          channel: typeof channel === "string" ? channel.slice(0, 40) : null,
          userId: req.user?.userId ?? null,
          ...target,
        },
      });
    }
    res.status(201).json({ success: true, data: {} });
  } catch (error: any) {
    const e = apiError(error);
    res.status(e.status).json({ success: false, error: e.message });
  }
});

export default router;
