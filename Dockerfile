# QR Laser Tag game server: referee console, scoreboard, web pages and the
# WebSockets the apps connect to. Caddy (deploy/) sits in front for HTTPS.

FROM node:26-slim AS build
WORKDIR /app
COPY . .
# Server and web packages only; the mobile app is built separately with Expo
RUN npm ci --include-workspace-root --workspace @qrlt/server --workspace @qrlt/web --no-audit --no-fund \
 && npm run build:web \
 && npm run build:server

# The running image holds only the compiled server (one file) and the web
# pages: no package folder, no TypeScript tooling. Uses about half the memory.
FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/app/data
COPY --from=build /app/packages/server/dist ./packages/server/dist
COPY --from=build /app/packages/server/public ./packages/server/public
# Events, approvals, profiles and past proceedings live here (a volume in production)
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "packages/server/dist/index.mjs"]
