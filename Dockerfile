# API + gebaute PWA in einem Image (Node 22). Ein Prozess, ~120 MB RAM im Leerlauf.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts
COPY packages packages
COPY apps apps
ARG VITE_TILE_URL=""
ARG VITE_TILE_ATTRIBUTION=""
RUN npm run build -w packages/shared && npm run build -w apps/api && npm run build -w apps/web \
 && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000 WEB_DIST=/app/apps/web/dist STORAGE_DIR=/data/files
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/migrations apps/api/migrations
COPY --from=build /app/apps/web/dist apps/web/dist
COPY LICENSE ./
RUN mkdir -p /data/files && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrationen laufen bei jedem Start (idempotent), danach der Server
CMD ["sh", "-c", "node apps/api/dist/migrate.js && node apps/api/dist/main.js"]
