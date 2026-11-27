# Merchant payment evidence comparison — pre-integration development

**Status: NOT a connected payment gateway and NOT merchant verification.**

Lightworld Connect now defines a reusable read-only comparison policy and
provider integration contracts. Neither component initiates checkout,
accepts a live webhook, queries a real provider, touches PostgreSQL, modifies
an order, marks a receipt settled, refunds money or authorizes eSIM/Wi-Fi.
All live provider statuses in `provider-adapters.ts` remain disconnected.

## What is implemented

`src/lib/merchant-evidence-review.ts` accepts an immutable order snapshot
(merchant order UUID, bound merchant provider, merchant reference, total amount
in integer pesewas and `GHS`), a provider-callback observation, an independent
merchant-transaction lookup observation and an independently sourced settlement
statement observation. The three observations are **input records, NOT
authenticated or independently attested evidence**. The evaluator compares
them strictly without modifying any input or saving secrets.

It fails closed on missing evidence, different provider/order/transaction/
merchant references, wrong currency, mismatched exact minor units, non-final
statuses, refunds, chargebacks and reversals. Statement reconciliation requires
`gross = net + fee`, with nonnegative, bounded integer values; fees can
legitimately reduce net. Record timestamps must use strict UTC ISO8601,
represent real calendar dates, not be older than 48 hours and not be more than
five minutes in the future. These are **review freshness gates**, not an
assurance that a settlement has actually occurred within 48 hours. Stale
statements may require a separately approved historical reconciliation flow.

The strongest result is **`candidate_match / REVIEW_ONLY`**. All results,
even a candidate match, explicitly return:

- `independentlyVerified: false`
- `authorizedToMarkPaid: false`
- `authorizedToProvision: false`
- `authorizedToRefund: false`

There is no route or worker that can turn this result into paid status or
connectivity. A forged set of three matching values could yield a candidate
result, precisely why this module MUST NOT grant authority.

## Provider adapter contract

`src/lib/merchant-provider-contract.ts` specifies the three integration
functions, to be separately implemented for the chosen contracted merchant:

1. **Signed callback**: validate the provider's actual signature from raw bytes,
   timestamp, merchant identity, event ID and replay protection, then persist
   an immutable inbox event as permitted by a restricted role.
2. **Independent transaction lookup**: use vetted server-to-server
   authenticated TLS credentials to fetch provider state, not callback claims.
3. **Settlement statement source**: import an authenticated merchant statement
   with settlement IDs, fees, actual amounts, chargebacks and refund context.

At the moment, **none** of these interfaces has a live implementation and no
user-provided credentials are needed or consumed by this development increment.

Before enabling commercial payments: use the chosen provider's current
official API/webhook specification (do not assume Hubtel/Paystack/Flutterwave
have interchangeable signature schemes); certify endpoints with provider
fixtures, isolate merchant credentials, implement replay-resistant signed
inbox, authorization and refunds, reconcile independently with settlement
and an immutable balanced accounting ledger, test competing callbacks and
partial payments, and complete compliance and security sign-off.

## CI proof

`tests/merchant-evidence-review.test.mjs` verifies mathematical candidates
never authorize anything, incomplete/mismatched evidence, cross-merchant
collisions, spoofed transaction references, one-pesewa differences, wrong
currencies, invalid settlement fees, pending/failed/reversed/chargeback records,
stale/future/impossible timestamps, malformed IDs and integer overflow.
These are controlled in-memory tests only; they are **not** provider sandbox
certification or production merchant validation.
