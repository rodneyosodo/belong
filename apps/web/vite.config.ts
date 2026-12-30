import path from 'path';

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

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    mcpRootAlias(),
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
