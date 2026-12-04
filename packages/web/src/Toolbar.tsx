import type {Command} from './commands';
import type {Mode} from './tools';

const groups=[
  [['Select','select','Esc','M3 2l11 10-6 .5-2.5 5z'],['Create Instance','place','i','M2 9h3l2-5 4 10 2-5h3'],['Wire','wire','w','M2 14h6V4h8 M1 13h2v2H1z M15 3h2v2h-2z'],['Wide wire','bus','W','M2 14h6V4h8 M3 16h7V6h6'],['Wire Name','label','l','M2 13h14M3 10V3h4M3 6h3m4 4V3h4l2 2-2 2h-4'],['Pin','pin','p','M2 5h7l5 4-5 4H2z M14 9h3'],['Text','text','n','M3 5V3h12v2M9 3v12m-3 0h6']],
  [['Stretch','move','m','M2 9h14m-4-4 4 4-4 4M2 5v8'],['Move','detach','M','M2 9h14M9 2v14M6 5l3-3 3 3M6 13l3 3 3-3M5 6 2 9l3 3m8-6 3 3-3 3'],['Copy','copy','c','M3 11V3h8m-5 3h9v9H6z'],['Rotate','rotate','r','M14 5a6 6 0 1 0 1 7M14 1v5H9'],['Properties','properties','q','M4 2h10v14H4z M6 6h6m-6 3h6m-6 3h4'],['Markup','pen','','M2 15l2-5 8-8 4 4-8 8z M10 4l4 4']],
  [['Fit schematic','fit','f','M6 2H2v4m10-4h4v4M2 12v4h4m10-4v4h-4M6 6h6v6H6z'],['Zoom to box','zoom','z','M2 2h9v9H2z M10 10l6 6'],['Check','check','x','M3 9l4 4 8-9']],
] as const satisfies ReadonlyArray<ReadonlyArray<readonly [Command,string,string,string]>>;
export function Toolbar({mode,launch}:{mode:Mode;launch(c:Command):void}){
  return <div className="cadtools" role="toolbar" aria-label="Schematic commands">{groups.map((group,i)=><div className="toolgroup" key={i}>{group.map(([c,id,key,icon])=>{
    const title=c+(key?' ('+key+')':'');
    return <button key={c} type="button" title={title} aria-label={title} data-testid={'tool-'+id}
      aria-pressed={mode===(id==='move'?'stretch':id==='detach'?'move':id)} onClick={()=>launch(c)}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true"><path d={icon}/></svg>
    </button>;
  })}</div>)}</div>;
}
