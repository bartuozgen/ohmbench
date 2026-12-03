/** Shared contracts. Change these only together with docs/PLAN.md. */

/** Attribute block text exactly as stored between the outer braces, with file escapes kept. */
export type RawProps = string;

/** `raw` is the exact source text of a record. The writer emits it verbatim while `dirty` is not true. */
interface RecordBase { id: string; raw?: string; dirty?: boolean; }

export interface HeaderRecord extends RecordBase { kind: 'header'; tag: 'v' | 'G' | 'K' | 'V' | 'S' | 'E' | 'F'; text: RawProps; }
export interface WireRecord extends RecordBase { kind: 'wire'; x1: number; y1: number; x2: number; y2: number; props: RawProps; }
export interface InstanceRecord extends RecordBase { kind: 'instance'; symbol: string; x: number; y: number; rot: 0 | 1 | 2 | 3; flip: 0 | 1; props: RawProps; }
export interface TextRecord extends RecordBase { kind: 'text'; text: string; x: number; y: number; rot: 0 | 1 | 2 | 3; flip: 0 | 1; hsize: number; vsize: number; props: RawProps; }
export interface LineRecord extends RecordBase { kind: 'line'; layer: number; x1: number; y1: number; x2: number; y2: number; props: RawProps; }
export interface BoxRecord extends RecordBase { kind: 'box'; layer: number; x1: number; y1: number; x2: number; y2: number; props: RawProps; }
export interface PolyRecord extends RecordBase { kind: 'poly'; layer: number; points: [number, number][]; props: RawProps; }
export interface ArcRecord extends RecordBase { kind: 'arc'; layer: number; x: number; y: number; r: number; start: number; sweep: number; props: RawProps; }
/** Embedded symbol ("[" ... "]") or any record we do not understand. Always round-trips verbatim. */
export interface EmbeddedRecord extends RecordBase { kind: 'embedded'; records: SchRecord[]; }
export interface UnknownRecord extends RecordBase { kind: 'unknown'; raw: string; }

export type SchRecord = HeaderRecord | WireRecord | InstanceRecord | TextRecord | LineRecord | BoxRecord | PolyRecord | ArcRecord | EmbeddedRecord | UnknownRecord;
export interface SchDocument { records: SchRecord[]; trailing: string; }

export interface Pin { name: string; dir: 'in' | 'out' | 'inout'; x: number; y: number; index: number; attrs: Record<string, string>; }
export interface SymbolDef { ref: string; path: string; doc: SchDocument; type: string; attrs: Record<string, string>; template: Record<string, string>; pins: Pin[]; }

/** Returns the parsed symbol for a reference such as "devices/res.sym" as seen from `fromPath`; null when missing. */
export type SymbolResolver = (ref: string, fromPath: string) => SymbolDef | null;
export type SchematicResolver = (ref: string, fromPath: string) => { path: string; doc: SchDocument } | null;

export interface Diagnostic { severity: 'error' | 'warning' | 'info'; code: string; message: string; recordIds: string[]; path?: string; }

export interface Net { name: string; auto: boolean; wireIds: string[]; pins: { instanceId: string; pin: string }[]; }
export interface Connectivity { nets: Net[]; netOfPin(instanceId: string, pin: string): string | undefined; netOfWire(wireId: string): string | undefined; junctions: [number, number][]; diagnostics: Diagnostic[]; }

export type NetlistFormat = 'spice' | 'spectre' | 'verilog' | 'vhdl' | 'tedax';
export interface NetlistOptions { format: NetlistFormat; lvs?: boolean; topName: string; topPath: string; evalTcl?: (script: string) => string; }
export interface NetlistResult { text: string; diagnostics: Diagnostic[]; }

/** Edits are the only way to change a document, for the editor UI and for the assistant alike. */
export type EditOp =
  | { op: 'set_prop'; instance: string; key: string; value: string | null }
  | { op: 'add_instance'; symbol: string; x: number; y: number; rot?: 0 | 1 | 2 | 3; flip?: 0 | 1; props: Record<string, string> }
  | { op: 'add_wire'; x1: number; y1: number; x2: number; y2: number; label?: string }
  | { op: 'move'; ids: string[]; dx: number; dy: number }
  | { op: 'delete'; ids: string[] }
  | { op: 'add_text'; text: string; x: number; y: number; size?: number };

export interface WaveVariable { name: string; unit: string; }
export interface WaveDataset { title: string; plot: string; complex: boolean; variables: WaveVariable[]; /** one array per variable */ real: Float64Array[]; imag?: Float64Array[]; points: number; }
