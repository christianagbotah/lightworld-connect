# Physical Wi-Fi pilot acceptance protocol

Status: laboratory authentication/accounting verified; physical pilot NOT approved.
Evidence baseline: GitHub Actions run 45722019231, integration merge 24781a46eb5caf9d8ff07d8018b131966635038b.

## Scope
Use an authorized isolated MikroTik router, one test phone, a segregated upstream,
and a dedicated FreeRADIUS lab. Never use a public guest SSID or paying customers
during acceptance. No shared production database or production credentials.

## Required evidence
| Check | Pass criteria |
|---|---|
| Hardware and installation | Independent reviewer confirms model, serial claim, approved firmware, power and physical inventory. |
| Guest segregation | Test phone cannot reach router management, operator devices, private LAN or another guest; only approved guest services are reachable. |
| Network identity | NAS identity is independently registered and bound to an approved private authenticated transport; unknown NAS credentials are rejected. |
| Authentication | Valid test identity receives access; incorrect/expired identity is rejected; reconnect and expiry are observed on the physical device. |
| Session accounting | Start, Interim and Stop correlate to the same registered NAS and session; counters are monotonic with correct high-word conversion. |
| Quota boundary | Synthetic test allowance is crossed deliberately; authoritative quota decision is recorded once; actual disconnect and post-disconnect accounting are confirmed. |
| Failure recovery | Loss of upstream, RADIUS reachability and power are tested; unauthorized access is not granted; reconnect and accounting reconciliation are demonstrated. |
| Review | Independent reviewer records each outcome with redacted evidence, timestamp, equipment inventory and version. Failed or missing checks block activation. |

Use the partner console's versioned field evidence and independent review workflow.
Do not mark a site approved merely because GitHub CI is green. No raw secrets,
SIM activation strings, customer identities or private packet captures in GitHub.
Pilot-specific artifacts remain in controlled evidence storage. Retain a redacted
summary and evidence identifier in the application.

## Existing verified baseline
The disposable, loopback-only FreeRADIUS 3.2.5 lab passed configuration, valid and
invalid subscriber authentication, policy attributes, Start/Interim/Stop, gigaword
counter recording and bounded cleanup. It does not establish genuine MikroTik
interoperability, real entitlement authority, network access, billing, or Ghanaian
regulatory approval. Commercial activation remains disabled.
