export const commands=[
 ['New schematic','Ctrl/⌘+n','File'],['Open file','Ctrl/⌘+o','File'],['Save','Ctrl/⌘+s','File'],['Close file','','File'],['Library Manager','','File'],['Create symbol from pins','','File'],
 ['Undo','u / ⌘+z','Edit'],['Redo','U / ⌘+Shift+z','Edit'],['Stretch','m','Edit'],['Move','M','Edit'],['Copy','c','Edit'],['Paste','Ctrl/⌘+v','Edit'],['Delete','Delete / Backspace','Edit'],
 ['Rotate','r','Edit'],['Flip sideways','R','Edit'],['Flip upside down','Ctrl+r','Edit'],['Properties','q','Edit'],['Select all','Ctrl/⌘+a','Edit'],['Deselect all','Ctrl/⌘+d','Edit'],
 ['Select','Esc','View'],['Fit schematic','f','View'],['Zoom to box','z','View'],['Zoom out x2','Z / [','View'],['Zoom in x2','Ctrl+z / ]','View'],
 ['Compare old / new','b','View'],['Descend','e','View'],['Return to parent','Ctrl+e','View'],['Highlight net','9','View'],['Clear highlights','0','View'],
 ['Create Instance','i','Create'],['Wire','w','Create'],['Wide wire','W','Create'],['Wire Name','l','Create'],['Pin','p','Create'],['Text','n','Create'],
 ['Markup','','Create'],['Line','','Create'],['Box','','Create'],['Arc','','Create'],
 ['Check','x','Check'],['Check and save','X','Check'],
 ['Test environment','','Simulation'],['Simulate','','Simulation'],['Stop simulation','','Simulation'],['Generate netlist','','Simulation'],['Tools','','Simulation'],
 ['Editor Options','','Options'],['Command Options','F3','Options'],
 ['Assistant','','Window'],['Navigator','','Window'],['Simulation dock','','Window'],['Waveforms','','Window'],['Run log','','Window'],
 ['Shortcuts','?','Help'],['Command palette','Ctrl/⌘+k','Help'],['Repeat','Space / Enter','Help'],
 ['Pan left','←','View'],['Pan right','→','View'],['Pan up','↑','View'],['Pan down','↓','View']
] as const;
export type Command=typeof commands[number][0];

const plain:Record<string,Command>={
  i:'Create Instance',w:'Wire',W:'Wide wire',l:'Wire Name',p:'Pin',n:'Text',c:'Copy',m:'Stretch',M:'Move',r:'Rotate',R:'Flip sideways',q:'Properties',
  Delete:'Delete',Backspace:'Delete',u:'Undo',U:'Redo',f:'Fit schematic',z:'Zoom to box',Z:'Zoom out x2',']':'Zoom in x2','[':'Zoom out x2',
  ArrowLeft:'Pan left',ArrowRight:'Pan right',ArrowUp:'Pan up',ArrowDown:'Pan down',e:'Descend',x:'Check',X:'Check and save',
  '9':'Highlight net','0':'Clear highlights',F3:'Command Options',' ':'Repeat',Enter:'Repeat','?':'Shortcuts',Escape:'Select',b:'Compare old / new',B:'Compare old / new',
};
const either:Record<string,Command>={s:'Save',a:'Select all',d:'Deselect all',k:'Command palette',n:'New schematic',o:'Open file',v:'Paste'};
const control:Record<string,Command>={r:'Flip upside down',e:'Return to parent',z:'Zoom in x2'};
type Key=Pick<KeyboardEvent,'key'|'altKey'|'ctrlKey'|'metaKey'|'shiftKey'|'isComposing'>;
export function shortcut(e:Key):Command|undefined {
  if(e.altKey||e.isComposing||(e.ctrlKey&&e.metaKey))return;
  if(!e.ctrlKey&&!e.metaKey)return plain[e.shiftKey&&e.key.length===1?e.key.toUpperCase():e.key];
  const key=e.key.toLowerCase();
  if(e.metaKey&&key==='z')return e.shiftKey?'Redo':'Undo';
  if(!e.shiftKey)return either[key]??(e.ctrlKey?control[key]:undefined);
}
