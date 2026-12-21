# Catalogue image. Build from the repository root:
#   docker build -f docker/Dockerfile -t product-catalogue .              (runtime, the default)
#   docker build -f docker/Dockerfile --target test -t catalogue-test .   (with the test tooling)
#
# Stages: build (compiles TypeScript) → test (runs the suites; used by `docker compose --profile test`)
#         → runtime (compiled JavaScript, production dependencies only, non-root, NODE_ENV=production).

FROM node:22-alpine AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/ ./
COPY database/ /app/database/
COPY frontend/ /app/frontend/
RUN npm run typecheck && npm run build

FROM build AS test
ENV NODE_ENV=test
CMD ["sh", "-c", "npm run test:db && npm test"]

FROM node:22-alpine AS runtime
WORKDIR /app/backend
ENV NODE_ENV=production PORT=3000
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/backend/dist ./dist
COPY database/ /app/database/
COPY frontend/ /app/frontend/
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/ready || exit 1
# Migrations are a separate step (docs/operations.md): node dist/scripts/db.js migrate
CMD ["node", "dist/server.js"]
