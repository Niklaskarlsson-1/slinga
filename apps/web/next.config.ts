import path from 'node:path';
import type { NextConfig } from 'next';

// Alla appar i monorepot delar på .env i roten. I drift sätts variablerna av värden i stället.
try {
  process.loadEnvFile(path.join(import.meta.dirname, '../../.env'));
} catch {
  // Ingen .env-fil, t.ex. i drift.
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Paketen i monorepot är TypeScript-källkod och kompileras av Next.
  transpilePackages: ['@slinga/db', '@slinga/geo', '@slinga/optimizer'],
  serverExternalPackages: ['@prisma/client', 'pg'],
  // Vägnätet och adresserna läses från disk av geo-paketet och måste följa med i bygget.
  outputFileTracingIncludes: { '/**': ['../../packages/geo/data/*.gz'] },
  turbopack: {
    root: path.join(import.meta.dirname, '../..'),
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
