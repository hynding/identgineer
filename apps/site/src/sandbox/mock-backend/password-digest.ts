/**
 * What the mock keeps of a password: SHA-256 over the account's salt and the password, so no clear
 * text is held after a sign-in or registration is answered. It is not a password hash for a real
 * service (no work factor): nothing here is worth stealing, and the page says so; it keeps the demo's
 * state from ever holding what a visitor typed.
 */
export const digestPassword = async (salt: string, password: string): Promise<string> => {
  const bytes = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
