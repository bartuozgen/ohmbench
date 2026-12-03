import {applyEdits,type EditOp,type SchDocument,type SymbolResolver} from '@ohmbench/core';
export { parse as parseSch, write as writeSch, parseSymbol as loadSymbol, connect, netlist, parseRaw, parseAttrs, setAttr, instanceSymbols } from '@ohmbench/core';
export type * from '@ohmbench/core';
export function applyOps(doc:SchDocument, ops:EditOp[], resolveSymbol:SymbolResolver, fromPath:string) {
  return applyEdits(doc,ops,{resolveSymbol,fromPath,wireFollow:true}).doc;
}
