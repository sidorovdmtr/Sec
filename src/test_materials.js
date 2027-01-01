const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844}});
  p.setDefaultTimeout(7500);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const url='http://localhost:39133/';
  await p.route('**/*',r=>r.request().url()===url?r.fulfill({path:__dirname+'/dist/artifact.html',contentType:'text/html'}):r.abort());
  await p.goto(url);await p.waitForFunction(()=>window.KCApp);
  const click=key=>p.click('[data-act="'+key+'"]');
  await click('newrec');
  assert.equal(await p.locator('#f-material option').count(),7);
  await p.click('[data-act=ftype][data-v=income]');
  assert.equal(await p.locator('#f-material').count(),0);
  await p.click('[data-act=ftype][data-v=expense]');
  await p.fill('#f-amount','1234,56');
  await p.selectOption('#f-material','front');
  await p.fill('#f-proj','Демо');
  await click('saveform');
  await p.waitForSelector('#list .op');
  await p.reload();await p.click('#list .op');
  assert.equal(await p.inputValue('#f-material'),'front');
  await p.selectOption('#f-material','supplies');
  if(process.env.MATERIAL_SCREEN)await p.screenshot({path:process.env.MATERIAL_SCREEN});
  await click('saveform');
  await p.waitForSelector('#list .op');
  const data=await p.evaluate(()=>{
   const op=KCApp.S.records[0];
   const plan={items:[{key:'supplies',amount:150000,article:'Расходники'}],indicators:{},percent:{}};
   const result=KCCostPlan.compare({file:'x',links:{[op.id]:'body'}},plan,[op],null,0);
   KCApp.commit({newRecords:[{article:'Материалы'},{materialCategory:'otherMaterials'},{materialCategory:'top',planned:true}].map(r=>KC.newRecord({wallet:'cash',amount:-1000,...r}))});
   KCApp.S.view='reports';KCApp.render();
   return [op.materialCategory,result.materialFact,result.materialPlan,result.assignments.length,result.rows.find(r=>r.id==='supplies').fact,result.rows.find(r=>r.id==='body').fact,KC.today().slice(0,4)];
  });
  assert.deepEqual(data.slice(0,6),['supplies',123456,150000,0,123456,null]);
  await p.click('[data-act=report-workspace][data-v=reader]');
  await p.selectOption('[data-report-field=year]',data[6]);
  await p.selectOption('[data-report-field=book]','materials');
  const rows=(await p.locator('.mgmt-table').first().innerText()).replace(/\s/g,'');
  for(const s of ['Расходники1234,561','Прочиематериалы101','Материалыбезкатегории101','Итого1254,563']) assert(rows.includes(s),rows);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);
  console.log('Material category creation, reload, edit, precedence, totals and mobile report OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1;});
