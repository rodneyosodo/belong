import { Button } from '@workspace/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@workspace/ui/components/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@workspace/ui/components/tabs';
import { CopyIcon } from 'lucide-react';
import { toast } from 'sonner';

import { copyText } from '@/lib/device';

const KEY_PLACEHOLDER = 'belong_your_key_here';

const guides = (mcpUrl: string) => {
  const opencode = JSON.stringify(
    {
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        servers: {
          belong: {
            type: 'remote',
            url: mcpUrl,
            oauth: false,
            protocol: 'legacy',
            headers: {
              Authorization: 'Bearer {env:BELONG_API_KEY}',
            },
          },
        },
      },
    },
    null,
    2,
  );

  const claudeCode = `claude mcp add --transport http belong ${mcpUrl} \\\n  --header "Authorization: Bearer ${KEY_PLACEHOLDER}" --scope user`;

  const claudeDesktop = JSON.stringify(
    {
      mcpServers: {
        belong: {
          command: 'npx',
          args: [
            '-y',
            'mcp-remote@latest',
            mcpUrl,
            '--header',
            `Authorization: Bearer ${KEY_PLACEHOLDER}`,
          ],
        },
      },
    },
    null,
    2,
  );

  const cursor = JSON.stringify(
    {
      mcpServers: {
        belong: {
          url: mcpUrl,
          headers: {
            Authorization: 'Bearer ${env:BELONG_API_KEY}',
          },
        },
      },
    },
    null,
    2,
  );

  const vscode = JSON.stringify(
    {
      inputs: [
        {
          type: 'promptString',
          id: 'belong-api-key',
          description: 'Belong API key',
          password: true,
        },
      ],
      servers: {
        belong: {
          type: 'http',
          url: mcpUrl,
          headers: {
            Authorization: 'Bearer ${input:belong-api-key}',
          },
        },
      },
    },
    null,
    2,
  );

  return [
    {
      id: 'opencode',
      label: 'OpenCode',
      hint: (
        <>
          Add to <code>~/.config/opencode/opencode.json</code> and set <code>BELONG_API_KEY</code>{' '}
          in your environment.
        </>
      ),
      code: opencode,
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      hint: <>Run in your terminal, replacing the key placeholder with a key from above.</>,
      code: claudeCode,
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      hint: (
        <>
          Merge into <code>claude_desktop_config.json</code>, replace the key, then restart Claude
          Desktop.
        </>
      ),
      code: claudeDesktop,
    },
    {
      id: 'cursor',
      label: 'Cursor',
      hint: (
        <>
          Add to <code>.cursor/mcp.json</code> (project) or <code>~/.cursor/mcp.json</code> (global)
          and set <code>BELONG_API_KEY</code>.
        </>
      ),
      code: cursor,
    },
    {
      id: 'vscode',
      label: 'VS Code',
      hint: (
        <>
          Add to <code>.vscode/mcp.json</code>. VS Code asks for the key when it connects.
        </>
      ),
      code: vscode,
    },
  ];
};

export function McpConnectCard() {
  const mcpUrl = `${window.location.origin}/mcp`;
  const clients = guides(mcpUrl);

  const copy = async (code: string) => {
    if (await copyText(code)) toast.success('Config copied');
    else toast.error('Could not copy the config');
  };

  const codeBlock = (code: string) => (
    <div className="relative">
      <pre className="overflow-x-auto rounded-xl border border-[#D6D0BE] bg-[#FBFAF5] p-3 pr-12 font-mono text-xs leading-relaxed text-[#2D2926]">
        <code>{code}</code>
      </pre>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label="Copy config"
        onClick={() => void copy(code)}
        className="absolute top-2 right-2 h-8 px-2"
      >
        <CopyIcon className="size-3.5" />
      </Button>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect an MCP client</CardTitle>
        <CardDescription>
          Create a key above, replace <code>{KEY_PLACEHOLDER}</code> in the config, and connect to{' '}
          <code>{mcpUrl}</code>.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="opencode" className="w-full">
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-5">
            {clients.map((client) => (
              <TabsTrigger key={client.id} value={client.id}>
                {client.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {clients.map((client) => (
            <TabsContent key={client.id} value={client.id} className="mt-3 flex flex-col gap-3">
              <p className="text-sm leading-relaxed text-[#5E5954]">{client.hint}</p>
              {codeBlock(client.code)}
            </TabsContent>
          ))}
        </Tabs>
        <p className="mt-4 text-xs leading-relaxed text-[#8C8782]">
          Choose Streamable HTTP if asked. Belong uses the header{' '}
          <code>Authorization: Bearer belong_…</code> — no OAuth needed. Keep your key private.
        </p>
      </CardContent>
    </Card>
  );
}
