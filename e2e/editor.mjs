import test from 'node:test';
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {access,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {workspace} from './workspace.mjs';

async function launchBrowser(){
  const args=['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
  if(process.env.CHROMIUM_PATH)return chromium.launch({executablePath:process.env.CHROMIUM_PATH,args});
  try{
    return await chromium.launch({args});
  }catch(error){
    if(!String(error).includes("Executable doesn't exist"))throw error;
  }
  try{
    return await chromium.launch({channel:'chrome',args});
  }catch(error){
    if(!String(error).includes('is not found'))throw error;
    for(const directory of (process.env.PATH??'').split(path.delimiter).filter(Boolean)){
      for(const name of ['chromium','chromium-browser']){
        const executablePath=path.join(directory,name);
        const available=await access(executablePath,constants.X_OK).then(()=>true,()=>false);
        if(available)return chromium.launch({executablePath,args});
      }
    }
    throw error;
  }
}

test('edit, simulate and review a proposal in both skins', {timeout:90000},async t=>{
  const {url,root}=await workspace(t);
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
  let releaseAccount;
  const accountGate=new Promise(resolve=>{releaseAccount=resolve;});
  await page.route('**/api/assistant/account',async route=>{await accountGate;await route.continue();});
  const visit=page.waitForResponse(r=>r.url().includes('/api/symbol?ref=devices%2Fres.sym')&&r.ok());
  await page.goto(url.href);
  const account=page.locator('.accountmeta');
  try{
    await account.filter({hasText:/^Loading account…$/}).waitFor();
    assert.equal(await account.filter({hasText:/^Account unavailable$/}).count(),0);
  }finally{
    releaseAccount();
  }
  await account.filter({hasText:/^test$/}).waitFor();
  await visit;
  const selectedKit=page.waitForResponse(r=>r.url().includes('/api/workspace/pdk')&&r.ok());
  await page.getByLabel('Process design kit').selectOption('test-kit');
  await selectedKit;
  const canvas=page.getByTestId('schematic-canvas');
  const click=async(x,y,double=false)=>{
    const pt=await page.evaluate(([x,y])=>window.__ohmbench.worldToScreen(x,y),[x,y]);
    if(double)await page.mouse.dblclick(pt.x,pt.y);
    else await page.mouse.click(pt.x,pt.y);
  };
  const prop=async(name,value)=>page.waitForFunction(([name,value])=>window.__ohmbench.getDoc().records.some(r=>
    r.kind==='instance'&&r.props.includes('name='+name)&&r.props.includes('value='+value)),[name,value]);
  await prop('R1','10k');
  await page.waitForFunction(()=>{
    const canvas=document.querySelector('[data-testid="schematic-canvas"]');
    const point=window.__ohmbench.worldToScreen(120,40),rect=canvas.getBoundingClientRect();
    const dpr=canvas.width/rect.width;
    const pixels=canvas.getContext('2d').getImageData((point.x-rect.x)*dpr-6,(point.y-rect.y)*dpr-6,12,12).data;
    return pixels.some((value,i)=>i%4===3&&value>0);
  });
  for(const skin of ['a','b']){
    await page.keyboard.press('F3');
    await page.getByTestId('skin-'+skin).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('workbench').getAttribute('data-skin'),skin);
  }
  await page.getByTestId('tool-place').click();
  await page.getByRole('button',{name:'devices/res.sym',exact:true}).click();
  await page.getByRole('button',{name:'Place symbol'}).click();
  await click(340,120);
  await prop('R2','1k');
  await page.keyboard.press('Escape');
  await page.getByTestId('tool-wire').click();
  for(const [x,y] of [[340,90],[340,-40],[0,-40],[0,40]])await click(x,y);
  await click(340,150);
  await click(260,150,true);
  await page.keyboard.press('Escape');
  await click(340,120);
  await page.waitForFunction(()=>window.__ohmbench.getSelection().length===1);
  await click(340,120,true);
  const properties=page.getByRole('dialog',{name:'Edit Object Properties'});
  await properties.getByRole('textbox',{name:'value',exact:true}).fill('12k');
  await properties.getByRole('textbox',{name:'value',exact:true}).press('Enter');
  await prop('R2','12k');
  await page.keyboard.press('u');
  await prop('R2','1k');
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.ok());
  await page.getByTestId('save').click();
  await saved;
  const file=await readFile(path.join(root,'rc_lowpass.sch'),'utf8');
  assert.match(file,/name=R2/);
  assert.match(file,/N 340 150 260 150|N 260 150 340 150/);
  assert.match(file,/N 0 -40 0 (40|90)|N 0 40 0 -40/);
  const simulate=async()=>{
    await page.getByTestId('simulate').click();
    await page.getByLabel('Waveform dataset').waitFor();
    await page.getByRole('tab',{name:'Waveforms',exact:true}).click();
    await page.locator('.readout').filter({hasText:/v\(out\)/i}).waitFor();
    assert.equal(await page.getByLabel('AC representation').inputValue(),'dB');
  };
  await simulate();
  // Plain value changes are done in the browser; anything else goes to the assistant.
  for(const [request,value] of [['R1 15k','15k'],['Please raise R1 a bit','22k'],['R1 10k','10k']]){
    await page.getByTestId('chat-input').fill(request);
    await page.getByTestId('chat-input').press('Enter');
    await page.waitForFunction(value=>window.__ohmbench.getDoc().records.some(r=>r.kind==='instance'&&/name=R1\b/.test(r.props)&&r.props.includes('value='+value)),value);
  }
  await page.getByTestId('review-edits').check();
  for(const decision of ['Discard','Accept']){
    await page.getByTestId('chat-input').fill('Please raise R1 a bit');
    await page.getByTestId('send-message').click();
    await page.getByTestId('proposal').getByText('1 edit · Compare with B',{exact:true}).waitFor();
    await page.getByTestId('proposal').getByRole('button',{name:decision}).click();
    await prop('R1',decision==='Accept'?'22k':'10k');
  }
  await page.getByTitle('common_source.sch',{exact:true}).click();
  await prop('RD','20k');
  await simulate();
  await click(380,180);
  await page.locator('.insp').filter({hasText:/saturation \(est\.\)/}).waitFor();
  assert.match(await page.locator('.insp').innerText(),/µA/);
  assert.deepEqual(errors,[]);
});

