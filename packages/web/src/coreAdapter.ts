import {
  applyOps as applyCoreOps,
  type EditOp,
  type SchDocument,
  type SymbolResolver,
} from '@ohmbench/core';

export { symbolReference, parseSch, writeSch, loadSymbol, connect, netlist, parseRaw, parseAttrs, setAttr } from '@ohmbench/core';
export { expandBus, uniqueInstanceName, EditScript, quickCommand } from '@ohmbench/core';
export type * from '@ohmbench/core';

export function applyOps(doc: SchDocument, ops: EditOp[], resolveSymbol: SymbolResolver, fromPath: string) {
  const result = applyCoreOps(doc, ops, { resolveSymbol, fromPath, wireFollow: true });
  if (result.errors.length) throw new Error(result.errors.join('\n'));
  return result.doc;
}
