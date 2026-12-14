# Changesets

A changeset is a note that says which packages a change releases, and how (`major`, `minor` or
`patch`). Write one with `pnpm changeset` in the pull request that makes the change; the release
turns the notes into versions and changelogs (`pnpm changeset version`). How a release works, and the
rule that versions the components and their wrappers together, is in
[`docs/PUBLISHING.md`](../docs/PUBLISHING.md).
