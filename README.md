# Local Sensor Hub

An AI-assisted learning project that turns ESP32 temperature and humidity readings into a local monitoring dashboard. It connects embedded firmware, a validated HTTP API, durable PostgreSQL storage, and a React interface—and distinguishes missing measurements from fresh data.

The system supports a hardware-free local demo and a verified HTTPS deployment on UpCloud Kubernetes. The cloud mode adds a single-user login and PostgreSQL-backed sessions. This learning and portfolio project is complete within its documented scope; it is not a production-ready service.

## What works

![Finnish dashboard showing synthetic simulator readings, temperature and humidity charts, a measurement table, and a stale-data indicator.](docs/images/screenshots/dashboard-demo.png)

*Local demo with synthetic data; the stale-data indicator shows that the simulator has stopped sending.*

- ESP32/DHT22-compatible sensor acquisition, bounded network operations, and reconnection.
- Validated device-key ingestion; **202 is returned only after PostgreSQL persistence completes**. Database failures return 503.
- Latest measurements per device, server-evaluated freshness, and bounded history ordered by reception time, with explicit truncation metadata.
- A Finnish, responsive dashboard with separate temperature/humidity charts, a data table, local-time formatting, and clear outage states.
- Versioned SQL migrations, connection pooling, independent liveness/readiness, and a persistent Docker Compose environment.
- A simulator that exercises the same ingestion contract without hardware.

## Local architecture

```mermaid
flowchart LR
    Sensor[DHT22-compatible sensor] --> ESP[ESP32 firmware]
    ESP -->|HTTP + device key| API[Fastify API]
    Simulator[TypeScript simulator] -->|Same payload| API
    API --> PG[(PostgreSQL)]
    Browser[React dashboard] -->|Relative /api requests| Web[nginx web proxy]
    Web --> API
    Migration[Versioned SQL migrations] --> PG
```

| Layer | Technology |
| --- | --- |
| Firmware | C++, Arduino-ESP32, PlatformIO |
| API / simulator | TypeScript, Node.js 24, Fastify |
| Persistence | PostgreSQL 17, node-postgres, SQL migrations; no ORM |
| Web | React, Vite, TypeScript; Finnish UI |
| Local runtime | Docker Compose, multi-stage images, nginx |
| Checks | Node test runner, Playwright, ESLint, TypeScript |

## Try it without an ESP32

Requirements: Docker with Compose v2, Node.js 24, and free ports **3000** (API) and **8080** (web). Download or clone this repository and run from its root in a **fresh checkout**:

```sh
node tools/setup-demo.mjs
docker compose up -d --build --wait
docker compose --profile simulator run --rm simulator
```

Open **http://localhost:8080**, select `simulator-01`, and watch five readings arrive at 30-second intervals. The setup script generates random local development credentials in an ignored `.env`, never prints them, and refuses to overwrite an existing file. It does not touch firmware settings. Alternatively, fill the blank fields in [.env.example](.env.example) locally. If an existing ESP32 setup is present, preserve its shared device key; see the [operations guide](docs/OPERATIONS.md).

Stop with `docker compose down`; the named database volume retains measurements. Restart with `docker compose up -d --wait`. **Destructive reset:** `docker compose down --volumes` permanently deletes this project's database data. Do not use it for ordinary shutdowns.

Port conflicts, isolated demos on alternative ports, manual setup, and simulator options: [development guide](docs/DEVELOPMENT.md). No cloud account is needed.

## Verification

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:browser -w @upcloud/web
npm run check:publication
```

Checks cover payload validation, authentication, database persistence and recovery, UI rendering, browser behavior, and synthetic firmware builds. The checked version passed 38 API tests, three rendering tests, 69 tool tests, two PostgreSQL integration tests and eight browser tests. GitHub Actions passed both application and firmware jobs. Physical checks verified the ESP32 HTTPS path, cloud database interruption/recovery, and unchanged existing data on the same PVC after database pod recreation.

- [Technical case study](docs/CASE_STUDY.md) · [Architecture](ARCHITECTURE.md)
- [API contract](docs/API.md) · [Hardware](docs/HARDWARE.md) · [Firmware](firmware/README.md)
- [Development / CI](docs/DEVELOPMENT.md) · [Operations](docs/OPERATIONS.md)
- [Cloud infrastructure](infra/terraform/README.md) · [Kubernetes application](infra/kubernetes/README.md)
- [Dependency licenses](docs/DEPENDENCIES.md)

## Limitations

This learning and portfolio project is complete within its documented scope. No further development is currently planned; the limitations below describe its current boundaries.

Local HTTP exposes the device key in transit. Local Compose read endpoints have no user authentication. Use a trusted local network; do not expose this Compose stack directly to the internet. Firmware has no offline queue or automatic HTTP retries. Missing samples cannot distinguish sensor failure from network failure. Dashboard data survives an API outage within the current page session, not a page reload.

One worker and one database replica provide no high availability. Backup restoration, worker failure recovery and application rollback have not been verified. There is no automatic cloud deployment pipeline. Hardware identification and electrical limits are documented separately. Original hardware photos and personal measurement exports are excluded from this repository.

The project uses the MIT license; see [LICENSE](LICENSE). Third-party dependencies retain their own licenses, including the firmware framework’s LGPL terms.
