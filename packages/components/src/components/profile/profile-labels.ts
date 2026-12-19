import { FEEDBACK_LABELS, type FeedbackLabels } from "../../identity/feedback-labels";
import type { NewPasswordLabels } from "../../identity/new-password";

/** Every string `idg-profile` shows. Pass a partial object as `labels` to translate some. */
export interface ProfileLabels extends FeedbackLabels, NewPasswordLabels {
  readonly detailsHeading: string;
  readonly displayName: string;
  readonly bio: string;
  readonly locale: string;
  readonly localeHint: string;
  readonly timezone: string;
  /** The time zone option that sets none. */
  readonly timezoneNone: string;
  readonly marketingOptIn: string;
  readonly saveProfile: string;
  readonly profileSaved: string;
  readonly displayNameRequired: string;
  readonly displayNameInvalid: string;
  readonly bioInvalid: string;
  readonly localeInvalid: string;
  readonly timezoneInvalid: string;
  readonly passwordHeading: string;
  /**
   * Above the password fields, so everyone has the context the out-of-sight username field gives
   * a password manager. `{name}` is the username.
   */
  readonly passwordAccount: string;
  /** The name of the out-of-sight username field a password manager pairs the password with. */
  readonly username: string;
  readonly currentPassword: string;
  readonly newPassword: string;
  readonly confirmPassword: string;
  readonly showPassword: string;
  /** Under the new password. `{used}` and `{max}` are byte counts. */
  readonly passwordBytes: string;
  readonly currentPasswordRequired: string;
  readonly passwordUnchanged: string;
  readonly errorCurrentPassword: string;
  readonly changePassword: string;
  readonly passwordChanged: string;
  readonly sessionsHeading: string;
  readonly thisDevice: string;
  readonly unknownDevice: string;
  /** When a session was last used. `{time}` is the date and time. */
  readonly lastActive: string;
  readonly revokeSession: string;
  readonly sessionRevoked: string;
  readonly sessionsUnavailable: string;
  readonly signOutEverywhere: string;
  /** Shown after signing out everywhere could not reach the server. */
  readonly serverUnreachable: string;
  readonly signedOut: string;
  readonly emailHeading: string;
  /** `{email}` is the account's address. */
  readonly emailCurrent: string;
  /** What asking for a change does, under the form. */
  readonly emailNote: string;
  readonly newEmail: string;
  readonly newEmailRequired: string;
  readonly newEmailInvalid: string;
  readonly newEmailUnchanged: string;
  readonly requestEmailChange: string;
  /** `{email}` is the new address, `{current}` the account's, `{time}` when the link stops working. */
  readonly emailPending: string;
  readonly resendEmailChange: string;
  readonly cancelEmailChange: string;
  readonly emailResent: string;
  readonly emailChangeCancelled: string;
  readonly emailChangeEnded: string;
  /** The change waiting could not be read. */
  readonly emailUnavailable: string;
  readonly deleteHeading: string;
  /** Exactly what deleting the account removes, and what it leaves. */
  readonly deleteStatement: string;
  readonly deleteAccount: string;
  /** The CMS refused the deletion for another reason than the password. */
  readonly deleteRefused: string;
  readonly errorUnauthorized: string;
  readonly dismiss: string;
}

export const PROFILE_LABELS: ProfileLabels = {
  ...FEEDBACK_LABELS,
  detailsHeading: "Profile",
  displayName: "Display name",
  bio: "About you",
  locale: "Language",
  localeHint: "A language tag, such as en-GB.",
  timezone: "Time zone",
  timezoneNone: "Not set",
  marketingOptIn: "Send me news and offers by email",
  saveProfile: "Save profile",
  profileSaved: "Profile saved.",
  displayNameRequired: "Enter a display name.",
  displayNameInvalid: "Use at most 80 characters.",
  bioInvalid: "Use at most 500 characters.",
  localeInvalid: "Use a language tag such as en-GB.",
  timezoneInvalid: "Choose a time zone from the list.",
  passwordHeading: "Password",
  passwordAccount: "Changing the password for {name}",
  username: "Username",
  currentPassword: "Current password",
  newPassword: "New password",
  confirmPassword: "Confirm new password",
  showPassword: "Show password",
  passwordBytes: "{used} of {max} bytes used",
  currentPasswordRequired: "Enter your current password.",
  newPasswordRequired: "Choose a new password.",
  passwordTooLong:
    "This password is too long. Use at most 72 bytes: letters with accents and emoji count as more than one.",
  passwordMismatch: "The passwords do not match.",
  passwordUnchanged: "Choose a password different from the current one.",
  errorCurrentPassword: "The current password is not correct.",
  changePassword: "Change password",
  passwordChanged: "Password changed. Your other sessions were signed out.",
  emailHeading: "Email address",
  emailCurrent: "Your account's address is {email}.",
  emailNote:
    "A link goes to the new address, and your current address is told. Once the link is opened, the new address is the account's, every session signs out, and you sign in with the new address.",
  newEmail: "New email address",
  newEmailRequired: "Enter the new email address.",
  newEmailInvalid:
    "Enter an email address in ASCII, such as name@example.com, with an international domain in its xn-- form.",
  newEmailUnchanged: "This is already your address.",
  requestEmailChange: "Send a confirmation link",
  emailPending:
    "A link was sent to {email}. Open it before {time} to make that the account's address; until then it stays {current}.",
  resendEmailChange: "Send the link again",
  cancelEmailChange: "Cancel the change",
  emailResent: "A new link was sent. The earlier one no longer works.",
  emailChangeCancelled: "The change was cancelled.",
  emailChangeEnded:
    "That change had expired or was cancelled, so no link was sent. Ask for a new one below.",
  emailUnavailable: "The address change could not be read.",
  deleteHeading: "Delete the account",
  deleteStatement:
    "Deleting the account removes, at once and for good: your profile, your brand kits, your properties with their settings, ingest keys, events and the consent their visitors gave, a change of address still waiting, and every session and sign-in token. An avatar image you uploaded stays in the media library until an administrator removes it.",
  deleteAccount: "Delete the account for good",
  deleteRefused: "The account was not deleted: the CMS refused it. Try again in a moment.",
  sessionsHeading: "Where you are signed in",
  thisDevice: "This device",
  unknownDevice: "Unknown device",
  lastActive: "Last active {time}",
  revokeSession: "Sign out",
  sessionRevoked: "The session is signed out.",
  sessionsUnavailable: "The list of sessions is not available.",
  signOutEverywhere: "Sign out everywhere",
  serverUnreachable:
    "You are signed out on this device, but the server could not be reached. Your sessions may stay active there until they expire.",
  signedOut: "Sign in to see your profile.",
  errorUnauthorized: "You need to sign in again.",
  dismiss: "Dismiss",
};
