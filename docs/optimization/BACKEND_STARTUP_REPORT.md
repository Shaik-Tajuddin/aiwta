# Backend Startup Report

Date: 2026-12-10

## Baseline observations

- Warm API health: ~157 ms (`GET /api/v1/health`)
- API bootstrap: NestFactory + Prisma client import + BullMQ queue wiring (no AI call at boot — AI runs in browser-worker on jobs)
- Workers previously started with `tsx watch` in Docker; now configured for `node dist/main.js` after image build

## Changes

- Worker `start` scripts and Compose commands switched to compiled output (see Docker report)
- No Nest module graph changes in this pass

## Deferred

- Lazy Prisma connect if cold start becomes an issue (currently fine for local MVP)
- Measuring API cold start from process spawn (requires controlled stop/start while stack is idle)