test('plots AC sweeps from both amplifier examples', {timeout:60000},async t=>{
  const {url}=await workspace(t);
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(url.href);
  for(const [file,signal,gain] of [['two_stage_ota.sch','v(out)','44.39'],['diff_pair_tb.sch','v(left)','9.066']]){
    await page.getByTitle(file,{exact:true}).click();
    await page.locator('.vhead .meta').and(page.getByText(file,{exact:true})).waitFor();
    const raw=page.waitForResponse(r=>/\/api\/simulate\/[^/]+\/raw$/.test(new URL(r.url()).pathname)&&r.ok());
    await page.getByTestId('simulate').click();
    const bytes=await (await raw).body();
    assert.match(bytes.toString('ascii',0,200),/No\. Points:\s*161\b/);
    await page.getByRole('tab',{name:'Waveforms',exact:true}).click();
    await page.getByLabel('Add waveform').selectOption(signal);
    await page.getByRole('group',{name:'Trace legend'}).getByTitle('Remove '+signal).waitFor();
    await page.locator('.outs button').filter({has:page.getByText('gain',{exact:true})}).getByText(gain,{exact:true}).waitFor();
  }
});

test('keeps drafts through history, hierarchy, and competing disk saves', {timeout:60000}, async t=>{
  const {url,root}=await workspace(t);
  const top=path.join(root,'rc_lowpass.sch');
  const original=(await readFile(top,'utf8'))+'\nC {child.sym} 0 0 0 0 {name=X1}\n';
  await writeFile(top,original);
  await writeFile(path.join(root,'child.sch'),'v {}\n');
  await writeFile(path.join(root,'child.sym'),'K {type=subcircuit format="@name @symname"}\n');
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const first=await browser.newPage(),second=await browser.newPage();
  await Promise.all([first.goto(url.href),second.goto(url.href)]);
  const activeFile=(page,name)=>page.locator('.vhead .meta').and(page.getByText(name,{exact:true}));
  await Promise.all([first,second].map(page=>activeFile(page,'rc_lowpass.sch').waitFor()));
  async function editResistor(page,value){
    await page.getByTestId('properties-tab').click();
    await page.getByLabel('Inspect device').selectOption({label:'R1'});
    const field=page.getByRole('textbox',{name:'value',exact:true});
    await field.fill(value);
    await field.press('Tab');
  }
  async function save(page,status){
    const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/file');
    await page.getByTestId('save').click();
    assert.equal((await saved).status(),status);
  }
  await editResistor(first,'11k');
  await first.getByRole('button',{name:'↳ X1 child'}).click();
  await activeFile(first,'child.sch').waitFor();
  await first.getByRole('button',{name:'↑ Parent',exact:true}).click();
  await activeFile(first,'rc_lowpass.sch').waitFor();
  await save(first,200);
  await first.getByTestId('schematic-canvas').focus();
  await first.keyboard.press('u');
  await first.waitForFunction(()=>window.__ohmbench.getDoc().records.some(r=>
    r.kind==='instance'&&r.props.includes('name=R1')&&r.props.includes('value=10k')));
  assert.match(await readFile(top,'utf8'),/value=11k/);
  const discard=first.waitForEvent('dialog');
  const closing=first.getByRole('button',{name:'Close rc_lowpass.sch',exact:true}).click();
  await (await discard).dismiss();
  await closing;
  assert.equal(await first.getByTestId('save').isEnabled(),true);

  await editResistor(second,'12k');
  await save(second,409);
  const conflict=second.getByRole('dialog',{name:'File changed on disk'});
  await conflict.waitFor();
  const external=(await readFile(top,'utf8')).replace('value=11k','value=13k');
  await writeFile(top,external);
  const attempted=second.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/file');
  await conflict.getByRole('button',{name:'Overwrite'}).click();
  assert.equal((await attempted).status(),409);
  assert.equal(await readFile(top,'utf8'),external);
  await conflict.getByRole('button',{name:'Keep editing'}).click();
  assert.equal(await second.getByRole('textbox',{name:'value',exact:true}).inputValue(),'12k');
});

