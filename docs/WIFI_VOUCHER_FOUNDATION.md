# Ghana Wi-Fi voucher development foundation

The pure development-only policy models proposed batches using integer pesewas,
MiB allowances, validity in minutes and commission basis points. A batch estimate
is not an invoice, financial journal, purchase or approved commission agreement.
The GHS currency code is for internal storage; customer presentation uses ₵.
Commission is rounded down once at batch level for planning; final accounting
and tax treatment require commercial approval.

The rehearsal distinguishes an available, expired, already-used or revoked
synthetic voucher without mutating state or generating an actual access code.
The clock values are explicitly test inputs, not trusted time in a service.
An eligibility result does not mean redemption, payment or network access.

Next phases: partner-scoped plan and agent configuration, immutable batch
approval, cryptographically random single-use codes with digest-only storage,
transactional redemption with database locks and server time, rate limits,
trusted merchant settlement, audited commissions and refunds, expiry and quota
enforcement on certified Wi-Fi hardware. Support offline purchase through a
local agent but do not promise offline redemption without a reachable trusted
authorization path. No real voucher sale, code issuance or connectivity is
enabled by this change.
