# Case study: ESP32 Sensor Hub

## Scope

A complete learning and portfolio project connecting physical sensor acquisition, a validated API, SQL persistence, a responsive dashboard and a Kubernetes deployment. Development used AI-assisted tooling. The repository documents technical behavior and verification limits rather than a development diary.

An ESP32 reads a DHT22-compatible sensor every five seconds. A separate network task sends the latest valid reading every 30 seconds. Fastify validates the payload and writes to PostgreSQL before returning 202. A React dashboard reads through a same-origin nginx proxy. A simulator provides a hardware-free local demo.

## Design decisions

| Decision | Reason and tradeoff |
| --- | --- |
| One-slot firmware mailbox | Sensor reads continue while networking blocks; no offline delivery guarantee |
| SQL migrations and node-postgres | Schema and queries stay visible without an ORM |
| 202 after persistence | A successful response means the write completed; a lost response still leaves the outcome ambiguous to the device |
| Reception-time history | Unsynchronized device clocks do not break ordering or freshness |
| Separate liveness/readiness | A database outage removes readiness without requiring an API restart |
| Same-origin proxy | Device keys and container addresses remain outside the frontend build |
| Separate local/public modes | Trusted-LAN demo stays simple; the cloud requires HTTPS and authenticated reads |

## Cloud architecture

Terraform defines an UpCloud Kubernetes environment and the application resources. The London deployment uses a Development Load Balancer, nginx, Fastify and PostgreSQL with a 20 GiB PVC. HTTPS firmware verifies the server name and certificate chain and requires a synchronized clock. Browser sessions are stored as token hashes in PostgreSQL.

The managed registry is provisioned through the control panel because the pinned provider has no native registry resource. A separate Terraform root verifies worker pulls. This limits end-to-end provisioning reproducibility and requires explicit registry lifecycle management.

## Verification

The checked version passed typechecking, lint, production builds, 38 API tests, three rendering tests, 69 tool tests, two real PostgreSQL integration tests and eight browser tests. A clean Compose demo ran from public files with new synthetic credentials. GitHub Actions passed both application checks and the three-profile firmware build.

Physical verification included recent ESP32 readings persisted in the cloud database and visible in the dashboard, increasing uptime, UTC timestamps, and recovery after network interruptions. A database interruption produced API readiness 503 while liveness remained 200; readiness returned to 200 after PostgreSQL recovered. An ID-bounded comparison confirmed unchanged existing rows and content after database pod recreation on the same PVC. A subsequent application plan showed all 19 resources as no-op.

These are scoped functional checks, not availability or performance measurements. A backup archive listing is not a restore test, and no completed restore drill is claimed.

## Limitations

One worker and one database replica provide no high availability. Firmware has no retry queue or idempotency key. There is no multi-user management, alerting, calibration, automated cloud deployment, tested restore procedure, or measured availability objective. Local HTTP exposes the device key in transit and must remain on a trusted network. Exact hardware identification retains the [hardware guide's limitations](HARDWARE.md).
