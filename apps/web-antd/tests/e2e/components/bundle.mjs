import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const repo = '../../../../../';

// Resolve the same Tailwind plugin as the application.
const fromConfig = createRequire(
  path(`${repo}internal/vite-config/package.json`),
);

export async function buildFixture({
  entry = path('./fixture.mjs'),
  context = path('./context.mjs'),
} = {}) {
  const { default: tailwind } = await import(
    fromConfig.resolve('@tailwindcss/vite')
  );
  const { default: vue } = await import(
    fromConfig.resolve('@vitejs/plugin-vue')
  );
  const result = await build({
    root: path('../../../'),
    configFile: false,
    envFile: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    logLevel: 'error',
    plugins: [vue(), tailwind()],
    resolve: {
      alias: [
        {
          find: /^@vben\/common-ui$/,
          replacement: path(
            `${repo}packages/@core/ui-kit/popup-ui/src/drawer/index.ts`,
          ),
        },
        { find: /^#\/locales$/, replacement: '@vben/locales' },
        {
          find: /^(?:@vben\/(?:hooks|stores)|#\/store)$/,
          replacement: context,
        },
        { find: '#', replacement: path('../../../src') },
      ],
    },
    build: {
      write: false,
      lib: {
        entry,
        formats: ['es'],
        fileName: 'fixture',
      },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  return {
    js: output.find((item) => item.type === 'chunk').code,
    css: output.find((item) => item.fileName.endsWith('.css')).source,
  };
}
