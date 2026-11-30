# Game server with the referee console, scoreboard and camera play page.
FROM node:22-slim AS build
WORKDIR /app
COPY . .
RUN npm ci --include-workspace-root --workspace @qrlt/server --workspace @qrlt/web \
 && npm run build -w @qrlt/web

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=build /app /app
USER node
EXPOSE 8080
CMD ["npx", "tsx", "packages/server/src/index.ts"]
