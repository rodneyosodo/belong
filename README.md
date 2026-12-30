# Belong

A self-hosted family tree application. Build, visualize, and share your family tree with support for GEDCOM import/export, multiple relationship types, and collaboration.

## Features

- **Tree canvas** — add relatives from any card, drag between cards to connect people, search, focus on one branch, lossless undo and redo. Arrange down, across or by hand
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
- **Invitations** — send a link or an email that lets relatives contribute, or only look
- **Phones** — every screen works by touch, and Belong can be added to the home screen
- **Print and export** — PDF on A4 up to A0 or tiled over many sheets, PNG, SVG, GEDCOM, and a full backup with photos that can be restored on any server
- **Collaboration** — owner, editor and viewer roles enforced by the server, invite links or email, family chat with mentions and reactions, and a feed of who added what
- **Sharing** — view-only public links and embeds
- **No account needed to start** — try it as a guest and keep the tree when you sign up
- **Auth** — email/password, Google OAuth, GitHub OAuth

## MCP server

Belong exposes a [Model Context Protocol](https://modelcontextprotocol.io) server so an agent can do
everything the UI can do: create and manage trees, people, relationships, memories, places, media,
custom fields, sources, family chat, members and invitations, plus GEDCOM import/export and full
backups with photos.

- **Endpoint:** `http://localhost:5091/mcp` (the web port proxies `/mcp` to the backend; POSTing
  JSON-RPC to the site root `http://localhost:5091/` works too). It is also reachable directly at
  `http://localhost:5090/mcp`.
- **Transport:** stateless Streamable HTTP (JSON-RPC 2.0 over `POST`). No session id is required.
- **Authentication:** use a Better Auth **API key** (`belong_…`). Sign in once with
  `auth_sign_in`, `auth_sign_up` or `auth_guest`, call `api_key_create` to get a long-lived,
  revocable key, then send it on later requests as `Authorization: Bearer belong_...` or
  `x-api-key: belong_...`. Keys are stored hashed, expire after 90 days by default and can be
  managed with `api_key_list`, `api_key_update` and `api_key_delete`, or from **Profile → API
  keys** in the web UI. Session bearer tokens are still accepted for short-lived use. Without a
  token you can still read public trees. Tools forward the same permissions as the UI.
- **Discovery:** send `initialize` followed by `tools/list` to see all 90 tools and their JSON
  schemas. Tool failures come back as `isError: true` results with a readable message.

### Connect your client

Full client instructions (OpenCode, Claude Code, Claude Desktop, Cursor, VS Code, generic MCP
clients and troubleshooting) are in [docs/mcp.md](docs/mcp.md).

**OpenCode (V2):** add to `~/.config/opencode/opencode.json` (or project `opencode.jsonc`), with
`BELONG_API_KEY` in your environment:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "belong": {
        "type": "remote",
        "url": "http://localhost:5091/mcp",
        "oauth": false,
        "protocol": "legacy",
        "headers": {
          "Authorization": "Bearer {env:BELONG_API_KEY}"
        }
      }
    }
  }
}
```

**Claude Code:**

```bash
claude mcp add --transport http belong http://localhost:5091/mcp \
  --header "Authorization: Bearer $BELONG_API_KEY" --scope user
```

**Claude Desktop:** use the `mcp-remote` bridge in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "belong": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote@latest",
        "http://localhost:5091/mcp",
        "--header",
        "Authorization: Bearer belong_your_key_here"
      ]
    }
  }
}
```

**Cursor:** in `.cursor/mcp.json` or `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "belong": {
      "url": "http://localhost:5091/mcp",
      "headers": { "Authorization": "Bearer ${env:BELONG_API_KEY}" }
    }
  }
}
```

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

To migrate a tree between servers, use `tree_export_backup` / `tree_restore_backup` (keeps photos
and layout) or `tree_export_gedcom` / `tree_import_gedcom` (GEDCOM 5.5.1 or 7.0).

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
