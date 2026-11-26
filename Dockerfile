# ---------- build ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY server server
COPY web web
RUN npm run build -w web && npm run build -w server \
 && npm prune --omit=dev --workspaces --include-workspace-root

# ---------- runtime ----------
FROM node:22-alpine
ENV NODE_ENV=production PORT=4000 DATA_DIR=/data WEB_DIST=/app/web/dist
WORKDIR /app/server
RUN addgroup -S po && adduser -S po -G po && mkdir -p /data && chown po:po /data
# npm workspaces hoist all dependencies to the root node_modules; Node resolves them upwards.
COPY --from=build --chown=po:po /app/node_modules /app/node_modules
COPY --from=build --chown=po:po /app/server/package.json ./package.json
COPY --from=build --chown=po:po /app/server/dist ./dist
COPY --from=build --chown=po:po /app/server/src/ai/models ./src/ai/models
COPY --from=build --chown=po:po /app/web/dist /app/web/dist
USER po
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1
CMD ["node", "dist/index.js"]
