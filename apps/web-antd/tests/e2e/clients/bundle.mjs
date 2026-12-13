import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'vite';

import { registry } from './registry.mjs';

// The workspace root declares TypeScript for the CLI.
const ts = createRequire(
  new URL('../../../../../package.json', import.meta.url),
)('typescript');
const app = fileURLToPath(new URL('../../../', import.meta.url));
const entry = resolve(app, 'virtual-client-probes.ts');
const environment = new Set([
  '#/store',
  '#/utils/node-state',
  '@vben/hooks',
  '@vben/locales',
  '@vben/preferences',
  '@vben/stores',
  'ant-design-vue',
]);

// Only the application environment is replaced. The exports, Axios adapter,
// request clients, session logic and response interceptors come from src.
const shell = `
export const useAppConfig = () => ({ apiURL: '/api' });
export const useAccessStore = () => ({ accessToken: globalThis.__input.token });
export const getCurrentNodeKey = () => globalThis.__input.node;
export const useAuthStore = () => ({ logout: () => { globalThis.__signedOut = true; } });
export const i18n = { global: { locale: { value: navigator.language } } };
export const preferences = { app: { enableRefreshToken: false } };
export const $t = key => key;
export const message = { error() {} };
`;

const requestPattern =
  /^(?:requestClient\.(?:get|post|put|delete|patch)|requestWithErrorMeta|fetch|json|baseRequestClient\.\w+)$/;

// Limit component probes to the original expression and URL/option declarations.
// No component lifecycle, user event or UI assertion is implied here.
function extract(file, entries) {
  const source = readFileSync(resolve(app, 'src', file), 'utf8');
  const script = source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, `Missing Vue script ${file}`);
  const ast = ts.createSourceFile(
    file,
    script,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const calls = [];
  const bindings = new Map();
  let eventOffer;
  let attachTicket;
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      requestPattern.test(node.expression.getText())
    )
      calls.push(node);
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const name = node.name.getText();
      if (
        !bindings.has(name) &&
        (ts.isSourceFile(node.parent.parent.parent) ||
          ['base', 'options', 'params', 'route', 'url'].includes(name))
      )
        bindings.set(name, `const ${name}=${node.initializer.getText()};`);
    }
    if (ts.isFunctionDeclaration(node) && node.name)
      bindings.set(node.name.getText(), node.getText());
    if (
      ts.isReturnStatement(node) &&
      node.expression?.getText().includes('/events/') &&
      node.expression.getText().includes('/preview')
    )
      eventOffer = node.expression;
    if (
      ts.isCallExpression(node) &&
      node.expression.getText() === 'url.searchParams.set' &&
      node.arguments[0]?.text === 'ticket'
    )
      attachTicket = node.getText();
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const declarations = ['api', 'path', 'endpoint', 'PREFIX', 'quiet'];
  if (file.endsWith('/onvif/detail.vue'))
    declarations.push('access', 'previewHeaders');
  if (file.endsWith('AmapPanel.vue')) declarations.push('url');
  if (file.endsWith('ManagedLabPanel.vue'))
    declarations.push('access', 'mediaUrl', 'previewHeaders');
  if (file.endsWith('PythonPluginManagementSwitch.vue'))
    declarations.push('key');
  if (file.endsWith('LegacyVisionTasks.vue')) declarations.push('eventLimit');
  if (file.endsWith('gb-talk-button.vue'))
    declarations.push('access', 'base', 'headers', 'json', 'params');
  if (file.endsWith('cloud-recording-panel.vue')) {
    if (file.includes('onvif')) declarations.push('base');
    declarations.push('options');
  }
  const definitions = declarations
    .map((name) => bindings.get(name))
    .filter(Boolean)
    .join('\n');
  return Object.entries(entries).map(([id, index]) => {
    let expression = calls[index]?.getText();
    if (index < 0) {
      const name = file.endsWith('ManagedLabPanel.vue') ? 'url' : 'route';
      expression =
        eventOffer?.getText() ??
        bindings.get(name)?.slice(`const ${name}=`.length, -1);
    }
    if (file.endsWith('ManagedLabPanel.vue'))
      expression = '({ url: mediaUrl.value, headers: previewHeaders.value })';
    if (file.endsWith('/onvif/detail.vue')) expression = 'previewHeaders.value';
    if (id === '547557941') {
      assert.ok(attachTicket && bindings.get('url') && bindings.get('route'));
      expression = `(() => { const ticket = ctx.ticket; ${bindings.get('route')} ${bindings.get('url')} ${attachTicket}; return url.href; })()`;
    }
    if (id === '547581481') {
      // Both membership expressions come directly from the SFC. Retain the
      // normal page size and explicitly distinguish smaller API-only probes.
      const older = calls.find(
        (node) =>
          node.getText().includes('/event-page') &&
          node.getText().includes('before:'),
      );
      assert.ok(older && bindings.get('eventLimit'));
      expression = `(() => {
        ctx.pageLimit = eventLimit;
        const cursor = before;
        return ((eventLimit) => before ? ${older.getText()} : ${expression})(ctx.limit ?? eventLimit);
      })()`;
    }
    assert.ok(expression, `Missing request expression for ${file} #${id}`);
    return (
      `${id}: (ctx) => {\n` +
      `const {props,op,clip,before,event,id,data,request,duplex,action,pending,device,platformId,channel,controller,substream,active,lane,remove,state,value,previous,replacement,ctl,selected,status,rtc,signal,target,a,b,t} = ctx;\n${
        definitions
      }\nreturn (${expression});\n}`
    );
  });
}

