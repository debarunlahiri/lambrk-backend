import type { Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { prisma } from "../config/prisma";
import { verifyAccessToken } from "../modules/auth/utils/crypto";

/**
 * One socket per signed-in app. It carries no data, only "look again" nudges:
 *   { t: "chat", c }    something changed in chat c (new, edited, deleted, seen, reacted)
 *   { t: "typing", c }  someone started or stopped typing in chat c
 *   { t: "notif" }      a new notification for this user
 * The app answers a nudge with the ordinary REST call, so access rules stay in one place.
 * Clients are kept in this process's memory (the API is a single process).
 */
const clients = new Map<string, Set<WebSocket>>();

export function attachSocket(server: Server) {
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });

  wss.on("connection", (socket, request) => {
    // The token travels in the header of the upgrade request, never in the URL (URLs end up in logs).
    const header = String(request.headers.authorization ?? "");
    let userId: string;
    try {
      if (!header.startsWith("Bearer ")) throw new Error("no token");
      userId = verifyAccessToken(header.substring(7)).userId;
    } catch {
      socket.close(4401, "Unauthorized");
      return;
    }
    const mine = clients.get(userId) ?? new Set();
    mine.add(socket);
    clients.set(userId, mine);

    let alive = true;
    socket.on("pong", () => (alive = true));
    socket.on("message", () => {}); // nothing is accepted from the app
    const beat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 30_000);
    socket.on("close", () => {
      clearInterval(beat);
      mine.delete(socket);
      if (!mine.size) clients.delete(userId);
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
