# Targets: "api" (also runs migrate) and "web" (Next.js standalone server).
FROM node:22.16.0-bookworm-slim AS base
# Prisma picks its engines by the OpenSSL it finds, so every stage that generates or runs it needs it.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

FROM base AS store
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch

FROM store AS build
COPY . .
# Next.js fixes the API address at build time.
ARG API_INTERNAL_URL=http://api:4000
RUN pnpm install --frozen-lockfile --offline \
 && NEXT_OUTPUT=standalone API_INTERNAL_URL=$API_INTERNAL_URL pnpm build

FROM store AS api-deps
COPY . .
# fetch leaves every locked package in node_modules; start empty so only production ones ship.
RUN rm -rf node_modules && pnpm install --prod --frozen-lockfile --offline --filter '@aiwta/api...' \
 && pnpm --filter @aiwta/database db:generate \
 && rm -rf node_modules/.pnpm/typescript@*

FROM base AS api
COPY --from=api-deps /workspace /workspace
RUN mkdir .local && chown node:node .local
COPY --from=build /workspace/apps/api/dist apps/api/dist
COPY --from=build /workspace/packages/ai-provider/dist packages/ai-provider/dist
COPY --from=build /workspace/packages/code-generator/dist packages/code-generator/dist
COPY --from=build /workspace/packages/contracts/dist packages/contracts/dist
COPY --from=build /workspace/packages/database/dist packages/database/dist
COPY --from=build /workspace/packages/scenario-engine/dist packages/scenario-engine/dist
COPY --from=build /workspace/packages/security/dist packages/security/dist
COPY --from=build /workspace/packages/storage/dist packages/storage/dist
USER node
CMD ["node", "apps/api/dist/main.js"]

# The standalone output is plain JavaScript, so it does not need the Debian base it was built on.
FROM alpine:3.22 AS web
RUN apk add --no-cache nodejs
WORKDIR /workspace
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /workspace/apps/web/.next/standalone ./
COPY --from=build /workspace/apps/web/.next/static apps/web/.next/static
USER nobody
CMD ["node", "apps/web/server.js"]