function materialize() {
  const imports = [];
  const exports = [];
  const inline = [
    ...extract('views/media/media-player/players/WebRtcPlayer.vue', {
      webrtc: 0,
    }),
    ...extract('views/media/onvif/detail.vue', { previewHeaders: -1 }),
  ];
  for (const [file, entries] of Object.entries(registry)) {
    if (file.endsWith('.vue')) {
      inline.push(...extract(file, entries));
      continue;
    }
    const name = `client${imports.length}`;
    imports.push(
      `import * as ${name} from ${JSON.stringify(resolve(app, 'src', file))};`,
    );
    exports.push(`${JSON.stringify(file)}:${name}`);
  }
  return `
    import { computed } from 'vue';
    import { useAccessStore } from '@vben/stores';
    import { requestClient, requestWithErrorMeta } from '#/api/request';
    import { install } from ${JSON.stringify(fileURLToPath(new URL('browser.mjs', import.meta.url)))};
    ${imports.join('\n')}
    const apiURL = '/api';
    install({${exports.join(',\n')}}, {${inline.join(',\n')}});
  `;
}

export async function bundle() {
  const result = await build({
    root: app,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: {
      alias: [
        {
          find: /^#\/(?!store$|utils\/node-state$)/,
          replacement: `${resolve(app, 'src')}/`,
        },
      ],
    },
    plugins: [
      {
        name: 'isolated-client-entry',
        enforce: 'pre',
        resolveId(id) {
          if (id === entry) return `\0${entry}`;
          if (environment.has(id)) return '\0client-shell.mjs';
          return undefined;
        },
        load(id) {
          if (id === `\0${entry}`) return materialize();
          if (id === '\0client-shell.mjs') return shell;
          return undefined;
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      reportCompressedSize: false,
      lib: { entry, formats: ['iife'], name: 'ClientProbes' },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const chunks = [result]
    .flat()
    .flatMap((part) => part.output)
    .filter((item) => item.type === 'chunk');
  assert.equal(chunks.length, 1, 'Expected a self-contained browser probe');
  assert.equal(chunks[0].imports.length, 0, 'Unexpected external dependencies');
  return chunks[0].code;
}
