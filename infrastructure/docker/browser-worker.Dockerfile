FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /workspace
ENV DATABASE_URL="postgresql://aiwta:local-only@postgres:5432/aiwta?schema=public"
# The Playwright image has yarn but not corepack; --force lets corepack replace the yarn command.
RUN npm install -g --force corepack@0.37.0 && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @aiwta/database db:generate \
 && pnpm build:packages \
 && pnpm --filter @aiwta/browser-worker --filter @aiwta/test-runner build
USER pwuser
CMD ["node", "apps/browser-worker/dist/main.js"]