test('draws constant traces and a marker for a one-point dataset', {timeout:60000},async t=>{
  const {url}=await workspace(t);
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const dataset=(name,points)=>`Title: Waveform rendering
Plotname: ${name}
Flags: real
No. Variables: 2
No. Points: ${points.length}
Variables:
0 time time
1 v(out) voltage
Values:
${points.map((x,i)=>i+' '+x+' 0.5').join('\n')}
`;
  await page.route('**/api/simulate/*/raw',route=>route.fulfill({
    contentType:'application/octet-stream',
    body:dataset('Constant trace',[0,.001,.002])+dataset('Single point',[.001])
  }));
  await page.goto(url.href);
  await page.getByTestId('simulate').click();
  const select=page.getByLabel('Waveform dataset');
  await select.waitFor();
  for(const [index,single] of [[0,false],[1,true]]){
    await select.selectOption(String(index));
    await page.waitForFunction(single=>{
      const canvas=document.querySelector('[data-testid="waveform-canvas"]');
      const {width,height}=canvas,scale=width/canvas.clientWidth;
      const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data;
      let left=width,right=-1,top=height,bottom=-1;
      for(let i=0;i<pixels.length;i+=4){
        const [red,green,blue,alpha]=pixels.subarray(i,i+4);
        if(green<=red+30||green<=blue+20||alpha===0)continue;
        const x=i/4%width,y=Math.floor(i/4/width);
        left=Math.min(left,x);right=Math.max(right,x);
        top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      const span=(right-left)/scale,thickness=(bottom-top)/scale;
      if(single)return span>=3&&span<=6&&thickness>=3&&thickness<=6&&left>width/3&&right<width*2/3;
      return span>width/scale/2&&thickness<=2;
    },single);
  }
});

test('draws, checks, saves and simulates an RC low-pass from an empty cell', {timeout:90000},async t=>{
  const {url,root}=await workspace(t);
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(url.href);
  await page.getByTitle('rc_lowpass.sch',{exact:true}).waitFor();
  const canvas=page.getByTestId('schematic-canvas');
  const key=(name)=>page.keyboard.press(name);
  const world=(x,y)=>page.evaluate(([x,y])=>window.__ohmbench.worldToScreen(x,y),[x,y]);
  const click=async(x,y)=>{
    const p=await world(x,y);
    await page.mouse.click(p.x,p.y);
  };
  const command=async(name)=>{
    await key('Control+k');
    const palette=page.getByRole('dialog',{name:'Command palette'});
    await palette.getByRole('textbox',{name:'Search'}).fill(name);
    await palette.getByRole('button',{name,exact:false}).first().click();
  };
  await command('New schematic');
  const newCell=page.getByRole('dialog',{name:'New schematic'});
  await newCell.getByRole('textbox',{name:'Workspace file name'}).fill('drawn_rc');
  await key('Enter');
  await page.locator('.vhead .meta').getByText('drawn_rc.sch',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Assistant',exact:true}).first().click();
  assert.ok((await canvas.boundingBox()).width>=1440*.6);
  await canvas.focus();
  async function instance(ref,x,y,value,rotate=false){
    await key('i');
    const form=page.getByRole('dialog',{name:'Create Instance'});
    await form.getByRole('textbox',{name:'Search cells'}).fill(ref);
    await form.getByRole('button',{name:ref,exact:true}).click();
    if(rotate)await form.getByRole('button',{name:'Rotate',exact:true}).click();
    await form.getByRole('textbox',{name:'value',exact:true}).fill(value);
    await key('Enter');
    await form.waitFor({state:'hidden'});
    await click(x,y);
    await key('Escape');
  }
  await instance('devices/vsource.sym',-160,50,'dc 0 ac 1');
  await instance('devices/res.sym',0,-50,'10k',true);
  await instance('devices/capa.sym',160,50,'1n');
  await key('w');
  for(const points of [
    [[-160,20],[-160,-50],[-30,-50]],
    [[30,-50],[160,-50],[160,20]],
    [[-160,80],[-160,140],[160,140],[160,80]]
  ])for(const p of points)await click(...p);
  await key('Escape');
  await key('l');
  const names=page.getByRole('dialog',{name:'Create Wire Name'});
  await names.getByRole('textbox',{name:'Names'}).fill('in out 0');
  await key('Enter');
  await names.waitFor({state:'hidden'});
  for(const p of [[-90,-50],[80,-50],[0,140]])await click(...p);
  await key('Escape');
  await click(0,-50);
  await key('q');
  const properties=page.getByRole('dialog',{name:'Edit Object Properties'});
  await properties.getByRole('textbox',{name:'value',exact:true}).fill('12k');
  await key('Enter');
  await key('Control+d');
  await command('Test environment');
  await page.getByLabel('Enable ac').check();
  await page.getByRole('textbox',{name:'ac value'}).fill('dec 20 10 10Meg');
  await page.getByRole('textbox',{name:'ac value'}).press('Enter');
  await command('Test environment');
  await key('x');
  await page.getByText('Check passed',{exact:true}).last().waitFor();
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.ok());
  await key('Shift+x');
  await saved;
  const savedText=await readFile(path.join(root,'drawn_rc.sch'),'utf8');
  assert.match(savedText,/name=R1 value=12k/);
  const generated=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/netlist'&&r.ok());
  await command('Generate netlist');
  const {text:deck}=await (await generated).json();
  const devices=deck.split('\n').filter(line=>/^[VRC]1\s/i.test(line)).map(line=>line.trim().replace(/\s+/g,' '));
  assert.deepEqual(devices,['V1 in 0 dc 0 ac 1','R1 out in 12k','C1 out 0 1n']);
  const raw=page.waitForResponse(r=>/\/api\/simulate\/[^/]+\/raw$/.test(new URL(r.url()).pathname)&&r.ok());
  await command('Simulate');
  assert.match(Buffer.from(await (await raw).body()).subarray(0,450).toString(),/v\(out\)/i);

  await page.getByRole('button',{name:'Assistant',exact:true}).first().click();
  await canvas.focus();
  await key('f');
  const start=await world(0,-50),end=await world(0,-20);
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await page.mouse.move(end.x,end.y,{steps:8});
  await page.mouse.up();
  await page.waitForFunction(()=>window.__ohmbench.getDoc().records.some(r=>r.kind==='instance'&&r.props.includes('name=R1')&&r.y===-20));
  const stretched=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/netlist'&&r.ok());
  await command('Generate netlist');
  assert.match((await (await stretched).json()).text,/R1\s+out\s+in\s+12k/);
  await key('Control+d');
  await key('c');
  await click(0,-20);
  await click(0,40);
  await page.waitForFunction(()=>window.__ohmbench.getDoc().records.some(r=>r.kind==='instance'&&r.props.includes('name=R2')));
  await key('Escape');
  for(let i=0;i<25;i++){
    if(await page.evaluate(()=>window.__ohmbench.getDoc().records.every(r=>r.kind==='header')))break;
    await key('u');
  }
  assert.equal(await page.evaluate(()=>window.__ohmbench.getDoc().records.every(r=>r.kind==='header')),true);
});

test('exercises repeat, case-sensitive commands, line selection, and viewport gestures', {timeout:60000},async t=>{
  const {url}=await workspace(t);
  const browser=await launchBrowser();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(url.href);
  const canvas=page.getByTestId('schematic-canvas');
  await page.locator('.vhead').getByText('rc_lowpass.sch').waitFor();
  await page.getByTestId('new-file').click();
  await page.getByRole('textbox',{name:'Workspace file name'}).fill('commands');
  const key=k=>page.keyboard.press(k);
  await key('Enter');
  await page.locator('.vhead').getByText('commands.sch').waitFor();
  const point=(x,y)=>page.evaluate(([x,y])=>window.__ohmbench.worldToScreen(x,y),[x,y]);
  const click=async(x,y,options)=>{
    const p=await point(x,y);
    await page.mouse.click(p.x,p.y,options);
  };
  const count=(kind,n)=>page.waitForFunction(([kind,n])=>window.__ohmbench.getDoc().records.filter(r=>r.kind===kind).length===n,[kind,n]);
  await canvas.focus();
  await key('Shift+w');
  await click(-80,-60);
  await click(40,0,{button:'right'});
  await click(40,0,{clickCount:2});
  await count('wire',2);
  const wide=await page.evaluate(()=>window.__ohmbench.getDoc().records.filter(r=>r.kind==='wire'));
  assert.ok(wide.every(w=>w.props==='bus=true'));
  assert.ok(wide.some(w=>w.x1===-80&&w.x2===-80));
  await key('Escape');

  await key('p');
  const pins=page.getByRole('dialog',{name:'Create Pin'});
  await pins.getByRole('textbox',{name:'Names'}).fill('input output');
  await pins.getByLabel('Direction').selectOption('in');
  await pins.getByRole('button',{name:'Place pin'}).click();
  await pins.waitFor({state:'hidden'});
  await click(-80,-60);
  await click(40,0);
  await count('instance',2);
  await key('Escape');

  await key('n');
  const note=page.getByRole('dialog',{name:'Create Note'});
  await note.getByRole('textbox',{name:'Note text'}).fill('Command smoke test');
  await key('Enter');
  await click(0,100);
  await key('Escape');
  await key('Space');
  await click(0,140);
  await count('text',2);
  await key('Escape');
  await key('Control+a');
  await page.waitForFunction(()=>window.__ohmbench.getSelection().length===6);
  await key('Control+d');
  await page.waitForFunction(()=>window.__ohmbench.getSelection().length===0);

  await key('m');
  await click(0,100);
  await click(30,120);
  await page.waitForFunction(()=>window.__ohmbench.getDoc().records.some(r=>r.kind==='text'&&r.x===30&&r.y===120));
  await key('Escape');
  await key('r');
  await page.waitForFunction(()=>window.__ohmbench.getDoc().records.some(r=>r.kind==='text'&&r.x===30&&r.rot===1));
  await key('Shift+r');
  await key('Control+r');
  await key('Delete');
  await count('text',1);
  await key('u');
  await count('text',2);
  await key('Shift+u');
  await count('text',1);

  const before=await point(0,0);
  await key('ArrowRight');
  assert.ok((await point(0,0)).x<before.x);
  const a=await point(-120,-100),b=await point(100,80);
  await page.mouse.move(a.x,a.y);
  await page.mouse.down({button:'right'});
  await page.mouse.move(b.x,b.y,{steps:8});
  await page.mouse.up({button:'right'});
  assert.ok((await point(10,0)).x-(await point(0,0)).x>10);
  await key('f');
  await key('F3');
  await page.getByRole('dialog',{name:'Editor Options'}).waitFor();
  await key('Escape');
  await key('?');
  await page.getByRole('dialog',{name:'Keyboard shortcuts'}).waitFor();
});
