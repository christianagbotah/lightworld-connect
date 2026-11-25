# Restricted runtime deployment preflight

Run the reviewed operator script in audit mode on the VPS. It holds the shared
heavy-deploy lock during capacity, slot, tag, artifact metadata, exact GitHub
recovery run and offsite backup checks. It checks the current demo endpoints
only after prerequisites pass. It does not build, download, extract, restart,
delete or migrate anything. Even stage mode deliberately fails closed.

The reviewed candidate is rc.7 (exact SHA 479375941b1aadfee36e8ee44f255fc8be2d911c).
Changing the candidate requires a new review and successful recovery rehearsal.
The present live rc.5 remains untouched. The offsite gate must be satisfied by
actual independent encrypted repository credentials, separate recovery password
custody and a successful remote restore check, never a fabricated acknowledgement.

Before enabling staging or cutover, complete FreeRADIUS lab verification, review
database schema compatibility and pending sessions/transactions, implement safe
archive extraction and an atomic switch with rollback, and test that procedure
on isolated CI. Preserve the existing runtime and backup data. No live provider
activation is authorized by this development-only release.
