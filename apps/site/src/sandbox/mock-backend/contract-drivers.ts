import { createFakeIdentityApi, createManualClock } from "@identgineer/identity/testing";
import { sequentialIds } from "./ids.ts";
import { createMockBackend, DEMO_ACCOUNT, MOCK_BACKEND_URL } from "./mock-backend.ts";
import { START, sendThrough, type Call } from "./test-support.ts";

/** The same calls through the mock and through the identity package's fake, on one manual clock each. */
export interface Driver {
  readonly send: (
    method: string,
    path: string,
    call?: Call,
  ) => ReturnType<ReturnType<typeof sendThrough>>;
  readonly advance: (ms: number) => void;
  readonly codeFor: (email: string) => string;
}

export const mockDriver = (): Driver => {
  const clock = createManualClock(START);
  const backend = createMockBackend({ clock, ids: sequentialIds() });
  let handed = 0;
  return {
    send: sendThrough(backend.fetch),
    advance: clock.advance,
    codeFor: () => {
      const mails = backend.outbox();
      const mail = mails[handed];
      handed += 1;
      return mail?.code ?? "";
    },
  };
};

export const fakeDriver = (): Driver => {
  const clock = createManualClock(START);
  const api = createFakeIdentityApi({
    clock,
    baseUrl: MOCK_BACKEND_URL,
    emailConfirmation: false,
    providers: [],
  });
  api.addUser({
    username: DEMO_ACCOUNT.username,
    email: DEMO_ACCOUNT.email,
    password: DEMO_ACCOUNT.password,
  });
  return {
    send: sendThrough(api.fetch),
    advance: clock.advance,
    codeFor: (email) => api.findUser(email)?.resetCode ?? "",
  };
};
