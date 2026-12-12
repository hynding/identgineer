import type { Clock } from "@identgineer/identity";
import { ACCESS_TOKEN_SECONDS, SESSIONS_PER_ACCOUNT } from "./limits.ts";
import type { IdSource } from "./ids.ts";

export interface Tokens {
  readonly jwt: string;
  readonly refreshToken: string;
}

export interface SessionRecord {
  readonly id: string;
  readonly userId: number;
  readonly secret: string;
  /** A refresh replaces the session with a successor; the replaced one is listed no more. */
  status: "active" | "rotated";
  readonly deviceName: string | null;
  /** When the sign-in happened; none for the session a password change or reset opens. */
  readonly loginAt: number | null;
  readonly lastActiveAt: number;
}

export interface AccessRecord {
  readonly token: string;
  readonly userId: number;
  /** The session the token acts for; a refresh moves its tokens to the successor. */
  sessionId: string;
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

  const purgeExpired = (): void => {
    const now = clock.now();
    for (const [token, record] of accessTokens) {
      if (record.expiresAt <= now) accessTokens.delete(token);
    }
  };

  const issueAccessToken = (userId: number, sessionId: string): string => {
    purgeExpired();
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

  /** The session a refresh token names, if it is active and the secret is its own: exactly `id.secret`. */
  const sessionOf = (refreshToken: string): SessionRecord | undefined => {
    const parts = refreshToken.split(".");
    if (parts.length !== 2) return undefined;
    const session = sessions.get(parts[0] ?? "");
    return session?.status === "active" && session.secret === parts[1] ? session : undefined;
  };

  const end = (ids_: readonly string[]): void => {
    for (const [token, record] of accessTokens) {
      if (ids_.includes(record.sessionId)) accessTokens.delete(token);
    }
    for (const id of ids_) sessions.delete(id);
  };

  const held = (userId: number): SessionRecord[] =>
    [...sessions.values()].filter((session) => session.userId === userId);

  const of = (userId: number): SessionRecord[] =>
    held(userId).filter((session) => session.status === "active");

  /**
   * Keeps an account to `SESSIONS_PER_ACCOUNT` records: the replaced sessions go first, then the
   * oldest. The session `keep` names, the one just opened, is never one of them.
   */
  const prune = (userId: number, keep: string): void => {
    const records = held(userId).filter((session) => session.id !== keep);
    const surplus = held(userId).length - SESSIONS_PER_ACCOUNT;
    if (surplus <= 0) return;
    const rotatedFirst = [
      ...records.filter((session) => session.status === "rotated"),
      ...records.filter((session) => session.status === "active"),
    ];
    end(rotatedFirst.slice(0, surplus).map((session) => session.id));
  };

  const start = (
    userId: number,
    deviceName: string | null,
    loginAt: number | null,
  ): { session: SessionRecord; tokens: Tokens } => {
    const session: SessionRecord = {
      id: ids.next("session"),
      userId,
      secret: ids.next("refresh-secret"),
      status: "active",
      deviceName,
      loginAt,
      lastActiveAt: clock.now(),
    };
    sessions.set(session.id, session);
    return {
      session,
      tokens: { jwt: issueAccessToken(userId, session.id), refreshToken: refreshTokenOf(session) },
    };
  };

  return {
    open: (userId: number, metadata: SessionMetadata | null): Tokens => {
      const { session, tokens } = start(
        userId,
        metadata?.deviceName ?? null,
        metadata?.loginAt ?? null,
      );
      prune(userId, session.id);
      return tokens;
    },
    /** How many records the account holds, the replaced ones included: what the limit bounds. */
    recordsHeld: (userId: number): number => held(userId).length,
    /** Whether the account can hold another session without one being dropped. */
    hasRoom: (userId: number): boolean => of(userId).length < SESSIONS_PER_ACCOUNT,
    /**
     * As camis' StrapiSessions::rotate: the session is marked replaced and a successor opens with a
     * new id, a new secret and the device and sign-in time of the first; the access tokens issued
     * for the first act for the successor. The old secret never works again.
     */
    rotate: (refreshToken: string): Tokens | undefined => {
      const current = sessionOf(refreshToken);
      if (current === undefined) return undefined;
      current.status = "rotated";
      const { session, tokens } = start(current.userId, current.deviceName, current.loginAt);
      for (const record of accessTokens.values()) {
        if (record.sessionId === current.id) record.sessionId = session.id;
      }
      // Only now: the replaced session is among those dropped first, and its tokens have moved.
      prune(current.userId, session.id);
      return tokens;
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
      end(held(userId).map((session) => session.id));
    },
    /** How many access tokens are held, which those that ran out no longer are at the next issue. */
    heldAccessTokens: (): number => accessTokens.size,
    dropAccessToken: (token: string): void => {
      accessTokens.delete(token);
    },
  };
};

export type Sessions = ReturnType<typeof createSessions>;
