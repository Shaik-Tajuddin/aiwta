import { prisma } from '../src/index';

async function main() {
  await prisma.$connect();
  console.log(
    'Database is reachable. The MVP uses the built-in golden-site fixture; create a scan from the dashboard to populate data.',
  );
}

main()
  .catch((error) => {
    console.error(
      'Database seed check failed:',
      error instanceof Error ? error.message : 'unknown error',
    );
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
