export const commands=[
 ['New schematic','Mod+N','File'],['Open file','Mod+O','File'],['Save','Mod+S','File'],['Close file','','File'],['Create symbol from pins','','File'],
 ['Undo','U','Edit'],['Redo','Mod+Shift+Z','Edit'],['Move','M','Edit'],['Copy','C','Edit'],['Paste','Mod+V','Edit'],['Duplicate','Mod+D','Edit'],['Delete','Delete','Edit'],['Rotate','R','Edit'],['Flip','Shift+R','Edit'],
 ['Select','Esc','View'],['Fit schematic','F','View'],['Compare old / new','B','View'],['Properties','Q','View'],['Descend','E','View'],['Return to parent','Shift+E','View'],
 ['Wire','W','Create'],['Insert symbol','I','Create'],['Markup','P','Create'],['Line','','Create'],['Box','','Create'],['Arc','','Create'],['Pin','','Create'],['Text','','Create'],
 ['Test environment','','Simulation'],['Simulate','','Simulation'],['Stop simulation','','Simulation'],['Generate netlist','','Simulation'],['Tools','','Simulation'],
 ['Assistant','','Window'],['Waveforms','','Window'],['Run log','','Window'],['Shortcuts','?','Help'],['Command palette','Mod+K','Help']
] as const;
export type Command=typeof commands[number][0];
export function shortcut(e:KeyboardEvent):Command|undefined {
 if(e.altKey||e.isComposing)return;
 const key=e.key.length===1?e.key.toUpperCase():e.key,mod=e.metaKey||e.ctrlKey;
 if(mod&&key==='Z'&&!e.shiftKey)return 'Undo';
 if(mod&&key==='C')return 'Copy';
 if(key==='Backspace')return 'Delete';
 const chord=(mod?'Mod+':'')+(e.shiftKey&&key!=='?'?'Shift+':'')+(key==='Escape'?'Esc':key);
 return commands.find(c=>c[1]===chord)?.[0];
}
