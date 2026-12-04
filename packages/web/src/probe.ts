export function devicePoints(devices:Record<string,Record<string,number>>,names:string[]) {
  const direct=new Map<string,Record<string,number>>();
  const children=new Map<string,Record<string,number>|null>();
  for(const [name,point] of Object.entries(devices)){
    const id=name.toLowerCase();
    direct.set(id,point);
    const hierarchy=id.split('.');
    if(hierarchy.length>2){
      const parent=hierarchy[1]!;
      children.set(parent,children.has(parent)?null:point);
    }
  }
  const result:Record<string,Record<string,number>>=Object.create(null);
  for(const name of names){
    const key=name.toLowerCase();
    const point=direct.get(key)??children.get(children.has(key)?key:'x'+key);
    if(point)result[key]=point;
  }
  return result;
}
