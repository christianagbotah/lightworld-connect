# Isolated FreeRADIUS interoperability lab

GitHub Actions builds Ubuntu 24.04's FreeRADIUS server and radclient utilities
in a disposable container. The test runs with networking disabled except for
loopback. It creates a random test-only client secret and subscriber password,
checks real Access-Accept/Reject, session timeout and interim interval policy,
then sends Start/Interim/Stop packets and checks server-side accounting logs.

Run on an isolated development computer or CI, not the shared Lightworld VPS:

    docker build -t lwc-radius-ci ops/radius-lab
    docker run --rm --network none lwc-radius-ci

This is real server/client interoperability using a simulated NAS, not a
MikroTik field test. PAP and UDP are loopback-only here; production requires
approved private transport, registered NAS identities, authoritative entitlement
and quota enforcement, durable replay-safe accounting ingestion, disconnect
tests on hardware, and least-privilege service credentials. No commercial
accounting, network access or router provisioning is enabled.
