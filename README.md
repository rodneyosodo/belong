# Belong

A self-hosted family tree application. Build, visualize, and share your family tree with support for GEDCOM import/export, multiple relationship types, and collaboration.

## Features

- **Tree canvas** — add relatives from any card, drag between cards to connect people, search, focus on one branch, lossless undo and redo. Arrange down, across or by hand
- **Fan chart** — up to six generations of ancestors around one person
- **Relationships** — biological, adopted and step-parents, partners, marriages and divorces, pets, and a finder that names how any two people are related
- **Stories** — memories with dates, people, photos, audio, video and documents, on a timeline that also collects births, weddings, moves and deaths
- **Places** — family homes and who lived there when
- **Import** — GEDCOM 5.5.1 and 7.0, choosing who to bring in, matching people already on the tree, with undo
- **Duplicates** — finds people entered twice, compares them side by side and merges them without losing anything; every merge can be undone
- **Change history** — who changed what on each person, with earlier values one click away
- **Invitations** — send a link or an email that lets relatives contribute, or only look
- **Phones** — every screen works by touch, and Belong can be added to the home screen
- **Print and export** — PDF on A4 up to A0 or tiled over many sheets, PNG, SVG, GEDCOM, and a full backup with photos that can be restored on any server
- **Collaboration** — owner, editor and viewer roles enforced by the server, invite links or email, family chat with mentions and reactions, and a feed of who added what
- **Sharing** — view-only public links and embeds
- **No account needed to start** — try it as a guest and keep the tree when you sign up
- **Auth** — email/password, Google OAuth, GitHub OAuth

## Quick Start (Docker)

### 1. Clone the repository

```bash
git clone https://github.com/rodneyosodo/belong.git
cd belong
```

### 2. Create environment file

```bash
cp example.env .env
```

Edit `.env` with your configuration. See [Configuration](#configuration) for details.

At minimum, generate a new `BETTER_AUTH_SECRET`:

```bash
openssl rand -base64 32
```

### 3. Start the services

```bash
bun run docker:up
```

Or with docker compose directly:

```bash
docker compose -f docker-compose.yml --env-file .env up -d
```

### 4. Access the application

| Service     | URL                   |
| ----------- | --------------------- |
| Web UI      | http://localhost:5091 |
| Backend API | http://localhost:5090 |

## Hosting

Invitations and phones need an address others can open. Put the web app and the API behind an HTTPS proxy or tunnel on two subdomains of the same domain:

| Address                         | Forwards to             |
| ------------------------------- | ----------------------- |
| `https://belong.example.com`     | `http://localhost:5091` |
| `https://belong-api.example.com` | `http://localhost:5090` |

Set these in `.env`:

```
BELONG_FRONTEND_URL=https://belong.example.com
BELONG_BACKEND_URL=https://belong-api.example.com
BETTER_AUTH_URL=https://belong-api.example.com
```

Then start it with the production settings, which keep the database private and the app reachable only by the proxy:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env up -d
```

If the proxy runs on another machine, set `BELONG_BIND` to the address it should connect to.

## Development

### Prerequisites

- [Bun](https://bun.sh/) >= 1.3
- [Docker](https://www.docker.com/) (for PostgreSQL)

### 1. Start the database

```bash
cd apps/backend
docker compose -f compose-dev.yaml up -d
```

### 2. Install dependencies

```bash
bun install
```

### 3. Set up environment variables

Create `apps/web/.env`:

```
BELONG_BACKEND_URL=http://localhost:5090
```

Create `apps/backend/.env` (use `example.env` as reference):

```
BETTER_AUTH_SECRET=<your-secret>
BETTER_AUTH_URL=http://localhost:5090
BELONG_DB_USER=belong
BELONG_DB_PASS=belong
BELONG_DB_NAME=belong
BELONG_DB_URI=postgresql://belong:belong@localhost:5432/belong
BELONG_FRONTEND_URL=http://localhost:5091
BELONG_BACKEND_URL=http://localhost:5090
```

### 4. Run migrations

```bash
cd apps/backend
bun run src/bin/migrate.ts
```

### 5. Start dev servers

```bash
bun run dev
```

This starts both the frontend (port 5091) and backend (port 5090) with hot reload.

### Tests

The API tests need a PostgreSQL database that they may write to:

```bash
BELONG_TEST_DB_URI=postgresql://belong:belong@localhost:5432/belong_test bun run test
```

## Docker Deployment

### Building images

```bash
# Build latest
bun run docker:build

# Build versioned release
bun run docker:build:release
```

### Stopping services

```bash
bun run docker:down
```

### OAuth Setup

#### Google

1. Go to [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Create OAuth 2.0 credentials
3. Add redirect URI: `<BELONG_BACKEND_URL>/api/auth/callback/google`

#### GitHub

1. Go to [GitHub Developer Settings](https://github.com/settings/developers)
2. Create a new OAuth App
3. Set callback URL: `<BELONG_BACKEND_URL>/api/auth/callback/github`

## License

[Apache](LICENSE)
