import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';
import {workspace} from './workspace.mjs';

test('edit, simulate and review a proposal in both skins', {timeout:90000},async t=>{
  const {url,root}=await workspace(t);
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
  const visit=page.waitForResponse(r=>r.url().includes('/api/symbol?ref=devices%2Fres.sym')&&r.ok());
  await page.goto(url.href);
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
  for(const decision of ['Discard','Accept']){
    await page.getByTestId('chat-input').fill('Change R1 to 22k');
    await page.getByTestId('send-message').click();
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
