import test from 'node:test';
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {access,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {workspace} from './workspace.mjs';

async function launchBrowser(){
  if(process.env.CHROMIUM_PATH)return chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try{
    return await chromium.launch();
  }catch(error){
    if(!String(error).includes("Executable doesn't exist"))throw error;
  }
  try{
    return await chromium.launch({channel:'chrome'});
  }catch(error){
    if(!String(error).includes('is not found'))throw error;
    for(const directory of (process.env.PATH??'').split(path.delimiter).filter(Boolean)){
      for(const name of ['chromium','chromium-browser']){
        const executablePath=path.join(directory,name);
        const available=await access(executablePath,constants.X_OK).then(()=>true,()=>false);
        if(available)return chromium.launch({executablePath});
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
  for(const skin of ['b','a']){
    await page.getByTestId('skin-'+skin).click();
    assert.equal(await page.getByTestId('workbench').getAttribute('data-skin'),skin);
  }
  await page.getByTestId('tool-place').click();
  await page.getByRole('button',{name:'devices/res.sym',exact:true}).click();
  await page.getByRole('button',{name:'Place symbol'}).click();
  await click(340,120);
  await prop('R2','1k');
  for(const points of [[[340,90],[340,-40],[0,-40],[0,40]],[[340,150],[260,150]]]){
    await page.getByTestId('tool-wire').click();
    for(const [x,y] of points)await click(x,y);
    await page.keyboard.press('Escape');
  }
  await click(340,120);
  await page.locator('.insp').waitFor();
  await click(340,120,true);
  await page.locator('.inline-edit input').fill('12k');
  await page.locator('.inline-edit input').press('Enter');
  await prop('R2','12k');
  await canvas.focus();
  await page.keyboard.press('u');
  await prop('R2','1k');
  const saved=page.waitForResponse(r=>r.request().method()==='PUT'&&r.ok());
  await page.getByTestId('save').click();
  await saved;
  const file=await readFile(path.join(root,'rc_lowpass.sch'),'utf8');
  assert.match(file,/name=R2/);
  assert.match(file,/N 340 150 260 150|N 260 150 340 150/);
  assert.match(file,/N 0 -40 0 40|N 0 40 0 -40/);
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
  await first.getByRole('button',{name:/X1.*child/}).click();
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
  await page.getByTestId('skin-b').click();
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
