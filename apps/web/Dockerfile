FROM oven/bun:1.4 AS build

WORKDIR /app

COPY package.json turbo.json tsconfig.json ./
COPY apps/web/package.json apps/web/tsconfig*.json apps/web/vite.config.ts apps/web/index.html ./apps/web/
COPY packages/ui/package.json packages/ui/tsconfig*.json ./packages/ui/

RUN bun install

COPY apps/web/ ./apps/web/
COPY packages/ui/ ./packages/ui/

RUN bun run --cwd apps/web build

FROM nginx:1.31-alpine AS run

ARG VERSION
ARG REVISION
ARG CREATED

COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/env.js.template /usr/share/nginx/html/env.js.template
COPY apps/web/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

LABEL org.opencontainers.image.source=https://github.com/rodneyosodo/belong
LABEL org.opencontainers.image.version=${VERSION}
LABEL org.opencontainers.image.revision=${REVISION}
LABEL org.opencontainers.image.created=${CREATED}
LABEL org.opencontainers.image.title="Belong Web"
LABEL org.opencontainers.image.description="Web frontend for Belong family tree application"
LABEL org.opencontainers.image.url=https://github.com/rodneyosodo/belong
LABEL org.opencontainers.image.documentation=https://github.com/rodneyosodo/belong
LABEL org.opencontainers.image.licenses=MIT

COPY <<'EOF' /etc/nginx/conf.d/default.conf
server {
    listen       5091;
    server_name  localhost;

    root   /usr/share/nginx/html;
    index  index.html;

    # Text assets are pre-compressed at build time (.gz) and gzip is a fallback for fonts,
    # so first visits and slow 3G connections transfer a fraction of the bytes.
    gzip on;
    gzip_static on;
    gzip_vary on;
    gzip_comp_level 6;
    gzip_min_length 1024;
    gzip_proxied any;
    gzip_types text/plain text/css text/javascript application/javascript application/json application/xml application/manifest+json image/svg+xml font/ttf font/otf application/font-ttf application/font-otf;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location = /index.html {
        add_header Cache-Control "no-cache";
    }

    location = /env.js {
        add_header Cache-Control "no-cache";
    }

    location ^~ /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
        try_files $uri =404;
    }

    location ^~ /fonts/ {
        add_header Cache-Control "public, max-age=2592000";
        try_files $uri =404;
    }

    location ~* \.(?:png|svg|ico|webmanifest)$ {
        add_header Cache-Control "public, max-age=604800";
        try_files $uri =404;
    }

    location = / {
        if ($request_method = POST) {
            return 418;
        }
        add_header Cache-Control "no-cache";
        try_files /index.html =404;
    }

    error_page 418 = @mcp_root;

    location @mcp_root {
        rewrite ^ /mcp break;
        proxy_pass http://backend:5090;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 300s;
        client_max_body_size 512m;
    }

    location /mcp {
        proxy_pass http://backend:5090;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 300s;
        client_max_body_size 512m;
    }
}
EOF

EXPOSE 5091

ENTRYPOINT ["/entrypoint.sh"]
