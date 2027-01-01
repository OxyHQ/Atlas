# Review session and persistence limits

Atlas mounts its own `QueryClientProvider` around the Services 18
`OxyProvider`. Services owns the session. Atlas keeps catalogue queries and
review operations in memory and attaches no disk persistor to this client.

`observeReviewOwner` removes own-review queries and review writes and
withdrawals when the account or session changes, on logout and when the
provider unmounts. A token refresh for the same session keeps them. Public
catalogue queries survive those transitions. The query and mutation keys
live together in `packages/frontend/lib/reviewKeys.ts`.

Review writes and withdrawals make one attempt without retry or offline
queueing and keep their session owner in memory. A failed operation shows an
error and leaves the previous rating visible. Replacing the session invalidates
pending callbacks. The component allows only one action at a time. An
already-sent request cannot be unsent when the session changes.

The projected user must match `oxyServices.session.userId` from the current
bearer before an own-review read or mutation can run. Core 7.95.4 derives this
value from `userId` or `id`. Opaque or `sub`-only tokens leave reviews unavailable.
The SDK tests use synthetic claims for same-session rotation, a new account
and missing identifiers. A native sign-in and refresh still need device testing.

The Android 0.2.0 binary predates the SQLite module required by this client.
An OTA cannot add a native module. Keep this client off the 0.2.0 update
channel until a compatible runtime has its own reviewed build.

Earlier Atlas versions appended an app slug and account ID to mutation
keys. The current client recognizes both forms by their first element. Tests
use TanStack Query's dehydration and hydration helpers to check that a
shared snapshot excludes private reviews and paused operations, including
legacy keys. No replay function is registered for a restored review.
These tests use synthetic data. The client does not inspect, migrate or
delete historical disk snapshots.

No reliable offline review replay is promised. Restoring an old pending
mutation does not reconstruct its function, and adding a generic default can
match extended legacy keys too. Safe replay would require an account-scoped
queue, validated ownership, a readiness barrier and a strategy for requests
already in flight.
