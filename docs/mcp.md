# Connecting MCP clients to Belong

Belong exposes a stateless **Streamable HTTP** MCP server. All clients use the same endpoint
and an API key created in the UI.

## 1. Create an API key

In Belong, open **Profile → API keys**, create a key with a name such as `Opencode MCP`, and copy
the `belong_…` value. The full key is only shown once. You can also create one over MCP with
`auth_sign_in` followed by `api_key_create`.

Store the key in an environment variable so it never lands in a committed config file:

```bash
export BELONG_API_KEY="belong_your_key_here"
```

- **Endpoint (local dev / Docker):** `http://localhost:5091/mcp`
- **Backend directly:** `http://localhost:5090/mcp`
- **Auth header:** `Authorization: Bearer belong_…` or `x-api-key: belong_…`
- **Transport:** Streamable HTTP, JSON-RPC 2.0 over `POST` (no OAuth, no MCP session id)
- **Keys:** stored hashed, 90-day default expiry, rate limited and revocable at any time from
  **Profile → API keys** or with the `api_key_delete` MCP tool.

> When Belong is deployed behind HTTPS, replace `http://localhost:5091/mcp` with your public URL,
> e.g. `https://belong.example.com/mcp`.

## OpenCode (V2)

Add a remote server to `~/.config/opencode/opencode.json` (global) or `opencode.jsonc` in a
project. OpenCode expands `{env:BELONG_API_KEY}` from your environment:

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

OpenCode reloads config changes live (or run `/reload`). Check the connection with:

```bash
opencode mcp list
```

Or let OpenCode write the entry (then verify `oauth: false` and `protocol: "legacy"` if needed):

```bash
opencode mcp add belong --global \
  --url http://localhost:5091/mcp \
  --header 'Authorization=Bearer {env:BELONG_API_KEY}'
```

The tools are then available as `belong_tree_get_data`, `belong_person_create`, etc.

## Claude Code

Add the server for all projects with the CLI:

```bash
claude mcp add --transport http belong http://localhost:5091/mcp \
  --header "Authorization: Bearer $BELONG_API_KEY" \
  --scope user
```

Check it with `claude mcp list` or run `/mcp` inside Claude Code.

For a project-shared `.mcp.json` (commit the shape, keep the key in your environment):

```json
{
  "mcpServers": {
    "belong": {
      "type": "http",
      "url": "http://localhost:5091/mcp",
      "headers": {
        "Authorization": "Bearer ${BELONG_API_KEY}"
      }
    }
  }
}
```

You can also add it directly from JSON:

```bash
claude mcp add-json belong \
  '{"type":"http","url":"http://localhost:5091/mcp","headers":{"Authorization":"Bearer ${BELONG_API_KEY}"}}' \
  --scope user
```

## Claude Desktop

Claude Desktop's `claude_desktop_config.json` starts local stdio servers. Use the `mcp-remote`
bridge to connect it to Belong's Streamable HTTP endpoint with the API key header.

Open **Settings → Developer → Edit Config** (or edit the file directly):

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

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

Merge the `belong` entry into existing `mcpServers` if you already have servers configured, then
completely quit and reopen Claude Desktop.

For a publicly reachable HTTPS Belong instance, you can instead add it as a custom connector in
Claude Desktop / Claude Web under **Settings → Connectors**, if your connector setup supports the
required authentication. `localhost` is not reachable from Claude's hosted connectors, so use the
`mcp-remote` bridge for local development.

## Cursor

Create `.cursor/mcp.json` in a project or `~/.cursor/mcp.json` globally:

```json
{
  "mcpServers": {
    "belong": {
      "url": "http://localhost:5091/mcp",
      "headers": {
        "Authorization": "Bearer ${env:BELONG_API_KEY}"
      }
    }
  }
}
```

## VS Code / GitHub Copilot

Create `.vscode/mcp.json` in the workspace (or run **MCP: Add Server** from the Command Palette)
and use a prompted input so the key is not written to the file:

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "belong-api-key",
      "description": "Belong API key",
      "password": true
    }
  ],
  "servers": {
    "belong": {
      "type": "http",
      "url": "http://localhost:5091/mcp",
      "headers": {
        "Authorization": "Bearer ${input:belong-api-key}"
      }
    }
  }
}
```

## Any other MCP client

If the client supports Streamable HTTP and custom headers, configure:

- **URL:** `http://localhost:5091/mcp`
- **Header:** `Authorization: Bearer belong_…` (or `x-api-key: belong_…`)
- **OAuth:** disabled / none
- **Protocol:** MCP `2025-06-18`, `2025-03-26` or `2024-11-05` (the server also accepts
  `POST http://localhost:5091/` as an alias for `/mcp`)

If the client only supports local stdio commands, use the `mcp-remote` bridge as shown for Claude
Desktop with that client's command/args config format.

## Verify manually

```bash
# List tools (works without auth for public access; use a key for private trees)
curl -s http://localhost:5091/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools | length'

# Call a tool with an API key
curl -s http://localhost:5091/mcp \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $BELONG_API_KEY" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"trees_list","arguments":{}}}'
```

Common issues:

- **401 Unauthorized / Invalid API key** — check the key is enabled, unexpired and copied in full
  from **Profile → API keys**.
- **405 on GET** — the server is stateless and expects `POST` JSON-RPC requests.
- **Client advertises OAuth** — turn OAuth off (`"oauth": false` in OpenCode, or use the header
  bridge for clients that only support OAuth for remote URLs).
- **Tool list not updating** — restart the client (Claude Desktop, Cursor, VS Code) or run
  `/reload` / reconnect in OpenCode.
