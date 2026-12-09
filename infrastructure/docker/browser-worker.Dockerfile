FROM mcr.microsoft.com/playwright:v1.65.2-noble
WORKDIR /workspace
ENV DATABASE_URL="postgresql://aiwta:local-only@postgres:5432/aiwta?schema=public"
RUN npm install --global pnpm@9.15.9
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @aiwta/database db:generate \
 && pnpm --recursive --filter './packages/**' run build
USER pwuser
CMD ["pnpm", "--filter", "@aiwta/browser-worker", "dev"]
