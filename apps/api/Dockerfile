# syntax=docker/dockerfile:1.7
# Build context: repository root (npm workspaces).
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @pacient/api --include-workspace-root=true
COPY apps/api apps/api
RUN npm run build -w @pacient/api && npm prune --omit=dev --workspace @pacient/api

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# The directory of facility exports (OFFBOARDING_EXPORT_DIR), the API user's own with mode 0700: a
# named volume mounted there (deploy/compose.vps.yml) starts with this owner and mode.
RUN install -d -o node -g node -m 0700 /var/lib/pacient/exports
# Run as an unprivileged user.
USER node
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --chown=node:node --from=build /app/apps/api/dist ./apps/api/dist
COPY --chown=node:node --from=build /app/apps/api/drizzle ./apps/api/drizzle
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://localhost:4000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
