import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The workspace root declares TypeScript for the CLI.
const ts = createRequire(
  new URL('../../../../../package.json', import.meta.url),
)('typescript');
const app = fileURLToPath(new URL('../../../', import.meta.url));
const F = ts.TypeFlags;
const opaque =
  F.Any | F.Unknown | F.TypeParameter | F.Conditional | F.IndexedAccess;

// Compare the live deserialized value to the actual exported TS return type.
// This intentionally reports primitive kinds, literals and required properties,
// not every possible TypeScript assignability rule.
export function returnTypes() {
  const config = resolve(app, 'tsconfig.json');
  const raw = ts.readConfigFile(config, (file) => ts.sys.readFile(file));
  assert.ok(!raw.error, 'Unreadable app tsconfig');
  const options = ts.parseJsonConfigFileContent(
    raw.config,
    ts.sys,
    app,
    undefined,
    config,
  );
  assert.equal(options.errors.length, 0, 'Invalid app tsconfig');
  const checker = ts.createProgram(options.fileNames, options.options);
  const types = checker.getTypeChecker();

  function awaited(type) {
    const signature = type.getCallSignatures()[0];
    return signature && types.getAwaitedType(signature.getReturnType());
  }

  function resolveReturn(row) {
    const file = checker.getSourceFile(resolve(app, 'src', row.file));
    const [name, key] = row.fn.split('.');
    const mod = types.getSymbolAtLocation(file);
    const exported = types.getExportsOfModule(mod).find((s) => s.name === name);
    if (!exported) return undefined;
    let type = types.getTypeOfSymbolAtLocation(exported, file);
    if (key) {
      const field = (awaited(type) ?? type).getProperty(key);
      if (!field) return undefined;
      type = types.getTypeOfSymbolAtLocation(field, file);
    }
    return awaited(type);
  }

  function compare(type, value, field) {
    const flags = type.flags;
    if (flags & (opaque | F.Void)) return [];
    if (type.isUnion()) {
      const alternatives = type.types.map((t) => compare(t, value, field));
      if (alternatives.some((x) => x.length === 0)) return [];
      return [`${field}:union`];
    }
    if (type.isIntersection())
      return type.types.flatMap((t) => compare(t, value, field));
    if (type.isLiteral())
      return value === type.value ? [] : [`${field}:literal`];
    if (flags & F.BooleanLiteral)
      return value === (type.intrinsicName === 'true')
        ? []
        : [`${field}:boolean-literal`];
    if (flags & F.Undefined)
      return value === undefined ? [] : [`${field}:undefined`];
    if (flags & F.Null) return value === null ? [] : [`${field}:null`];
    if (flags & F.StringLike)
      return typeof value === 'string' ? [] : [`${field}:string`];
    if (flags & F.BooleanLike)
      return typeof value === 'boolean' ? [] : [`${field}:boolean`];
    if (flags & F.NumberLike)
      return typeof value === 'number' ? [] : [`${field}:number`];
    if (flags & F.Object) {
      const array = types.isArrayType(type) || types.isTupleType(type);
      if (array !== Array.isArray(value))
        return [field + (array ? ':array' : ':object')];
      if (array) {
        const item = type.getNumberIndexType();
        return item ? value.flatMap((v) => compare(item, v, `${field}[]`)) : [];
      }
      if (!value || typeof value !== 'object') return [`${field}:object`];
      const issues = [];
      for (const prop of type.getProperties()) {
        const name = prop.name;
        if (Object.hasOwn(value, name)) {
          issues.push(
            ...compare(
              types.getTypeOfSymbol(prop),
              value[name],
              `${field}.${name}`,
            ),
          );
        } else {
          if (!(prop.flags & ts.SymbolFlags.Optional))
            issues.push(`${field}.${name}:missing`);
        }
      }
      return issues;
    }
    return [];
  }

  // Only a contradiction between explicit JSON Schema and TS kinds qualifies
  // here. A sparse example or absent schema field is a separate observation.
  function conflicts(type, schema, field = 'return') {
    if (!schema || type.flags & (opaque | F.Void)) return [];
    if (type.isUnion()) {
      const alternatives = type.types.filter((t) => !(t.flags & F.Undefined));
      if (alternatives.length === 1)
        return conflicts(alternatives[0], schema, field);
      if (
        alternatives.length > 0 &&
        alternatives.every((t) =>
          conflicts(t, schema, field).some((i) => i.startsWith(`${field}:`)),
        )
      ) {
        return [
          `${field}:schema-${schema.type}-vs-${types.typeToString(type)}`,
        ];
      }
      return [];
    }
    const flags = type.flags;
    let kind;
    if (flags & F.StringLike) kind = 'string';
    if (flags & F.NumberLike) kind = 'number';
    if (flags & F.BooleanLike) kind = 'boolean';
    if (flags & F.Null) kind = 'null';
    if (flags & F.Object)
      kind =
        types.isArrayType(type) || types.isTupleType(type) ? 'array' : 'object';
    const accepted = [schema.type].flat().filter(Boolean);
    if (schema.nullable) accepted.push('null');
    if (
      kind &&
      accepted.length > 0 &&
      !accepted.includes(kind) &&
      !(kind === 'number' && accepted.includes('integer'))
    ) {
      return [`${field}:schema-${schema.type}-vs-${kind}`];
    }
    if (kind === 'array' && schema.items && type.getNumberIndexType())
      return conflicts(type.getNumberIndexType(), schema.items, `${field}[]`);
    if (kind !== 'object' || !schema.properties) return [];
    return type
      .getProperties()
      .flatMap((prop) =>
        conflicts(
          types.getTypeOfSymbol(prop),
          schema.properties[prop.name],
          `${field}.${prop.name}`,
        ),
      );
  }
  return (row, result) => {
    if (row.file.endsWith('.vue') || row.kind !== 'json' || result.rejected)
      return undefined;
    const type = resolveReturn(row);
    assert.ok(type, `No TypeScript export ${row.fn}`);
    const name = types.typeToString(type);
    if (type.flags & (opaque | F.Void)) return { name, checked: false };
    const issues = [...new Set(compare(type, result.value, 'return'))];
    const descriptor = row.endpoint.responses.find(
      (r) => Number(r.code) === row.response.status,
    );
    const schema = descriptor?.jsonSchema;
    const data = Object.hasOwn(row.response.body ?? {}, 'code')
      ? schema?.properties?.data
      : schema;
    const adapted = [
      'getRegionRulesCapability',
      'getReplayLocator',
      'refreshTokenApi',
    ].includes(row.fn);
    const direct = adapted ? [] : conflicts(type, data);
    return { name, checked: true, issues, direct };
  };
}
