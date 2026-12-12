import type { UserRecord } from "./store.ts";

/** An account as `/api/users/me` and the sign-in answers describe it. */
export const wireUser = (user: UserRecord) => {
  const stamp = new Date(user.createdAt).toISOString();
  return {
    id: user.id,
    documentId: user.documentId,
    username: user.username,
    email: user.email,
    provider: "local",
    confirmed: true,
    blocked: false,
    createdAt: stamp,
    updatedAt: stamp,
    publishedAt: stamp,
  };
};
