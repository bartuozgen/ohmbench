export {parseAttrs as attrs,setAttr as property} from './coreAdapter';
export const substitute=(text:string,props:Record<string,string>)=>text.replace(/@([\w:]+)/g,(all,key)=>props[key]??all);
