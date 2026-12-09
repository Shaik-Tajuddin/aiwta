FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /workspace
ENV DATABASE_URL="postgresql://aiwta:local-only@postgres:5432/aiwta?schema=public"
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @aiwta/database db:generate \
 && pnpm build:packages
USER pwuser
CMD ["pnpm", "--filter", "@aiwta/browser-worker", "dev"]
