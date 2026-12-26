FROM node:22.16.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
COPY . .
# Next.js fixes the API address at build time.
ARG API_INTERNAL_URL=http://api:4000
RUN pnpm install --frozen-lockfile \
 && API_INTERNAL_URL=$API_INTERNAL_URL pnpm build \
 && mkdir -p .local && chown node:node .local
USER node
