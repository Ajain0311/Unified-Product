# Zupify (Unified-Product)

Zupify is a multi-service marketplace and mobility platform. The canonical Android application ID is `com.zupify.app`. The repository contains an Expo/React Native client, ASP.NET Core 10 API and a Vite website.

## Modules

- Food ordering and restaurant management
- Ride requests and driver dispatch via SignalR
- Local marketplace, hotels, bars/beverages and water supply
- Shared accounts, administrative roles and push notifications

Online payments use **Razorpay**. Mock payment/SMS providers are for isolated development only and must never be enabled in production.

## Setup

Install Node.js 24, npm, .NET SDK 10, and a supported PostgreSQL instance for persistent environments. Copy `.env.example` to an ignored local `.env`, configure non-production credentials and a valid signing secret, and select the development providers. Never store real credentials in Git.

```sh
npm ci
npm run typecheck
npm run lint
dotnet build backend/SuperApp.sln
dotnet run --project backend/SuperApp.API
npx expo start
```

Native Mapbox requires a native Android build; use `npx expo run:android` locally. EAS development and preview URLs are deliberately invalid placeholders until a staging API is configured. Production release configuration belongs to this repository only.

### Initial admin

Provision the database schema and roles first. For a new database, provide `BOOTSTRAP_ADMIN_MOBILE`, `BOOTSTRAP_ADMIN_PASSWORD` (strong random password, at least 16 characters, maximum 72 UTF-8 bytes), and optionally `BOOTSTRAP_ADMIN_ROLE` (`ADMIN` or `MASTER_ADMIN`) securely as environment variables. With the backend's normal provider settings, run:

```sh
dotnet run --project backend/SuperApp.API -- --bootstrap-admin
```

The command refuses to overwrite existing users or create a second account with the target administrative role. It does not serve HTTP. Remove the bootstrap environment variables immediately afterwards. Existing accounts are not reset; rotate any previously seeded credentials using an approved operator workflow before deployment. Master administrators must complete authenticator enrollment.

### Deploy

CI checks the mobile client, API and website. Deployment is manual from the main branch through the GitHub Actions **Manual production deployment** workflow. See [production deployment](docs/PRODUCTION_DEPLOYMENT_GUIDE.md) and [security](SECURITY.md).

## Repository structure

| Path | Purpose |
| --- | --- |
| `src/` | Mobile screens, state, networking and components |
| `backend/` | ASP.NET Core API, EF Core persistence and tests |
| `website/` | Vite website |
| `database/` | Database SQL maintenance/migrations |
| `scripts/` | Operator scripts |
| `docs/` | Architecture and operational guidance |

See [ROADMAP.md](ROADMAP.md) for planned work and [PENDING_FIXES.md](PENDING_FIXES.md) for unresolved issues.
