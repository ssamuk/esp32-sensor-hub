FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY tools/simulator/package.json tools/simulator/package.json
RUN npm ci
COPY apps/api/src apps/api/src
COPY apps/api/tsconfig.json apps/api/tsconfig.json
COPY tools/simulator/src tools/simulator/src
COPY tools/simulator/tsconfig.json tools/simulator/tsconfig.json
RUN npm run build -w @upcloud/api && npm run build -w @upcloud/simulator
FROM build AS test
COPY apps/api/test apps/api/test
COPY apps/api/migrations apps/api/migrations
USER node

FROM build AS production-deps
RUN npm prune --omit=dev --workspace @upcloud/api --workspace @upcloud/simulator
FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /app/tools/simulator/dist ./tools/simulator/dist
COPY --from=build --chown=node:node /app/tools/simulator/package.json ./tools/simulator/package.json
COPY --chown=node:node apps/api/migrations ./apps/api/migrations
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/server.js"]
