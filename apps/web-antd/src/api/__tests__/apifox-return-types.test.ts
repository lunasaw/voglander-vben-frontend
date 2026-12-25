// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const appRoot = fileURLToPath(new URL('../../..', import.meta.url));
const repoRoot = resolve(appRoot, '../..');
const require = createRequire(resolve(repoRoot, 'package.json'));
const ts = require('typescript') as typeof import('typescript');

const F = ts.TypeFlags;
const OPAQUE =
  F.Any | F.Unknown | F.TypeParameter | F.Conditional | F.IndexedAccess;

interface JsonSchema {
  $ref?: string;
  items?: JsonSchema;
  nullable?: boolean;
  properties?: Record<string, JsonSchema>;
  type?: string | string[];
}

interface ContractFile {
  spec: {
    definitions: Record<string, JsonSchema>;
    operations: Record<
      string,
      {
        responses?: Array<{
          code?: number | string;
          contentType?: string;
          schema?: JsonSchema;
        }>;
      }
    >;
  };
}

function loadContract(): ContractFile {
  const contractPath = resolve(appRoot, 'tests/e2e/apifox/contract.json');
  return JSON.parse(readFileSync(contractPath, 'utf8')) as ContractFile;
}

function resolveSchema(
  defs: Record<string, JsonSchema>,
  schema: JsonSchema | undefined,
  seen = new Set<string>(),
): JsonSchema | undefined {
  if (!schema || typeof schema !== 'object') return schema;
  if (schema.$ref) {
    const id = schema.$ref.split('/').pop();
    if (!id || seen.has(id) || !defs[id]) return schema;
    const next = new Set(seen);
    next.add(id);
    return resolveSchema(defs, defs[id], next);
  }
  const out: JsonSchema = { ...schema };
  if (out.properties) {
    out.properties = Object.fromEntries(
      Object.entries(out.properties).map(([k, v]) => [
        k,
        resolveSchema(defs, v, seen) ?? v,
      ]),
    );
  }
  if (out.items) {
    out.items = resolveSchema(defs, out.items, seen);
  }
  return out;
}

function createTypeInspector() {
  const configPath = resolve(appRoot, 'tsconfig.json');
  const raw = ts.readConfigFile(configPath, (f) => ts.sys.readFile(f));
  if (raw.error) throw new Error('Failed to read web-antd tsconfig.json');
  const parsed = ts.parseJsonConfigFileContent(
    raw.config,
    ts.sys,
    appRoot,
    undefined,
    configPath,
  );
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const checker = program.getTypeChecker();

  function getExportedReturnType(fileRel: string, fnName: string) {
    const sourceFile = program.getSourceFile(resolve(appRoot, 'src', fileRel));
    if (!sourceFile) throw new Error(`Missing source file: ${fileRel}`);
    const mod = checker.getSymbolAtLocation(sourceFile);
    if (!mod) throw new Error(`Missing module symbol: ${fileRel}`);
    const exported = checker
      .getExportsOfModule(mod)
      .find((s) => s.name === fnName);
    if (!exported) throw new Error(`Missing export ${fnName} in ${fileRel}`);
    const fnType = checker.getTypeOfSymbolAtLocation(exported, sourceFile);
    const sig = fnType.getCallSignatures()[0];
    if (!sig) throw new Error(`No call signature for ${fnName}`);
    return checker.getAwaitedType(sig.getReturnType());
  }

  function findConflicts(
    type: import('typescript').Type | undefined,
    schema: JsonSchema | undefined,
    field = 'return',
    seen = new Set<import('typescript').Type>(),
  ): string[] {
    if (!schema || !type || type.flags & (OPAQUE | F.Void)) return [];
    if (type.isUnion()) {
      const alts = type.types.filter((t) => !(t.flags & F.Undefined));
      if (alts.length === 1) {
        return findConflicts(alts[0], schema, field, seen);
      }
      if (
        alts.length > 0 &&
        alts.every((t) =>
          findConflicts(t, schema, field, seen).some((i) =>
            i.startsWith(`${field}:`),
          ),
        )
      ) {
        return [
          `${field}:schema-${String(schema.type)}-vs-${checker.typeToString(type)}`,
        ];
      }
      return [];
    }
    const flags = type.flags;
    let kind: string | undefined;
    if (flags & F.StringLike) kind = 'string';
    if (flags & F.NumberLike) kind = 'number';
    if (flags & F.BooleanLike) kind = 'boolean';
    if (flags & F.Null) kind = 'null';
    if (flags & F.Object) {
      kind =
        checker.isArrayType(type) || checker.isTupleType(type)
          ? 'array'
          : 'object';
    }
    const accepted = [schema.type].flat().filter(Boolean) as string[];
    if (schema.nullable) accepted.push('null');
    if (
      kind &&
      accepted.length > 0 &&
      !accepted.includes(kind) &&
      !(kind === 'number' && accepted.includes('integer'))
    ) {
      return [`${field}:schema-${String(schema.type)}-vs-${kind}`];
    }
    if (kind === 'array' && schema.items && type.getNumberIndexType()) {
      return findConflicts(
        type.getNumberIndexType(),
        schema.items,
        `${field}[]`,
        seen,
      );
    }
    if (kind !== 'object' || !schema.properties || seen.has(type)) return [];
    const next = new Set(seen);
    next.add(type);
    return type
      .getProperties()
      .flatMap((prop) =>
        findConflicts(
          checker.getTypeOfSymbol(prop),
          schema.properties?.[prop.name],
          `${field}.${prop.name}`,
          next,
        ),
      );
  }

  return { checker, findConflicts, getExportedReturnType };
}

