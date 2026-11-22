# Provisioning outbox — development-only sandbox foundations

**Release status:** Not a production dispatcher. This project does not have authenticated real eSIM supplier agreements, merchant statement reconciliation or configured router access. Never start a generic worker against these tables or interpret a database `paid` status as independent proof of payment.

## Durable queue guardrails (migrations 0025–0026)

- One initial `provider_operations.operation_kind='provision'` per order, and one `esim.provision.requested` outbox event per provider operation, via partial unique indexes.
- Each eSIM provisioning event uses `aggregate_type='provider_operation'` and **empty JSON payload**. There must be no activation code, EID, ICCID, session secret, customer PII, supplier reference or credential in queued messages. A worker must obtain contextual information from an independently authorized, narrow database identity.
- A trigger rejects enqueueing unless the related operation is queued, its order is marked paid, its plan is eSIM, and its matching supplier has `supplier_kind='esim'` and **status 'sandbox'**. This prevents accidental production dispatch through the current schema but does not validate external payment receipt. Any future production change needs a separate security review/migration.
- Migration 0026 rejects multi-unit eSIM queue requests and malformed single-unit amount snapshots at the SQL trigger, application enqueue and claim layers. Once an outbox request exists, order quantity and amount snapshots cannot be changed; refunds and cancellations remain allowed and suppress dispatch. This prevents the initial one-operation-per-order model from silently dropping additional eSIM units. It does **not** prove payment or produce an entitlement.
- Lease metadata requires a token, expiry and a bounded attempt counter; malformed in-between states are rejected. Expired `leased` messages **must not be automatically requeued**: an unacknowledged external request could have succeeded. Reconciliation with provider idempotency keys and real provider query APIs must occur first.
- `src/lib/sandbox-esim-outbox.ts` can only enqueue or lease with explicit CI opt-in, connected to the disposable loopback `lightworld_connect_ci` database inside a caller-managed active SQL transaction. It **never contacts a provider, marks an order fulfilled, persists activation data, captures payment or authorizes Wi-Fi**. The isolated CI integration test rolls back all rows.

## Future commercial design gate

Before introducing any real eSIM or Wi-Fi dispatcher:

1. Verify provider-specific webhook signatures against raw payloads, replay windows, idempotency, merchant transaction lookup and reconciled settlement ledger. A bare `orders.status='paid'` field is not enough.
2. Split runtime database ownership from the writer, queue-claimer, provider callback verifier and customer reader using least-privilege identities, with audited grants and complete RLS protection.
3. Bind each source order to exactly one independent entitlement item, supplier and product, with explicit quantity handling and secure supplier reference/activation encryption. Current schema supports **only one initial provision operation per order**, not a multi-eSIM quantity order; quantity > 1 must remain blocked pending itemization.
4. Use durable external idempotency keys; classify responses into confirmed/rejected/ambiguous, never infer activation from an HTTP 200 alone. Reconcile ambiguous outcomes with supplier query endpoints before retry. Record immutable attempts, provider acknowledgements and reversal evidence.
5. Introduce authorized dispatch only after provider sandbox certification, KMS-managed secrets, rate limits, dead-letter operations dashboard, security review and verified regulatory/wholesale contracts.
6. For Wi-Fi, validate physical MikroTik/FreeRADIUS pilots, independently authenticated NAS sessions, accounting and quota enforcement before any entitlement activation.

**Not implemented here:** production jobs, supplier calls, full payment and entitlement flows, generic worker startup, live provisioning, or scheduled retries.

## Increment 0027 — resolve a claimed CI lease without contacting a supplier

`resolveOfflineEsimProvisioning(db,outboxId,operationId,leaseToken,simulationResult)` is a **CI-only** transaction helper with no network or provider adapter. It only works with the same explicit CI opt-in, disposable loopback `lightworld_connect_ci` login and open, caller-owned transaction as the queue and lease functions. The caller must roll back the transaction after its fixtures. Nothing in a production API, worker or scheduler invokes it.

The only accepted result labels are `not_sent`, `mock_ack`, `mock_nak` and `unknown`. **There is deliberately no `succeeded` option.** `mock_ack` and `unknown` set the provider-operation state to `ambiguous`, never `succeeded`; `not_sent` and `mock_nak` set it to `failed`. Every outcome moves the outbox message to terminal `dead_letter` with a bounded `CI_...` code, clears the lease token and expiry and does **not** enqueue a retry. These names describe fabricated test scenarios, never real supplier replies.

Migration 0027 introduces immutable, one-event-per-outbox/operation `sandbox_esim_resolution_events`. The insert guard separately verifies the active, unexpired matching lease token, queued operation, structurally single-unit paid eSIM order, matching plan and **sandbox** supplier under database locks. The transactional helper also enforces lease expiry, optimistic token matching, and exactly-once closure. Repeating an identical resolution is idempotent; different outcomes or tokens are refused. An expired lease cannot be resolved or reclaimed automatically, because the real-world analogue might have reached a supplier before the caller lost the response. Previous audit evidence is append-only. No tenant readers or application runtime identities are granted SELECT or DML on the internal resolution table.

The integration test proves the DB guard rejects direct inserts using a forged token and a now-expired lease; an eligible synthetic resolution is terminal and retry-free; identical replay is harmless; altered replay is rejected; and UPDATE/DELETE of evidence fail. The transaction is rolled back, and no entitlements, activation records, supplier calls, accounting entries, or billable events are created.

**Real fulfilment remains blocked** until authenticated supplier contracts/sandboxes, externally reconciled payment receipts and settlements, per-order-item provisioning, proper delayed-response reconciliation with supplier lookup APIs, robust key management, separate restricted dispatcher identity, operator dead-letter review, and independent regulatory and security sign-off.

## Platform administrator queue diagnostics (development only)

A read-only status view is available at `GET /api/console/provisioning-diagnostics` **only when** `NEXT_PUBLIC_DEMO_MODE=true`, the account is email-verified and MFA-verified, and the caller holds an active platform-admin grant. The database grant is independently rechecked within a consistent `REPEATABLE READ READ ONLY` transaction. Partner admins/viewers and ordinary customers receive 403/401, never a shared view. The console shows totals (pending, leased, expired lease, dead letter, ambiguous, processed) and at most 40 recent events. Its SQL explicitly selects no supplier reference, customer identity, financial data, activation ciphertext, idempotency key, payload or lease token; no POST/dispatch/retry is implemented. Expired leases and unknown simulated ACKs require manual reconciliation, not automatic reissue. This provides operational visibility **only**, not real supplier status verification.
