const logged = new WeakSet<object>();

const isPrismaError = (e: any): boolean =>
  !!e &&
  ((typeof e.code === 'string' && /^P\d{4}$/.test(e.code)) || String(e.constructor?.name).startsWith('PrismaClient'));

/**
 * Turns any thrown error into { status, message } for the client.
 * Database (Prisma) errors never reach the app as raw text: the full error (query, file paths) is logged on
 * the server once, and the client gets a short, friendly message. Other errors keep their own message.
 */
export function apiError(
  e: any,
  fallbackStatus = 500,
  fallbackMessage = 'Something went wrong',
): { status: number; message: string } {
  if (!isPrismaError(e)) return { status: e?.status || fallbackStatus, message: e?.message || fallbackMessage };

  if (typeof e === 'object' && !logged.has(e)) {
    logged.add(e);
    console.error('Database error:', e);
  }

  const code: string | undefined = e.code;
  const field = String(e.meta?.field_name ?? e.meta?.constraint ?? '');

  if (code === 'P2003') {
    // The account in the token doesn't exist (any more) in this database, e.g. after the database was reset or replaced.
    if (/user_id|author|follower|following/i.test(field)) {
      return { status: 401, message: 'Your session is no longer valid. Please sign in again.' };
    }
    return { status: 400, message: 'That item no longer exists.' };
  }
  if (code === 'P2002') return { status: 409, message: 'That already exists.' };
  if (code === 'P2025') return { status: 404, message: 'Not found.' };
  if (code === 'P2000') return { status: 400, message: 'One of the values is too long.' };
  if (code && /^P1\d{3}$/.test(code))
    return { status: 503, message: 'The service is temporarily unavailable. Please try again shortly.' };
  if (String(e.constructor?.name) === 'PrismaClientInitializationError') {
    return { status: 503, message: 'The service is temporarily unavailable. Please try again shortly.' };
  }
  if (String(e.constructor?.name) === 'PrismaClientValidationError')
    return { status: 400, message: 'That request was not valid.' };
  return { status: 500, message: 'Something went wrong on our side. Please try again.' };
}

/** An error that answers with [status] instead of 500. */
export const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });
