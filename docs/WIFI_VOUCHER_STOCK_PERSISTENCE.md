# Development voucher stock persistence

Migration 0039 is stacked on PR #21 and requires the agent registry, immutable draft reviews and private authorization helper. Reconcile sequential migrations and the pure policy in PR #23 before integration. No production migrations or grants.

The organization lock serializes stock actions against agent lifecycle and approval changes. Only an authorized recent MFA administrator can record an event against an approved rehearsal batch. The batch-wide optimistic version and unique request ID prevent stale writes and duplicate reservations. Allocation records and event history are immutable. Quantities are bounded to the approved batch, 1000 allocation records and up to 4000 events. Release is only possible before possible exposure; uncertain or retired allocations continue consuming stock. The summary exposes aggregate counts to authorized organization members, not secrets or credentials. All stock flags explicitly deny real issuance, delivery, payment and network activation.

The gated same-origin POST and GET use restricted procedure execution; isolated CI grants no table access. Direct SQL and HTTP regression tests cover restricted roles, concurrent competing reservations, exact replay, capacity, tenant isolation, immutable records and quarantine. Tests have been authored, not executed in CI. The API is not an actual delivery authorization; confirm_delivery records a rehearsal only. No external dispatch or credential storage is included.

Remaining: bounded allocation listing and management UI, direct authenticated browser acceptance, rate limits, production key custody, secure delivery and evidence, atomic redemption and network/payment gates. No deployment before stacked PRs are verified and integration CI is green.
