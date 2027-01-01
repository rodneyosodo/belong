# Belong

A self-hosted family tree application. Build, visualize, and share your family tree with support for GEDCOM import/export, multiple relationship types, and collaboration.

## Features

- **Tree canvas** — add relatives from any card, drag between cards to connect people, search, focus on one branch, lossless undo and redo. Arrange down, across or by hand
- **Combined trees** — link two or more separate trees into a live, read-only view that matches shared people and updates as the source trees change
- **Fan chart** — up to six generations of ancestors around one person
- **Relationships** — biological, adopted and step-parents, partners, marriages and divorces, pets, and a finder that names how any two people are related
- **Stories** — memories with dates, people, photos, audio, video and documents, on a timeline that also collects births, weddings, moves and deaths
- **Places** — family homes and who lived there when
- **Custom fields** — add the details your family cares about (a house, a title, a community) and have them travel with GEDCOM
- **Sources** — attach books, records, interviews and links to the facts in a person’s profile
- **Names** — nicknames and alternate names with search, duplicate matching and GEDCOM support
- **Family book** — turn people, stories, sources and places into a printable A4 family history PDF
- **Import** — GEDCOM 5.5.1 and 7.0, choosing who to bring in, matching people already on the tree, with undo
- **Duplicates** — finds people entered twice, compares them side by side and merges them without losing anything; every merge can be undone
- **Change history** — who changed what on each person, with earlier values one click away
- **Version history and audit** — every change to a tree saves a restorable version and an audit entry showing who did it, the client (web, MCP or API) and the API key used; restore any earlier version without losing newer versions, and open **Settings → History & activity** to browse or filter the trail
- **Invitations** — send a link or an email that lets relatives contribute, or only look
- **Phones** — every screen works by touch, and Belong can be added to the home screen
- **Print and export** — PDF on A4 up to A0 or tiled over many sheets, PNG, SVG, GEDCOM, and a full backup with photos that can be restored on any server
- **Collaboration** — owner, editor and viewer roles enforced by the server, invite links or email, family chat with mentions and reactions, and a feed of who added what
- **Sharing** — view-only public links and embeds
- **No account needed to start** — try it as a guest and keep the tree when you sign up
- **Auth** — email/password, Google OAuth, GitHub OAuth

## MCP server

Belong exposes a [Model Context Protocol](https://modelcontextprotocol.io) server so an agent can do everything the UI can do: create and manage trees, people, relationships, memories, places, media, custom fields, sources, family chat, members and invitations, plus GEDCOM import/export, full backups with photos, restorable tree versions and the audit log. Actions taken through MCP or an API key are annotated in history with the key name and tool used.

- **Endpoint:** `http://localhost:5091/mcp` (the web port proxies `/mcp` to the backend; POSTing JSON-RPC to the site root `http://localhost:5091/` works too). It is also reachable directly at `http://localhost:5090/mcp`.
- **Transport:** stateless Streamable HTTP (JSON-RPC 2.0 over `POST`). No session id is required.
- **Authentication:** use a Better Auth **API key** (`belong_…`). Sign in once with `auth_sign_in`, `auth_sign_up` or `auth_guest`, call `api_key_create` to get a long-lived, revocable key, then send it on later requests as `Authorization: Bearer belong_...` or `x-api-key: belong_...`. Keys are stored hashed, expire after 90 days by default and can be managed with `api_key_list`, `api_key_update` and `api_key_delete`, or from **Profile → API keys** in the web UI. Session bearer tokens are still accepted for short-lived use. Without a token you can still read public trees. Tools forward the same permissions as the UI.
- **Discovery:** send `initialize` followed by `tools/list` to see all 94 tools and their JSON schemas. Tool failures come back as `isError: true` results with a readable message.

In the app, open **Profile → API keys** to create a key and copy ready-made setup configs for OpenCode, Claude Code, Claude Desktop, Cursor and VS Code.

Quick example:

```bash
# Sign in once and create an API key for MCP
curl -s http://localhost:5091/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"auth_sign_in","arguments":{"email":"me@example.com","password":"secret"}}}'

curl -s http://localhost:5091/mcp \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $SESSION_TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"api_key_create","arguments":{"name":"Opencode MCP"}}}'

# Export a tree as GEDCOM 7.0 using the API key
curl -s http://localhost:5091/mcp \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $API_KEY" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"tree_export_gedcom","arguments":{"tree_id":"<tree-id>","version":"7.0"}}}'
```

To migrate a tree between servers, use `tree_export_backup` / `tree_restore_backup` (keeps photos and layout) or `tree_export_gedcom` / `tree_import_gedcom` (GEDCOM 5.5.1 or 7.0).

## Storage and images

Belong stores media files and processed avatar/cover images in S3-compatible object storage when it is configured. Docker Compose includes [HS5](https://github.com/uroni/hs5), a self-hosted S3-compatible store, for this purpose. Set these variables to point at HS5, MinIO, AWS S3 or any other S3-compatible service:

```bash
BELONG_S3_ENDPOINT=http://hs5:80
BELONG_S3_BUCKET=belong
BELONG_S3_ACCESS_KEY_ID=belong
BELONG_S3_SECRET_ACCESS_KEY=change-me
BELONG_S3_REGION=us-east-1
# Optional for AWS S3 virtual-hosted-style buckets:
# BELONG_S3_VIRTUAL_HOSTED_STYLE=true
```

Without those variables, media and images keep working in Postgres as before. Existing files in Postgres remain readable after enabling S3; new uploads go to the bucket.

Version history keeps the newest 200 snapshots per tree by default (set `BELONG_MAX_TREE_REVISIONS` to change it). Deleted media rows are kept as tombstones with their bytes so an older revision can bring them back; tombstones older than 30 days that no retained revision references are purged automatically to keep disk use down. The full audit log is kept independent of the current tree content.

Uploaded photos are resized and compressed to WebP on the server with Bun's built-in image pipeline: story/photo files are capped at 2048px, cover images at 1600px and avatars at 512px. Animated GIFs and formats the server cannot decode are left as uploaded. This keeps photos and thumbnails light for the web and applies to uploads from the UI, REST API and MCP tools alike.

## Low-resource and slow-network use

Belong is tuned to run on small servers and open comfortably on 3G:

- **Small payloads** — JSON and text API responses are gzip-compressed and get weak ETags. Browsers revalidate unchanged GET responses with an empty `304`, including chat polling.
- **One request per tree** — the tree view loads everything through `GET /api/trees/:id/bootstrap` instead of nine separate requests, and counts/indexes keep the queries fast.
- **Light frontend** — static assets are pre-compressed (`.gz`), hashed files are cached immutably, and heavy panels (book, print studio, inspector, stories, places, fan chart, chat, dialogs) are loaded only when opened.
- **Bounded memory and disk** — object uploads and image decoding are capped, image optimization runs on upload, the Postgres pool is configurable with `BELONG_DB_POOL_MAX` (default 10, idle connections close after 30s), and expired tombstones are purged on startup and every 6 hours.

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

## Development

### Prerequisites

- [Bun](https://bun.sh/) >= 1.4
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
