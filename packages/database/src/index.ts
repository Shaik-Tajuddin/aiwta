import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { aiwtaPrisma?: PrismaClient };
export const prisma =
  globalForPrisma.aiwtaPrisma ??
  new PrismaClient({ log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'] });
if (process.env.NODE_ENV !== 'production') globalForPrisma.aiwtaPrisma = prisma;
export { PrismaClient };
