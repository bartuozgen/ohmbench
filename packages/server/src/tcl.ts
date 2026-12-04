import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Files,inside } from './files.ts';

const literal = (s: string) => '[encoding convertfrom utf-8 [binary format H* {' + Buffer.from(s).toString('hex') + '}]]';
interface RcFile {path:string;text:string}
export class Tcl {
  private readonly rc: RcFile[] = [];
  private readonly vars: Record<string, string> = {};
  readonly paths: string[];
  constructor(private root: string, bundled: string, pdk?: string, private shell = 'tclsh', env = process.env) {
    const vars=this.vars;
    // Make the xschem configuration path available even when no user rc exists.
    const userConf=path.join(env.HOME || os.homedir(),'.xschem');
    for (const [k,v] of Object.entries(env)) {
      if (v && /^(HOME|PDK|PDK_ROOT|PDKPATH|XSCHEM_\w+|MODELS_\w+|\w+_MODELS)$/.test(k)) vars[k] = v;
    }
    if (pdk) vars.PDK = pdk;
    vars.USER_CONF_DIR = userConf;
    if (vars.PDK && !/^[\w-]+$/.test(vars.PDK)) throw Error('Invalid PDK name');
    const tech = vars.PDK_ROOT && vars.PDK && path.join(vars.PDK_ROOT, vars.PDK, 'libs.tech/xschem');
    if(tech && fs.existsSync(tech) && !inside(fs.realpathSync(vars.PDK_ROOT!),fs.realpathSync(tech))) throw Error('PDK library outside PDK_ROOT');
    const ref=tech && path.resolve(tech,'../../libs.ref');
    const cellLibraries=ref && fs.existsSync(ref) && fs.statSync(ref).isDirectory() ? fs.readdirSync(ref).flatMap(cell=>
      ['sym','sch'].map(kind=>path.join(ref,cell,kind,'xschem'))) : [];
    const roots = [tech,env.HOME && userConf];
    for (const dir of roots) {
      if(dir && fs.existsSync(path.join(dir,'xschemrc'))) this.rc.push(new Files(dir,[],dir===tech?vars.PDK_ROOT:undefined).read('xschemrc'));
    }
    const trusted = this.rc.length ? this.evaluate('set XSCHEM_LIBRARY_PATH',true) : '';
    if (fs.existsSync(path.join(root,'xschemrc'))) this.rc.push(new Files(root).read('xschemrc'));
    const configured = this.evaluate('set XSCHEM_LIBRARY_PATH',true);
    const dirs = [configured,vars.XSCHEM_LIBRARY_PATH].flatMap(s => (s || '').split(path.delimiter)).filter(Boolean);
    const system = (env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute)
      .map(dir=>path.join(dir,'xschem')).filter(file=>fs.existsSync(file) && fs.statSync(file).isFile())
      .map(file=>path.resolve(path.dirname(fs.realpathSync(file)),'../share/xschem/xschem_library'));
    const existing=(dirs:string[])=>dirs.filter(Boolean).map(d=>path.resolve(root,d))
      .filter(d=>fs.existsSync(d) && fs.statSync(d).isDirectory()).map(d=>fs.realpathSync(d));
    const allowed=existing([root,bundled,vars.PDK_ROOT ?? '',...system,...trusted.split(path.delimiter),...(vars.XSCHEM_LIBRARY_PATH ?? '').split(path.delimiter)]);
    this.paths=[...new Set(existing([...dirs,...(tech?[tech]:[]),...cellLibraries,bundled,...system]).filter(dir=>allowed.some(parent=>inside(parent,dir))))];
  }
  run(script:string, simulator='ngspice') { return this.evaluate(script,false,simulator); }
  private evaluate(script:string, collect:boolean,simulator='ngspice'):string {
    const code = [
      'set i [interp create -safe]',
      'proc safeFile {cmd args} {if {$cmd ni {join dirname exists normalize isdir isdirectory rootname tail}} {error "file operation denied"}; file $cmd {*}$args}',
      'interp alias $i file {} safeFile',
      `interp eval $i {proc sim_is_ngspice {} {return ${simulator==='ngspice'?1:0}}; proc sim_is_Xyce {} {return ${simulator==='xyce'?1:0}}; proc sim_is_xyce {} {sim_is_Xyce}}`,
      // Expressions with SPICE engineering suffixes can be evaluated by the simulator.
      'interp eval $i {proc ev {e} {if {[catch {expr $e} value]} {return "\\{$e\\}"}; return $value}; proc ev7 {e} {if {[catch {expr $e} value]} {return "\\{$e\\}"}; return [format %.7g $value]}}',
      'interp alias $i puts {} apply {{args} {return}}',
      'interp limit $i command -value 50000',
      'interp eval $i {set XSCHEM_LIBRARY_PATH {}; set XSCHEM_SHAREDIR {}; set XSCHEM_START_WINDOW 0; set rcfile {}}',
      'interp eval $i [list set env(PWD) '+literal(this.root)+']',
      'interp eval $i {rename info original_info; proc info {sub args} {if {$sub eq "script" && ![llength $args]} {return $::rcfile}; uplevel 1 [list original_info $sub {*}$args]}}',
      ...Object.entries(this.vars).flatMap(([k,v]) => ['interp eval $i [list set env('+k+') '+literal(v)+']', 'interp eval $i [list set '+k+' '+literal(v)+']']),
      'set paths {}',
      // Keep reading subsequent settings after an unsupported GUI command or source.
      'proc config {i filename content} {interp eval $i [list set rcfile $filename]; set cmd {}; foreach line [split $content "\\n"] {append cmd $line "\\n"; if {[info complete $cmd]} {catch {interp eval $i $cmd}; set cmd {}}}}',
      ...this.rc.flatMap(rc=>['config $i '+literal(rc.path)+' '+literal(rc.text),'lappend paths [interp eval $i {set XSCHEM_LIBRARY_PATH}]']),
      collect?'puts -nonewline [join [lreverse $paths] :]':
        'if {[catch {interp eval $i '+literal(script)+'} result]} {puts stderr $result; exit 1}; puts -nonewline $result'
    ].join('\n');
    const result = spawnSync(this.shell, [], { cwd:this.root,input:code,encoding:'utf8',timeout:1500,maxBuffer:1024*1024,env:{PATH:process.env.PATH,HOME:os.tmpdir()} });
    if ((result.error as NodeJS.ErrnoException)?.code==='ENOENT') return this.fallback(script,collect);
    if (result.error || result.status!==0) throw Error('Tcl evaluation failed: '+(result.error?.message ?? result.stderr.trim()));
    return result.stdout;
  }
  private fallback(script:string,collect:boolean) {
    const vars:Record<string,string>=Object.assign(Object.create(null),{XSCHEM_LIBRARY_PATH:''},this.vars);
    const expand=(s:string)=>s.replace(/\$env\((\w+)\)|\$\{(\w+)\}|\$(\w+)/g,(_,env,braced,key)=>vars[env ?? braced ?? key] ?? '');
    const paths:string[]=[];
    for(const rc of this.rc) {
      for(const line of rc.text.split('\n')) {
        const m=/^\s*(set|append)\s+(\w+)\s+(?:"([^"\[\]]*)"|\{([^{}]*)\}|([^\s;\[\]]+))\s*$/.exec(line);
        if(m) vars[m[2]!] = (m[1]==='append' ? vars[m[2]!] ?? '' : '') + expand(m[3] ?? m[4] ?? m[5]!);
      }
      paths.unshift(vars.XSCHEM_LIBRARY_PATH!);
    }
    if(collect) return paths.join(path.delimiter);
    const key=/^set (\w+)$/.exec(script)?.[1];
    if(key && Object.hasOwn(vars,key)) return vars[key]!;
    const subst=/^subst (?:"((?:\\.|[^"\\])*)"|\{([^{}]*)\})$/s.exec(script);
    if(subst) {
      const value=subst[2] ?? subst[1]!.replace(/\\(["\\$\[\]])/g,'$1');
      if(!/[\[\]]/.test(value)) return expand(value);
    }
    throw Error('tclsh required for this expression');
  }
}
