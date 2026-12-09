import type { Clock } from "@identgineer/identity";
import { ACCESS_TOKEN_SECONDS } from "./limits.ts";
import type { IdSource } from "./ids.ts";

export interface Tokens {
  readonly jwt: string;
  readonly refreshToken: string;
}

export interface SessionRecord {
  readonly id: string;
  readonly userId: number;
  secret: string;
  readonly deviceName: string | null;
  /** When the sign-in happened; none for the session a password change or reset opens. */
  readonly loginAt: number | null;
  lastActiveAt: number;
}

export interface AccessRecord {
  readonly token: string;
  readonly userId: number;
  readonly sessionId: string;
  readonly expiresAt: number;
}

export interface SessionMetadata {
  readonly deviceName: string;
  readonly loginAt: number;
}

export interface SessionsOptions {
  readonly clock: Pick<Clock, "now">;
  readonly ids: IdSource;
}

/** The sessions of every account, their rotating refresh tokens and the access tokens issued for them. */
export const createSessions = ({ clock, ids }: SessionsOptions) => {
  const sessions = new Map<string, SessionRecord>();
  const accessTokens = new Map<string, AccessRecord>();

  const issueAccessToken = (userId: number, sessionId: string): string => {
    const token = ids.next("access-token");
    accessTokens.set(token, {
      token,
      userId,
      sessionId,
      expiresAt: clock.now() + ACCESS_TOKEN_SECONDS * 1000,
    });
    return token;
  };

  const refreshTokenOf = (session: SessionRecord): string => `${session.id}.${session.secret}`;

  /** The session a refresh token names, if its secret is the current one: exactly `id.secret`. */
  const sessionOf = (refreshToken: string): SessionRecord | undefined => {
    const parts = refreshToken.split(".");
    if (parts.length !== 2) return undefined;
    const session = sessions.get(parts[0] ?? "");
    return session?.secret === parts[1] ? session : undefined;
  };

  const end = (ids_: readonly string[]): void => {
    for (const [token, record] of accessTokens) {
      if (ids_.includes(record.sessionId)) accessTokens.delete(token);
    }
    for (const id of ids_) sessions.delete(id);
  };

  const of = (userId: number): SessionRecord[] =>
    [...sessions.values()].filter((session) => session.userId === userId);

  return {
    open: (userId: number, metadata: SessionMetadata | null): Tokens => {
      const session: SessionRecord = {
        id: ids.next("session"),
        userId,
        secret: ids.next("refresh-secret"),
        deviceName: metadata?.deviceName ?? null,
        loginAt: metadata === null ? null : metadata.loginAt,
        lastActiveAt: clock.now(),
      };
      sessions.set(session.id, session);
      return { jwt: issueAccessToken(userId, session.id), refreshToken: refreshTokenOf(session) };
    },
    /** A new refresh secret and access token for the session; the old secret never works again. */
    rotate: (refreshToken: string): Tokens | undefined => {
      const session = sessionOf(refreshToken);
      if (session === undefined) return undefined;
      session.secret = ids.next("refresh-secret");
      session.lastActiveAt = clock.now();
      return {
        jwt: issueAccessToken(session.userId, session.id),
        refreshToken: refreshTokenOf(session),
      };
    },
    /** The access token's record while it is unexpired. */
    verify: (token: string): AccessRecord | undefined => {
      const record = accessTokens.get(token);
      return record !== undefined && record.expiresAt > clock.now() ? record : undefined;
    },
    sessionOf,
    exists: (sessionId: string): boolean => sessions.has(sessionId),
    of,
    /** Ends one of the account's sessions; false when the id is none of its own. */
    revoke: (userId: number, sessionId: string): boolean => {
      if (sessions.get(sessionId)?.userId !== userId) return false;
      end([sessionId]);
      return true;
    },
    invalidate: (userId: number): void => {
      end(of(userId).map((session) => session.id));
    },
    dropAccessToken: (token: string): void => {
      accessTokens.delete(token);
    },
  };
};

export type Sessions = ReturnType<typeof createSessions>;
