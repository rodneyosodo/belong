import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Let MCP clients pointed at the site root (http://localhost:5091/) reach the MCP endpoint. */
function mcpRootAlias(): Plugin {
  return {
    name: 'belong-mcp-root-alias',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const type = req.headers['content-type'] ?? '';
        if (req.method === 'POST' && req.url === '/' && type.includes('application/json')) {
          req.url = '/mcp';
        }
        next();
      });
    },
  };
}

const TEXT_ASSET = /\.(?:js|css|html|svg|json)$/i;

function gzipAssets(): Plugin {
  return {
    name: 'belong-gzip-assets',
    apply: 'build',
    closeBundle() {
      const root = path.resolve(__dirname, 'dist');
      const visit = (dir: string) => {
        for (const entry of readdirSync(dir)) {
          const file = path.join(dir, entry);
          if (statSync(file).isDirectory()) {
            visit(file);
            continue;
          }
          if (!TEXT_ASSET.test(file)) continue;
          const bytes = readFileSync(file);
          if (bytes.length < 1024) continue;
          const compressed = gzipSync(bytes, { level: 6 });
          if (compressed.length < bytes.length) writeFileSync(`${file}.gz`, compressed);
        }
      };
      visit(root);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    mcpRootAlias(),
    gzipAssets(),
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5091,
    allowedHosts: true,
    proxy: {
      '/mcp': {
        target: process.env.BELONG_BACKEND_URL ?? 'http://localhost:5090',
        changeOrigin: true,
      },
      '/api/mcp': {
        target: process.env.BELONG_BACKEND_URL ?? 'http://localhost:5090',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
