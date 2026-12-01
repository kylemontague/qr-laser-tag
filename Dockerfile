# QR Laser Tag game server: referee console, scoreboard, camera play page and
# the WebSocket the apps connect to. Caddy (deploy/) sits in front for HTTPS.

FROM node:22-slim AS build
WORKDIR /app
COPY . .
# Server and web packages only; the mobile app is built separately with Expo
RUN npm ci --include-workspace-root --workspace @qrlt/server --workspace @qrlt/web --no-audit --no-fund \
 && npm run build -w @qrlt/web \
 && npm cache clean --force

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data
COPY --from=build /app /app
# Events, approvals, profiles and past proceedings live here (a volume in production)
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
# Run the TypeScript entry point directly (no npx: nothing is fetched or written at start)
CMD ["node_modules/.bin/tsx", "packages/server/src/index.ts"]
