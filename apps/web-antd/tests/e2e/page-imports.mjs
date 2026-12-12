import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';

import { parse } from 'vue/compiler-sfc';

// The CLI runs at the repository root, which owns the TypeScript dependency.
const ts = createRequire(new URL('../../../../package.json', import.meta.url))(
  'typescript',
);
const extensions = [
  '.ts',
  '.tsx',
  '.vue',
  '.js',
  '.jsx',
  '.mjs',
  '.mts',
  '.cjs',
  '.cts',
];
const localView = (path) => path.startsWith('src/views/');

// Parse scripts without evaluating any application code. Every reachable source
// is read once per inventory, including Vue wrappers outside the views folder.
export function trackImports(web, pages) {
  const files = new Set(
    readdirSync(join(web, 'src'), { recursive: true }).map(
      (name) => `src/${name}`,
    ),
  );
  const cache = new Map();
  function scan(path) {
    if (cache.has(path)) return cache.get(path);
    const result = { imports: new Set(), uncertain: false };
    cache.set(path, result);
    // The global router's catch-all view glob is not a page-level dependency.
    if (
      path.startsWith('src/router/') ||
      !extensions.includes(posix.extname(path))
    )
      return result;
    const code = readFileSync(join(web, path), 'utf8');
    if (!code.trim()) return result;
    function resolve(name, glob = false) {
      if (
        !name.startsWith('.') &&
        !name.startsWith('#/') &&
        !name.startsWith('/src/')
      )
        return;
      let base = posix.join(posix.dirname(path), name);
      if (name.startsWith('#/')) base = `src/${name.slice(2)}`;
      if (name.startsWith('/src/')) base = name.slice(1);
      const file = posix.normalize(glob ? base : base.split('?')[0]);
      if (!file.startsWith('src/')) return;
      if (glob) {
        for (const candidate of files)
          if (posix.matchesGlob(candidate, file)) result.imports.add(candidate);
        return;
      }
      if (files.has(file) && posix.extname(file)) result.imports.add(file);
      for (const ext of extensions)
        for (const candidate of [
          file + ext,
          `${file}/index${ext}`,
          file.replace(/\.js$/, ext),
        ]) {
          if (candidate !== file && files.has(candidate))
            result.imports.add(candidate);
        }
    }
    function parseScript(code, lang) {
      const tree = ts.createSourceFile(
        lang ? `${path}.${lang}` : path,
        code,
        ts.ScriptTarget.Latest,
      );
      function collect(arg, glob = false) {
        if (arg && ts.isStringLiteralLike(arg)) resolve(arg.text, glob);
        else if (arg && ts.isArrayLiteralExpression(arg))
          for (const item of arg.elements) collect(item, glob);
        else result.uncertain = true;
      }
      function visit(node) {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier
        )
          collect(node.moduleSpecifier);
        if (ts.isCallExpression(node)) {
          const target = node.expression;
          if (
            target.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(target) && target.text === 'require')
          )
            collect(node.arguments[0]);
          else if (
            ts.isPropertyAccessExpression(target) &&
            target.getText(tree) === 'import.meta.glob'
          )
            collect(node.arguments[0], true);
        }
        ts.forEachChild(node, visit);
      }
      visit(tree);
    }
    if (path.endsWith('.vue')) {
      const { descriptor, errors } = parse(code, {
        filename: path,
        sourceMap: false,
      });
      if (errors.length > 0) result.uncertain = true;
      for (const block of [descriptor.script, descriptor.scriptSetup]) {
        if (block?.src) resolve(block.src);
        if (block?.content) parseScript(block.content, block.lang ?? 'js');
      }
    } else parseScript(code);
    return result;
  }
  const global = ['src/main.ts', 'src/layouts/index.ts'].filter((name) =>
    files.has(name),
  );
  for (const page of pages) {
    const seen = new Set([...global, ...page.dependencies]);
    for (const path of seen) {
      const result = scan(path);
      if (result.uncertain) page.uncertainImports = true;
      for (const name of result.imports) seen.add(name);
    }
    page.dependencies = [
      ...new Set([
        ...page.dependencies,
        ...[...seen].filter((name) => localView(name)),
      ]),
    ];
  }
}

export function imports(path, code) {
  return new Set(
    [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)['"]([^'"]+\.vue)['"]/g)]
      .map(([, name]) => {
        if (name.startsWith('#/')) return `src/${name.slice(2)}`;
        return posix.join(posix.dirname(path), name);
      })
      .filter((name) => localView(name)),
  );
}

// Track the path together with the view. A permission alias can reuse an
// existing component, so a set of import names alone would miss it.
export function routeMappings(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const mappings = new Map();
  function visit(node, parent = '/') {
    let base = parent;
    if (ts.isObjectLiteralExpression(node)) {
      const properties = new Map(
        node.properties
          .filter(ts.isPropertyAssignment)
          .map((p) => [p.name.text, p.initializer]),
      );
      const path = properties.get('path');
      if (path) {
        const value = ts.isStringLiteralLike(path) ? path.text : null;
        base = value;
        if (value !== null && !value.startsWith('/'))
          base = parent && posix.join(parent, value);

        const target =
          properties.get('component') ?? properties.get('redirect');
        if (target || !properties.has('children')) {
          const text = target?.getText(tree) ?? '';
          const views = [...imports(file, text)];
          const view = views.length === 1 ? views[0] : null;
          const key = JSON.stringify([
            base ?? path.getText(tree),
            view ?? text,
          ]);
          mappings.set(key, { path: base, view });
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, base));
  }
  visit(tree);
  return mappings;
}
