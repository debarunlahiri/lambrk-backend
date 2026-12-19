import { createHash } from "crypto";
import { Router } from "express";
import { prisma } from "../../config/prisma";
import { authenticate, AuthenticatedRequest } from "../../middleware/authenticate";
import { emitToConversation } from "../../realtime/socket";
import { apiError } from "../../utils/apiError";

/**
 * Public keys, the person's own PIN-locked copy of their private key, and which chats are encrypted.
 * The server never sees a private key or a PIN, and cannot open the backup.
 */
const router = Router();
router.use(authenticate);

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });

const handle =
  (fn: (req: AuthenticatedRequest) => Promise<unknown>) => async (req: any, res: any) => {
    try {
      res.json({ success: true, data: await fn(req) });
    } catch (e: any) {
      const err = apiError(e);
      res.status(err.status).json({ success: false, error: err.message });
    }
  };

/** Which phone and app a change came from, as the app reports it. */
const deviceOf = (body: any) => ({
  device: String(body?.device ?? "").slice(0, 100) || null,
  osVersion: String(body?.osVersion ?? "").slice(0, 40) || null,
  appVersion: String(body?.appVersion ?? "").slice(0, 40) || null,
});

/** The same number the app shows for two keys. */
function securityCode(one: string, two: string): string {
  const digest = createHash("sha256").update([one, two].sort().join("|")).digest();
  return Array.from({ length: 6 }, (_, i) => String(digest.readUIntBE(i * 3, 3) % 100_000).padStart(5, "0")).join(" ");
}

async function recordCode(first: { id: string; key: string }, second: { id: string; key: string }) {
  const [a, b] = [first, second].sort((x, y) => (x.id < y.id ? -1 : 1));
  const data = { code: securityCode(a.key, b.key), publicKeyA: a.key, publicKeyB: b.key };
  const where = { userAId_userBId: { userAId: a.id, userBId: b.id } };
  const known = await prisma.securityCode.findUnique({ where });
  if (known?.code === data.code) return;
  await prisma.securityCode.upsert({ where, create: { userAId: a.id, userBId: b.id, ...data }, update: data });
}

/** Records my code with everyone I share a chat with who has a key. */
async function recordCodesFor(userId: string, publicKey: string) {
  const others = await prisma.chatKey.findMany({
    where: {
      userId: { not: userId },
      user: { conversations: { some: { conversation: { members: { some: { userId } } } } } },
    },
    select: { userId: true, publicKey: true },
  });
  for (const other of others) {
    await recordCode({ id: userId, key: publicKey }, { id: other.userId, key: other.publicKey });
  }
}

router.get(
  "/keys/me",
  handle(async (req) => {
    const key = await prisma.chatKey.findUnique({ where: { userId: req.user!.userId } });
    return { publicKey: key?.publicKey ?? null, backup: key?.backup ?? null };
  }),
);

/** Sets or replaces my key. A null backup removes the copy kept here. */
router.put(
  "/keys/me",
  handle(async (req) => {
    const publicKey = String(req.body?.publicKey ?? "");
    const backup = req.body?.backup == null ? null : String(req.body.backup);
    if (!/^[A-Za-z0-9+/=]{80,200}$/.test(publicKey)) throw fail(400, "That key is not valid");
    if (backup && backup.length > 4000) throw fail(400, "That backup is not valid");
    const userId = req.user!.userId;
    const device = deviceOf(req.body);
    const before = await prisma.chatKey.findUnique({ where: { userId } });
    const changed = before?.publicKey !== publicKey;
    const events: string[] = [];
    if (changed) events.push(before ? "KEY_REPLACED" : "KEY_CREATED");
    if (backup && backup !== before?.backup) events.push("BACKUP_SAVED");
    if (!backup && before?.backup) events.push("BACKUP_REMOVED");
    // The key and the record of it are saved together.
    await prisma.$transaction([
      prisma.chatKey.upsert({
        where: { userId },
        create: { userId, publicKey, backup, ...device },
        update: { publicKey, backup, ...device },
      }),
      prisma.encryptionEvent.createMany({
        data: events.map((type) => ({
          userId,
          type,
          publicKey,
          previousPublicKey: changed ? (before?.publicKey ?? null) : null,
          hasBackup: !!backup,
          ip: req.ip ?? null,
          ...device,
        })),
      }),
    ]);
    if (changed) await recordCodesFor(userId, publicKey);
    return {};
  }),
);

async function membersWithKeys(conversationId: string, userId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, members: { some: { userId } } },
    select: {
      id: true,
      isGroup: true,
      encrypted: true,
      members: {
        select: {
          userId: true,
          isAdmin: true,
          user: { select: { username: true, displayName: true, chatKey: { select: { publicKey: true } } } },
        },
      },
    },
  });
  if (!conversation) throw fail(404, "Conversation not found");
  return conversation;
}

const present = (conversation: Awaited<ReturnType<typeof membersWithKeys>>) => ({
  // In force only once everyone has a key; "wanted" is what the switch is set to.
  encrypted: conversation.encrypted && conversation.members.every((m) => m.user.chatKey),
  wanted: conversation.encrypted,
  members: conversation.members.map((m) => ({
    userId: m.userId,
    name: m.user.displayName || m.user.username,
    publicKey: m.user.chatKey?.publicKey ?? null,
  })),
});

router.get(
  "/conversations/:id",
  handle(async (req) => {
    const userId = req.user!.userId;
    const conversation = await membersWithKeys(req.params.id, userId);
    const mine = conversation.members.find((m) => m.userId === userId)?.user.chatKey?.publicKey;
    if (mine) {
      for (const m of conversation.members) {
        const theirs = m.user.chatKey?.publicKey;
        if (m.userId !== userId && theirs) await recordCode({ id: userId, key: mine }, { id: m.userId, key: theirs });
      }
    }
    return present(conversation);
  }),
);

/** Turns encryption on or off for a chat. On needs every member to have a key. */
router.post(
  "/conversations/:id",
  handle(async (req) => {
    const userId = req.user!.userId;
    const enabled = req.body?.enabled === true;
    const conversation = await membersWithKeys(req.params.id, userId);
    const me = conversation.members.find((m) => m.userId === userId)!;
    // Turning protection off affects everyone, so in a group it is an admin's call.
    if (!enabled && conversation.isGroup && !me.isAdmin) throw fail(403, "Only a group admin can turn encryption off");
    if (enabled) {
      const missing = conversation.members.filter((m) => !m.user.chatKey).map((m) => m.user.displayName || m.user.username);
      if (missing.length) {
        throw fail(409, `Waiting for ${missing.slice(0, 3).join(", ")} to set up encryption in the app`);
      }
    }
    await prisma.$transaction([
      prisma.conversation.update({ where: { id: conversation.id }, data: { encrypted: enabled } }),
      prisma.encryptionEvent.create({
        data: {
          userId,
          type: enabled ? "ENCRYPTION_ON" : "ENCRYPTION_OFF",
          conversationId: conversation.id,
          ip: req.ip ?? null,
          ...deviceOf(req.body),
        },
      }),
    ]);
    emitToConversation(conversation.id, { t: "chat" }).catch(() => {});
    return present(await membersWithKeys(conversation.id, userId));
  }),
);

export default router;
