// The mails of a change of address: plain text alone, so nothing a request gave (an address) is
// ever read as markup. strapi-php's App\Accounts\EmailChangeMail sends the same words.

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/** To the new address, which no account holds. */
export const linkMail = (to: string, link: string, minutes: number): Mail => ({
  to,
  subject: "Confirm your new address",
  text:
    "Someone, most likely you, asked to make this the address of an Identgineer account.\n\n" +
    `To make the change, open this link within ${String(minutes)} minutes:\n\n${link}\n\n` +
    "The link works once. If you did not ask for this, ignore this mail: nothing changes.\n",
});

/** To the new address, which another account holds. */
export const takenMail = (to: string): Mail => ({
  to,
  subject: "Your address was given for an account change",
  text:
    "Someone asked to make this the address of an Identgineer account, but an account already uses this address, so nothing has changed.\n\n" +
    "If it was you, sign in with this address instead. If not, ignore this mail.\n",
});

/** To the old address, when a change is asked for. */
export const askedMail = (to: string, newAddress: string, minutes: number): Mail => ({
  to,
  subject: "A change of your account's address was asked for",
  text:
    `Someone signed in to your Identgineer account asked to change its address to ${newAddress}.\n\n` +
    `The change happens only if the link sent to that address is opened within ${String(minutes)} minutes. ` +
    "If this was not you, change your password now: that cancels the change and signs out every other session.\n",
});

/** To the old address, once the change is made. */
export const changedMail = (to: string, newAddress: string): Mail => ({
  to,
  subject: "Your account's address has changed",
  text:
    `The address of your Identgineer account is now ${newAddress}, and every session was signed out. ` +
    "Mail about the account goes to that address from now on.\n\n" +
    "If you did not make this change, someone else may hold your account: contact the site's operator.\n",
});
