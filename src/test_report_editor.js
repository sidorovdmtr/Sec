// После сборки запустить с playwright. Внешние запросы заблокированы.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  const page=await b.newPage({viewport:{width:390,height:900}});
  page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://localhost:39133'?r.fulfill({path:require('node:path').join(__dirname,'dist/artifact.html'),contentType:'text/html'}):r.abort());
  await page.goto('http://localhost:39133/?view=reports');
  await page.waitForFunction(()=>window.KCApp);
  const act=id=>page.locator('[data-act="'+id+'"]').first().click();
  const state=()=>page.evaluate(()=>KCApp.S.records.slice(0,5).map(r=>[r.article,r.project]));
  await page.evaluate(()=>{
    const s=KCApp.S;
    s.meta.articles.push({id:'mat',name:'Материалы',kind:'expense'});
    const rows=[
      {counterparty:'Альфа',date:'2024-01-03',amount:-345},
      {counterparty:'Бета',order:'734'},
      {counterparty:'Бета',article:'Доставка'},
      {counterparty:'Бета',amount:200,description:'Заказ 734'},
      {counterparty:'Альфа',order:'734',project:'Дом 734'}
    ];
    for(let i=0;i<50;i++) rows.push({counterparty:'К'+(i*7919).toString(36)+'фирма'+(i*983)});
    rows.push({counterparty:'ООО Ромашка'},{counterparty:'Ромашка'});
    KCApp.commit({newRecords:rows.map(row=>KC.newRecord({wallet:'cash',amount:-100,date:'2026-04-04',...row}))});
    KCApp.render();
  });
  const original=await state();
  await page.locator('[data-report-field=article]').selectOption('mat');
  for(const name of ['альфа','бета']) await page.locator('[data-lock-name][value="'+name+'"]').check();
  await act('report-lock');
  await page.getByText('Подбор операций',{exact:true}).click();
  await page.locator('[data-report-field=matchProject]').selectOption('Дом 734');
  const matches=page.locator('[data-match-id]');
  assert.equal(await matches.count(),2);
  for(const box of await matches.all()) await box.check();
  await act('report-match');
  assert.equal(await matches.count(),0);
  await act('report-preview');
  assert.deepEqual(await state(),original);
  await act('report-package-save');
  await page.getByText(/Изменения записаны в журнал/).waitFor();
  assert.deepEqual(await state(),[['Материалы',''],['Материалы','Дом 734'],['Доставка',''],['','Дом 734'],['Материалы','Дом 734']]);
  await act('report-saved-list');
  await page.getByText('Сохранённые изменения',{exact:true}).waitFor();
  await act('report-preview-close');
  await page.evaluate(()=>{KCApp.S.view='ops';KCApp.render();});
  await act('newrec');
  await page.fill('#f-amount','100');
  await page.fill('#f-cp','Бета');
  await page.locator('#f-cp').blur();
  assert.equal(await page.inputValue('#f-art'),'Материалы');
  let dialogText='';
  page.once('dialog',async dialog=>{dialogText=dialog.message();await dialog.dismiss();});
  await act('saveform');
  assert.match(dialogText,/Материалы/);
  assert.ok(await page.locator('#f-art').isVisible());
  page.once('dialog',dialog=>dialog.accept());
  await act('saveform');
  assert.equal(await page.evaluate(()=>KCApp.S.records.at(-1).article),'Материалы');
  await page.evaluate(()=>{KCApp.S.view='reports';KCApp.render();});
  await page.evaluate(()=>{
    const record=KC.newRecord({wallet:'cash',date:'2026-02-01',amount:-100,counterparty:'Бета'});
    KCApp.commit({newRecords:[record]},'reconcile');
    if(record.article!=='Материалы') throw Error('Выписка');
  });
  await page.evaluate(()=>{
    KCApp.commit({newRecords:[KC.newRecord({wallet:'cash',date:'2020-05-01',amount:-600,counterparty:'Бета'})]});
    KCApp.render();
  });
  await page.getByText('Контрагенты и статьи',{exact:true}).click();
  await act('report-fill');
  await act('report-preview');
  await act('report-package-save');
  const old=()=>page.evaluate(()=>KCApp.S.records.find(r=>r.date==='2020-05-01').article);
  assert.equal(await old(),'Материалы');
  await act('report-rollback');
  await act('report-package-save');
  assert.equal(await old(),'');
  await page.locator('[data-act=report-rollback]').nth(2).click();
  await act('report-package-save');
  assert.deepEqual(await state(),original);
  await act('report-names');
  await act('contact-import-duplicates');
  assert.ok(await page.locator('.contact-import-group').count()>0);
  await act('contact-import-duplicates');
  await page.locator('[data-act=contact-import-page][data-delta="1"]').click();
  const checks=page.locator('[data-contact-import=selected]');
  await checks.nth(0).check();
  await checks.nth(1).check();
  await act('contact-import-combine');
  await page.getByText(/Страница 2 из/).waitFor();
  await act('contact-import-stage');
  await page.getByText(/Страница 2 из/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Report editor: locks, matches, statement, rollback, duplicates and page passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
