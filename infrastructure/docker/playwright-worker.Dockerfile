# Shared image for browser-worker + test-runner.
# Chromium + WebKit only (no Firefox) — keeps mobile-webkit, cuts official image bloat.
# Layer order: manifests → install → package sources/build → app sources → browsers
# so routine source edits do not reinstall node_modules.
FROM node:22-bookworm

WORKDIR /workspace

ENV DATABASE_URL="postgresql://aiwta:local-only@postgres:5432/aiwta?schema=public" \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

RUN corepack enable \
 && corepack prepare pnpm@9.15.9 --activate \
 && groupadd -r pwuser \
 && useradd -r -g pwuser -m -d /home/pwuser pwuser \
 && mkdir -p /ms-playwright \
 && chown pwuser:pwuser /ms-playwright

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/browser-worker/package.json apps/browser-worker/
COPY apps/test-runner/package.json apps/test-runner/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/golden-site/package.json apps/golden-site/
COPY packages/ai-provider/package.json packages/ai-provider/
COPY packages/code-generator/package.json packages/code-generator/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
COPY packages/scenario-engine/package.json packages/scenario-engine/
COPY packages/security/package.json packages/security/
COPY packages/storage/package.json packages/storage/

RUN pnpm install --frozen-lockfile \
      --filter @aiwta/browser-worker... \
      --filter @aiwta/test-runner...

COPY packages packages
RUN pnpm --filter @aiwta/database db:generate \
 && pnpm --recursive --filter './packages/**' run build

COPY apps/browser-worker apps/browser-worker
COPY apps/test-runner apps/test-runner

RUN pnpm --filter @aiwta/browser-worker run build \
 && pnpm --filter @aiwta/test-runner run build \
 && pnpm --filter @aiwta/browser-worker exec playwright install --with-deps chromium webkit \
 && chown -R pwuser:pwuser /workspace /ms-playwright /home/pwuser

USER pwuser
CMD ["pnpm", "--filter", "@aiwta/browser-worker", "start"]
