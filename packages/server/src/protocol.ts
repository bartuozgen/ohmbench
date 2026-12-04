import type { EditOp, Diagnostic, NetlistFormat } from '@ohmbench/core';
/** HTTP API, JSON, all under /api, every request carries the session token (header x-ohmbench-token). WebSocket at /ws?token=... */
export interface ApiRoutes {
  'GET /api/workspace': { res: { root: string; files: { path: string; kind: 'sch' | 'sym' | 'other'; mtime: number }[]; libraryPaths: string[]; pdk: string | null; pdks?: string[]; initialFile?: string } };
  'POST /api/workspace/pdk'?: { req: { pdk:string }; res: { pdk:string } };
  'GET /api/file?path=': { res: { path: string; text: string; mtime: number; revision?: string } };
  /** 409 when the disk timestamp or the supplied content revision differs */
  'PUT /api/file': { req: { path: string; text: string; baseMtime: number | null; baseRevision?: string }; res: { mtime: number; revision?: string } };
  'GET /api/symbol?ref=&from=': { res: { path: string; text: string } };
  'GET /api/symbols': { res: { library: string; refs: string[] }[] };
  'POST /api/netlist': { req: { path: string; text?: string; format: NetlistFormat; lvs?: boolean }; res: { text: string; file: string; diagnostics: Diagnostic[] } };
  'POST /api/simulate': { req: { path: string; text?: string; simulator?: 'ngspice' | 'xyce'; confirmHash?: string }; res: { runId: string } };
  'POST /api/simulate/:runId/stop': { res: { ok: true } };
  /** raw file bytes; parsed in the browser by core parseRaw */
  'GET /api/simulate/:runId/raw': { res: ArrayBuffer };
  'GET /api/simulate/:runId/op': { res: { devices: Record<string, Record<string, number>>; nodes: Record<string, number> } };
  'GET /api/tools': { res: { id: string; label: string; available: boolean; path: string | null; actions: string[] }[] };
  'POST /api/tools/:id/:action': { req: { path?: string; runId?: string; extracted?: string; setup?: string; confirmHash?: string }; res: { jobId: string } };
  'GET /api/assistant/account': { res: { available: boolean; signedIn: boolean; email: string | null; plan: string | null; usedPercent: number | null; resetsAt: number | null; error: string | null } };
  'POST /api/assistant/login': { req: { method: 'browser' | 'device' }; res: { authUrl?: string; verificationUrl?: string; userCode?: string } };
  'POST /api/assistant/message': { req: { path: string; text: string; schematic: string; selection: string[]; runId?: string; careful?: boolean }; res: { turnId: string } };
  'POST /api/assistant/stop': { res: { ok: true } };
}
export type WsEvent =
  | { type: 'sim.log'; runId: string; line: string }
  | { type: 'sim.done'; runId: string; exitCode: number; raws: string[]; measures: Record<string, number>; error?: string; warning?: string }
  | { type: 'tool.log'; jobId: string; line: string }
  | { type: 'tool.done'; jobId: string; exitCode: number; summary: string }
  | { type: 'assistant.delta'; turnId: string; text: string }
  /** A command of the answer has run; ops holds all edits of the turn so far */
  | { type: 'assistant.edit'; turnId: string; command: string; error?: string; ops: EditOp[] }
  | { type: 'assistant.done'; turnId: string; ops: EditOp[]; simulate?: boolean; error?: string }
  | { type: 'assistant.account' }
  | { type: 'file.changed'; path: string; mtime: number }
  /** Commands arriving on the local Tcl-style command port, applied by the open editor */
  | { type: 'remote.command'; id: string; command: string[] };
