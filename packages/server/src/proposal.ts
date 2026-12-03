import type { EditOp } from '@ohmbench/core';

type Schema = {type?:string; properties?:Record<string,Schema>; required?:string[]; additionalProperties?:false|Schema; items?:Schema; enum?:unknown[]; anyOf?:Schema[]};
const string:Schema = {type:'string'}, number:Schema = {type:'number'}, ids:Schema={type:'array',items:string};
function object(properties:Record<string,Schema>, optional:string[]=[]):Schema {
  return {type:'object',properties,additionalProperties:false,required:Object.keys(properties).filter(k=>!optional.includes(k))};
}
function op(name:string, props:Record<string,Schema>, optional?:string[]) {
  return object({op:{type:'string',enum:[name]},...props},optional);
}
const validationSchema = object({message:string,ops:{type:'array',items:{anyOf:[
  op('set_prop',{instance:string,key:string,value:{anyOf:[string,{type:'null'}]}}),
  op('add_instance',{symbol:string,x:number,y:number,rot:{type:'integer',enum:[0,1,2,3]},flip:{type:'integer',enum:[0,1]},props:{type:'object',additionalProperties:string}},['rot','flip']),
  op('add_wire',{x1:number,y1:number,x2:number,y2:number,label:string},['label']),
  op('move',{ids,dx:number,dy:number}),op('delete',{ids}),op('add_text',{text:string,x:number,y:number,size:number},['size'])
]}}});
// Structured Outputs requires every declared property and a closed object at each level.
const variants = validationSchema.properties!.ops!.items!.anyOf!.map(schema=>{
  const fields={...schema.properties!};
  if(fields.props) fields.props=object({name:string});
  return object(fields);
});
export const outputSchema=object({message:string,ops:{type:'array',items:{anyOf:variants}}});
function valid(schema:Schema,v:unknown):boolean {
  if(schema.anyOf) return schema.anyOf.some(s=>valid(s,v));
  if(schema.enum) return schema.enum.includes(v);
  if(schema.type==='object') {
    if (!v || typeof v!=='object' || Array.isArray(v)) return false;
    if(schema.required?.some(k=>!Object.hasOwn(v,k))) return false;
    return Object.entries(v).every(([k,value])=>{
      if (['__proto__','prototype','constructor'].includes(k)) return false;
      const field = schema.properties && Object.hasOwn(schema.properties,k) ? schema.properties[k] : schema.additionalProperties;
      return !!field && valid(field,value);
    });
  }
  if(schema.type==='array') return Array.isArray(v) && v.length<=2000 && v.every(item=>valid(schema.items!,item));
  if(schema.type==='number') return typeof v==='number' && Number.isFinite(v);
  if(schema.type==='null') return v===null;
  return typeof v==='string';
}
export function proposal(raw:string):{message:string;ops:EditOp[]} {
  const result:unknown = JSON.parse(raw);
  if(!valid(validationSchema,result)) throw Error('Invalid schematic edit proposal');
  return result as {message:string;ops:EditOp[]};
}
export function messagePrefix(raw:string) {
  const match = /^\s*\{\s*"message"\s*:\s*"((?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*)/.exec(raw);
  return match ? JSON.parse('"'+match[1]+'"') as string : '';
}
