import * as ProfileChanges from "./profile-changes";

export function loadProfileChanges(): Promise<typeof ProfileChanges> {
  return Promise.resolve(ProfileChanges);
}
