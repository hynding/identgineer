import { MAIL_LIMIT } from "./limits.ts";

/** An account. It holds a salt and a digest of the password, never the password. */
export interface UserRecord {
  readonly id: number;
  readonly documentId: string;
  readonly username: string;
  readonly email: string;
  salt: string;
  digest: string;
  readonly createdAt: number;
}

export interface UserInput {
  readonly username: string;
  /** Already in lower case. */
  readonly email: string;
  readonly salt: string;
  readonly digest: string;
  readonly createdAt: number;
}

/** The fields of the CMS's `Profile` content type, as the content API names them. */
export interface ProfileValues {
  readonly displayName: string;
  readonly bio: string | null;
  readonly language: string;
  readonly timezone: string;
  readonly marketingOptIn: boolean;
}

export interface ProfileRecord {
  readonly id: number;
  readonly documentId: string;
  readonly ownerId: number;
  values: ProfileValues;
  readonly createdAt: number;
  updatedAt: number;
}

/** A mail the backend would have sent. The demo shows it, since it has no mail server. */
export interface MockMail {
  readonly id: number;
  readonly to: string;
  readonly kind: "password-reset";
  readonly code: string;
  readonly sentAt: number;
  readonly expiresAt: number;
  /** Whether a password was set with the code, which a code can be only once. */
  readonly used: boolean;
}

interface ResetRecord {
  readonly userId: number;
  readonly expiresAt: number;
  readonly mailId: number;
}

/**
 * The accounts, profiles, reset codes and mail outbox. Everything a visitor names is a key of a
 * `Map`, never of an object, so a name such as `__proto__` is a name and nothing else.
 */
export const createStore = () => {
  let userSerial = 0;
  let profileSerial = 0;
  let mailSerial = 0;
  const users = new Map<number, UserRecord>();
  const byEmail = new Map<string, UserRecord>();
  const byUsername = new Map<string, UserRecord>();
  const profiles = new Map<number, ProfileRecord>();
  const resetCodes = new Map<string, ResetRecord>();
  let outbox: readonly MockMail[] = [];

  return {
    users,
    addUser: (input: UserInput): UserRecord => {
      userSerial += 1;
      const user: UserRecord = {
        ...input,
        id: userSerial,
        documentId: `user${String(userSerial)}`,
      };
      users.set(user.id, user);
      byEmail.set(user.email, user);
      byUsername.set(user.username, user);
      return user;
    },
    /** The account a sign-in names: by address in any case, or by the username as written. */
    findAccount: (identifier: string): UserRecord | undefined =>
      byEmail.get(identifier.toLowerCase()) ?? byUsername.get(identifier),
    findByEmail: (email: string): UserRecord | undefined => byEmail.get(email.toLowerCase()),
    /** Whether a name is an address or a username already, as users-permissions checks both for each. */
    nameTaken: (name: string): boolean => byEmail.has(name) || byUsername.has(name),
    profilesOf: (ownerId: number): ProfileRecord[] =>
      [...profiles.values()].filter((profile) => profile.ownerId === ownerId),
    addProfile: (ownerId: number, values: ProfileValues, at: number): ProfileRecord => {
      profileSerial += 1;
      const profile: ProfileRecord = {
        id: profileSerial,
        documentId: `profile${String(profileSerial)}`,
        ownerId,
        values,
        createdAt: at,
        updatedAt: at,
      };
      profiles.set(profile.id, profile);
      return profile;
    },
    /** A code replaces the account's earlier one: only the last mailed works. */
    issueResetCode: (
      user: UserRecord,
      code: string,
      sentAt: number,
      expiresAt: number,
    ): MockMail => {
      for (const [held, record] of resetCodes) {
        if (record.userId === user.id) resetCodes.delete(held);
      }
      mailSerial += 1;
      resetCodes.set(code, { userId: user.id, expiresAt, mailId: mailSerial });
      const mail: MockMail = {
        id: mailSerial,
        to: user.email,
        kind: "password-reset",
        code,
        sentAt,
        expiresAt,
        used: false,
      };
      outbox = Object.freeze([...outbox, mail].slice(-MAIL_LIMIT));
      return mail;
    },
    /** The account a code is good for at `now`, which the code then no longer is. */
    takeResetCode: (code: string, now: number): UserRecord | undefined => {
      const record = resetCodes.get(code);
      if (record === undefined) return undefined;
      resetCodes.delete(code);
      if (record.expiresAt <= now) return undefined;
      outbox = Object.freeze(
        outbox.map((mail) => (mail.id === record.mailId ? { ...mail, used: true } : mail)),
      );
      return users.get(record.userId);
    },
    mails: (): readonly MockMail[] => outbox,
  };
};

export type Store = ReturnType<typeof createStore>;
