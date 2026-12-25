---
"@identgineer/identity": minor
"@identgineer/components": minor
---

`pendingEmailChange({ onChange, signal })` on the identity client calls `onChange` when another tab asked for a change of address, sent its link again, cancelled or confirmed it, until `signal` aborts.

idg-profile looks up the change of address waiting for its link again when its tab is seen again, at most once in five seconds, and when another tab says it changed. An answer that changes nothing leaves the page as it is.