const AUDITED_ENDPOINTS: Array<[string, string, string]> = [
  ['547546727', 'api/cascade/channel.ts', 'updateCascadeChannel'],
  ['468952870', 'api/media/medianode.ts', 'getMediaNodeById'],
  ['468952871', 'api/media/medianode.ts', 'getMediaNodeByServerId'],
  ['468952872', 'api/media/medianode.ts', 'getMediaNodeByCondition'],
  ['468952873', 'api/media/medianode.ts', 'getMediaNodeList'],
  ['468952874', 'api/media/medianode.ts', 'getEnabledMediaNodeList'],
  ['468952875', 'api/media/medianode.ts', 'getOnlineMediaNodeList'],
  ['468952876', 'api/media/medianode.ts', 'getMediaNodePageList'],
  ['468952877', 'api/media/medianode.ts', 'getSimpleMediaNodePageList'],
  ['468952896', 'api/media/stream-proxy.ts', 'getStreamProxyById'],
  ['468952899', 'api/media/stream-proxy.ts', 'getStreamProxyByCondition'],
  ['468952902', 'api/media/stream-proxy.ts', 'getStreamProxyPageList'],
  ['468952907', 'api/media/push-proxy.ts', 'getPushProxyById'],
  ['468952910', 'api/media/push-proxy.ts', 'getPushProxyByCondition'],
  ['468952913', 'api/media/push-proxy.ts', 'getPushProxyPageList'],
  ['468965180', 'api/media/zlm-media.ts', 'checkZlmMediaOnline'],
  ['468965181', 'api/media/zlm-media.ts', 'getZlmMediaPlayerList'],
  ['468965183', 'api/media/zlm-media.ts', 'getZlmMediaPlayUrls'],
  ['468965205', 'api/media/zlm-media.ts', 'getZlmMediaSnapshotUrl'],
  ['468952848', 'api/system/dept.ts', 'getDeptList'],
  ['468952889', 'api/system/menu.ts', 'getMenuList'],
  ['468952829', 'api/system/role.ts', 'getRoleList'],
  ['468952821', 'api/system/user.ts', 'getUserList'],
  ['468952822', 'api/system/user.ts', 'getUserById'],
  ['552102476', 'api/device-event.ts', 'listDeviceEvents'],
  ['552102619', 'api/device-event.ts', 'getDeviceEvent'],
  ['552102655', 'api/device-event.ts', 'getDeviceEventTypes'],
];

describe('apifox shared contract TypeScript return declarations (#293)', () => {
  const contract = loadContract();
  const inspector = createTypeInspector();

  it('has zero schema type conflicts for all audited API client return types', () => {
    const conflicts: string[] = [];
    for (const [id, file, fn] of AUDITED_ENDPOINTS) {
      const op = contract.spec.operations[id];
      const r200 = op?.responses?.find((r) => Number(r.code) === 200);
      const schema = resolveSchema(contract.spec.definitions, r200?.schema);
      const dataSchema = schema?.properties?.code
        ? schema.properties.data
        : schema;
      const returnType = inspector.getExportedReturnType(file, fn);
      const issues = [
        ...new Set(inspector.findConflicts(returnType, dataSchema)),
      ];
      for (const issue of issues) {
        conflicts.push(`${id} ${file}::${fn} -> ${issue}`);
      }
    }
    expect(conflicts).toEqual([]);
  });

  it('declares unwrapped PlayUrls and camelCase MediaPlayer matching ZLM contract', () => {
    const playUrlsType = inspector.getExportedReturnType(
      'api/media/zlm-media.ts',
      'getZlmMediaPlayUrls',
    );
    const playUrlProps = new Set(
      (playUrlsType?.getProperties() ?? []).map((p) => p.name),
    );
    expect(playUrlProps.has('rtsp')).toBe(true);
    expect(playUrlProps.has('httpFlv')).toBe(true);
    expect(playUrlProps.has('code')).toBe(false);

    const playerType = inspector.getExportedReturnType(
      'api/media/zlm-media.ts',
      'getZlmMediaPlayerList',
    );
    const playerProps = new Set(
      (playerType?.getProperties() ?? []).map((p) => p.name),
    );
    expect(playerProps.has('localIp')).toBe(true);
    expect(playerProps.has('localPort')).toBe(true);
    expect(playerProps.has('peerIp')).toBe(true);
    expect(playerProps.has('peerPort')).toBe(true);
    expect(playerProps.has('typeId')).toBe(true);
  });
});
