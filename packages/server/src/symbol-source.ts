import {spawnSync} from 'node:child_process';
import type {Files} from './files.ts';

export function symbolSource(files:Files,ref:string,from:string) {
  const generator=/^(.+\.tcl)\(([^\n]*)\)$/.exec(ref);
  if(!generator){
    const filename=ref.endsWith('.sym')?ref:ref+'.sym';
    const path=files.resolve(ref,from) ?? (filename===ref?null:files.resolve(filename,from)) ??
      (filename.includes('/')?null:files.resolve('devices/'+filename,from));
    return path?files.read(path):null;
  }
  const path=files.resolve(generator[1]!,from);
  if(!path)return null;
  const literal=(text:string)=>'[encoding convertfrom utf-8 [binary format H* {'+Buffer.from(text).toString('hex')+'}]]';
  const args=(generator[2]??'').trim().split(/\s+/).filter(Boolean);
  const input=[
    'set child [interp create -safe]',
    `proc emit {args} {
      set options {}
      if {[llength $args] > 1 && [lindex $args 0] eq "-nonewline"} {
        set options {-nonewline}
        set args [lrange $args 1 end]
      }
      set channel stdout
      if {[llength $args] == 2 && [lindex $args 0] in {stdout stderr}} {
        set channel [lindex $args 0]
        set args [lrange $args 1 end]
      }
      if {[llength $args] != 1} {error "unsupported output channel"}
      puts {*}$options $channel [lindex $args 0]
    }`,
    'interp alias $child puts {} emit',
    'interp limit $child command -value 50000',
    'interp eval $child [list set argv [list '+args.map(literal).join(' ')+']]',
    'interp eval $child [list set argc '+args.length+']',
    'if {[catch {interp eval $child '+literal(files.read(path).text)+'} reason]} {puts stderr $reason;exit 1}'
  ].join('\n');
  const result=spawnSync('tclsh',[],{input,encoding:'utf8',cwd:files.root,env:{PATH:process.env.PATH},timeout:1500,maxBuffer:1024*1024});
  if(result.error || result.status!==0)throw Error('Symbol generator failed: '+(result.error?.message??result.stderr.trim()));
  if(!/^K\s+\{/m.test(result.stdout))throw Error('Symbol generator emitted no definition');
  return {path,text:result.stdout};
}
