/** The rules the mock enforces, in one place, so a test and the page's text name the same numbers. */

/** camis' `CAMIS_ACCESS_TOKEN_LIFESPAN` default. */
export const ACCESS_TOKEN_SECONDS = 600;

/** How long a mailed reset code is good for. users-permissions' own never run out; the demo's do, to show it. */
export const RESET_CODE_MINUTES = 10;

/** The longest request body read, counted in characters. A larger one is refused unread. */
export const MAX_BODY_CHARACTERS = 65_536;

/** camis' `AuthController::MAX_IDENTIFIER_LENGTH`: longer than any account's name. */
export const MAX_IDENTIFIER_CHARACTERS = 255;

/** The requests and mails the page can show: the oldest are dropped, so a long visit stays small. */
export const LOG_LIMIT = 100;
export const MAIL_LIMIT = 10;

/** Throttle turns are counted in fixed windows of a minute, from the window's first turn. */
export const THROTTLE_WINDOW_MS = 60_000;

/**
 * The groups of routes that count turns, and how many a minute each takes (per account named where
 * it names one): camis' `CAMIS_AUTH_THROTTLE_PER_MINUTE` default for the credential routes and the
 * identity package's fake's for refreshes.
 */
export const THROTTLE_PER_MINUTE = {
  "sign-in": 10,
  register: 10,
  recovery: 10,
  "password-reset": 10,
  "password-change": 10,
  refresh: 60,
} as const;

export type ThrottleGroup = keyof typeof THROTTLE_PER_MINUTE;

/** The ceiling for one client address across every account a sign-in or recovery names. */
export const ADDRESS_THROTTLE_PER_MINUTE = 50;

/** The sessions an account holds, those a refresh replaced included: the replaced go first, then the oldest. */
export const SESSIONS_PER_ACCOUNT = 20;

/** The accounts the page holds, the demo's own included. A register past it is refused. */
export const ACCOUNTS_PER_PAGE = 20;
