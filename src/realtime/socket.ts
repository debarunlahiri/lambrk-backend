import type { Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { prisma } from "../config/prisma";
import { verifyAccessToken } from "../modules/auth/utils/crypto";
import { arrived, isConnected, left } from "../utils/presence";

/**
 * One socket per signed-in app. Mostly "look again" nudges:
 *   { t: "chat", c }    something changed in chat c (new, edited, deleted, seen, reacted)
 *   { t: "typing", c }  someone started or stopped typing in chat c
 *   { t: "notif" }      a new notification for this user
 *   { t: "presence" }   someone in one of their chats came online or left
 * The app answers a nudge with the ordinary REST call, so access rules stay in one place.
 * Live locations travel on the socket itself, both ways:
 *   app:    { t: "loc", m, latitude, longitude, speed } or { t: "loc", m, content } when encrypted
 *   server: { t: "loc-ack", m, ok } to the sender, and { t: "loc", c, m, s, ..., at } to the chat
 * Clients are kept in this process's memory (the API is a single process).
 */
const clients = new Map<string, Set<WebSocket>>();

/** A socket that drops and is back within this never counted as leaving. */
const LEAVE_GRACE_MS = 5_000;

/** Tells whoever shares a chat with [userId], and is connected, to look again. */
async function announce(userId: string) {
  const others = [...clients.keys()].filter((id) => id !== userId);
  if (!others.length) return;
  const rows = await prisma.conversationMember.findMany({
    where: { userId: { in: others }, conversation: { members: { some: { userId } } } },
    select: { userId: true },
    distinct: ["userId"],
  });
  for (const r of rows) emitToUser(r.userId, { t: "presence" });
}
const tell = (userId: string) => announce(userId).catch((e) => console.error("Could not announce presence:", e));

/** More than this from one socket in ten seconds is a runaway or an attack. */
const MAX_PER_10S = 60;

type MoveLocation = (userId: string, messageId: string, body: unknown) => Promise<void>;
let moveLocation: MoveLocation | null = null;
/** The messages module says how a location is checked and stored; it imports this file, not the reverse. */
export const onLocation = (handler: MoveLocation) => {
  moveLocation = handler;
};

export function attachSocket(server: Server) {
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024 });

  wss.on("connection", (socket, request) => {
    // The token travels in the header of the upgrade request, never in the URL (URLs end up in logs).
    const header = String(request.headers.authorization ?? "");
    const token = header.substring(7);
    let userId: string;
    try {
      if (!header.startsWith("Bearer ")) throw new Error("no token");
      userId = verifyAccessToken(token).userId;
    } catch {
      socket.close(4401, "Unauthorized");
      return;
    }
    const mine = clients.get(userId) ?? new Set();
    // A few devices each; more than that is a runaway or an attack.
    if (mine.size >= 8) return socket.close(4429, "Too many connections");
    mine.add(socket);
    clients.set(userId, mine);
    const wasAway = !isConnected(userId);
    arrived(userId);
    if (wasAway) tell(userId);

    let alive = true;
    socket.on("pong", () => (alive = true));
    let since = Date.now();
    let received = 0;
    socket.on("message", async (data) => {
      if (Date.now() - since > 10_000) [since, received] = [Date.now(), 0];
      if (++received > MAX_PER_10S) return socket.terminate();
      let body: any;
      try {
        body = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (body?.t !== "loc" || typeof body.m !== "string" || !moveLocation) return;
      // A socket outlives its token; one that has run out may not write.
      try {
        verifyAccessToken(token);
      } catch {
        return socket.close(4401, "Unauthorized");
      }
      const ok = await moveLocation(userId, body.m, body).then(
        () => true,
        () => false, // the app tries again over HTTP, which says why
      );
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: "loc-ack", m: body.m, ok }));
    });
    const beat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 30_000);
    socket.on("close", () => {
      clearInterval(beat);
      mine.delete(socket);
      if (mine.size || clients.get(userId) !== mine) return;
      clients.delete(userId);
      setTimeout(() => {
        if (clients.has(userId)) return;
        left(userId);
        tell(userId);
      }, LEAVE_GRACE_MS);
    });
    socket.on("error", () => socket.terminate());
    socket.send(JSON.stringify({ t: "hello" }));
  });
  return wss;
}

export function emitToUser(userId: string, event: Record<string, unknown>) {
  const mine = clients.get(userId);
  if (!mine) return;
  const text = JSON.stringify(event);
  mine.forEach((s) => s.readyState === WebSocket.OPEN && s.send(text));
}

/** Everyone in a conversation, except [exceptUserId] (whoever caused the change already knows). */
export async function emitToConversation(
  conversationId: string,
  event: Record<string, unknown>,
  exceptUserId?: string,
) {
  if (!clients.size) return;
  const members = await prisma.conversationMember.findMany({
    where: { conversationId },
    select: { userId: true },
  });
  for (const m of members) {
    if (m.userId !== exceptUserId) emitToUser(m.userId, { ...event, c: conversationId });
  }
}
