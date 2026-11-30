import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

const config = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    ignores: [
      '.next/**',
      'backend/**',
      'node_modules/**',
      'public/sw.js',
      'public/offline.js',
      'src/app/.well-known/**',
      'СДАЧА_ФИНАЛЬНЫЙ_ПРОЕКТ_6.2/**',
    ],
  },
];

export default config;
