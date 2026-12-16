import { Request, Response } from "express";
import { prisma } from "../../../config/prisma";
import { apiError } from "../../../utils/apiError";
import { AuthenticatedRequest } from "../../../middleware/authenticate";

const KINDS = ["hidden", "not_interested", "fewer"];

/** "Hide this post", "Not interested" and "fewer like this": it leaves the feeds either way. */
export const postFeedback = async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).user!.userId;
    const kind = String(req.body?.kind ?? "");
    if (!KINDS.includes(kind))
      throw Object.assign(new Error("Unknown action"), { status: 400 });
    const post = await prisma.post.findUnique({
      where: { id: req.params.id },
      select: { id: true, isLoopMix: true },
    });
    if (!post) throw Object.assign(new Error("Post not found"), { status: 404 });
    const key = { userId, postId: post.id };
    await prisma.postFeedback.upsert({
      where: { userId_postId: key },
      create: { ...key, kind },
      update: { kind },
    });
    // LoopMix ranking also learns to show less from that creator.
    if (post.isLoopMix && kind !== "hidden")
      await prisma.reelView.upsert({
        where: { userId_postId: key },
        create: { ...key, notInterested: true },
        update: { notInterested: true },
      });
    res.json({ success: true, data: { done: true } });
  } catch (e) {
    const err = apiError(e);
    res.status(err.status).json({ success: false, error: err.message });
  }
};
