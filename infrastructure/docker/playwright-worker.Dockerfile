# Shared image for browser-worker + test-runner.
# Chromium headless shell + WebKit only (both are launched headless; no Firefox).
FROM node:22.16.0-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
RUN corepack enable

FROM base AS store
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch

FROM store AS build
COPY . .
RUN pnpm install --frozen-lockfile --offline \
      --filter '@aiwta/browser-worker...' --filter '@aiwta/test-runner...' \
 && pnpm --filter @aiwta/database db:generate \
 && pnpm --recursive --filter './packages/**' run build \
 && pnpm --filter @aiwta/browser-worker --filter @aiwta/test-runner run build

FROM store AS deps
COPY . .
# The workers only need the generated client, so the Prisma CLI is dropped after generating it.
# fetch leaves every locked package in node_modules; start empty so only production ones ship.
RUN rm -rf node_modules && pnpm install --prod --frozen-lockfile --offline \
      --filter '@aiwta/browser-worker...' --filter '@aiwta/test-runner...' \
 && pnpm --filter @aiwta/database db:generate \
 && rm -rf node_modules/.pnpm/prisma@* node_modules/.pnpm/@prisma+engines@* node_modules/.pnpm/typescript@* node_modules/.pnpm/effect@*

# npm stays in this image: the test-runner installs each generated project at run time.
FROM base
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Installed before the app so source edits do not download the browsers again. Keep the version
# equal to "playwright" in apps/browser-worker/package.json.
RUN npx -y playwright@1.65.2 install --with-deps --only-shell chromium webkit \
 && rm -rf /root/.npm /var/lib/apt/lists/* \
 && useradd --uid 1001 --create-home pwuser

COPY --from=deps /workspace /workspace
COPY --from=build /workspace/apps/browser-worker/dist apps/browser-worker/dist
COPY --from=build /workspace/apps/test-runner/dist apps/test-runner/dist
COPY --from=build /workspace/packages/ai-provider/dist packages/ai-provider/dist
COPY --from=build /workspace/packages/code-generator/dist packages/code-generator/dist
COPY --from=build /workspace/packages/contracts/dist packages/contracts/dist
COPY --from=build /workspace/packages/database/dist packages/database/dist
COPY --from=build /workspace/packages/scenario-engine/dist packages/scenario-engine/dist
COPY --from=build /workspace/packages/security/dist packages/security/dist
COPY --from=build /workspace/packages/storage/dist packages/storage/dist

USER pwuser
CMD ["node", "apps/browser-worker/dist/main.js"]
