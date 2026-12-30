// После сборки запустить с playwright и xlsx. Внешние запросы заблокированы.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
// Старые назначения директора и ручные привязки не обходят фильтр статей.
{
 const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
 const ctx={KC:require('./core.js'),S:{records:[]},reportSettings:{names:{}}};
 ctx.window=ctx;
 vm.createContext(ctx);
 for(const file of ['contacts','reports','management','payroll'])
   vm.runInContext(fs.readFileSync(path.join(__dirname,file+'.js'),'utf8'),ctx);
 const row={date:'2026-01-01',amount:-10000,wallet:'alfa',counterparty:'Пример',article:'Транспорт'};
 ctx.S.records=[{...row,id:'old'},{...row,id:'manual',counterparty:'Другой'},
   {...row,id:'ok',article:'Зарплата административного персонала'}];
 const d=ctx.payrollData({alfa:'Пример','row:old':'salary','staff:a':'Другой','payrow:manual':'a'},'2026','','','2026-02-01');
 for(const list of [d.payments,d.review])assert.deepEqual(Array.from(list,x=>x.r.id),['ok']);
 assert.equal(d.payments[0].id,'director');
 assert.equal(d.monthly[0].fact,10000);
}
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  const page=await b.newPage({viewport:{width:390,height:900}});
  page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://localhost:39133'?r.fulfill({path:require('node:path').join(__dirname,'dist/artifact.html'),contentType:'text/html'}):r.abort());
  await page.goto('http://localhost:39133/?view=reports');
  await page.waitForFunction(()=>window.KCApp);
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  await page.evaluate(()=>{
    const rows=[
      {date:'2025-12-15',amount:-1000000},
      {date:'2026-01-15',amount:-5000000},
      {date:'2026-02-05',amount:-4000000},
      {date:'2026-02-07',amount:-7000000,planned:true},
      {date:'2026-02-10',amount:-8000000,article:'Транспорт'},
      {date:'2026-02-11',amount:-9000000,deleted:true}
    ];
    KCApp.commit({newRecords:rows.map(r=>({...KC.newRecord({wallet:'cash',article:'Зарплата административного персонала',counterparty:'Тестовый сотрудник',...r}),deleted:!!r.deleted}))});
    KCApp.render();
  });
  await click('Зарплата');
  assert.deepEqual(errors,[]);
  await page.selectOption('[data-pay-filter=year]','2026');
  const actual=page.locator('.pay-actual');
  assert.equal(await actual.count(),1);
  assert.match(await actual.innerText(),/Тестовый сотрудник[\s\S]*90\s000/);
  await actual.locator('summary').click();
  assert.match(await actual.innerText(),/15.01.2026/);
  assert.match(await actual.innerText(),/05.02.2026/);
  assert.doesNotMatch(await actual.innerText(),/Транспорт|2025/);
  assert.doesNotMatch(await actual.innerText(),/Переплата|Долг/);
  await page.selectOption('[data-pay-filter=month]','01');
  assert.match(await actual.innerText(),/50\s000/);
  await page.selectOption('[data-pay-filter=month]','');
  await page.locator('[data-tab=settings]').click();
  const open=()=>page.getByText('Сотрудники и график выплат').click();
  await open();
  for(const [k,v] of Object.entries({name:'Тестовый сотрудник',rate:'60000',month:'2025-12',day:'31',first:'10',advance:'20000'}))await page.fill('#pay-'+k,v);
  await click('В черновик · график');
  await open();
  await page.selectOption('#pay-id',{label:'Тестовый сотрудник'});
  await page.fill('#pay-month','2026-01');
  await page.fill('#pay-bonus','5000');
  await page.fill('#pay-note','Премия');
  await click('В черновик · поправка');
  await click('Проверить и сохранить');
  await click('Сохранить в базу');
  await page.getByText(/Изменения записаны в журнал/).waitFor();
  await page.locator('[data-tab=staff]').click();
  await page.addScriptTag({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
  const [file]=await Promise.all([page.waitForEvent('download'),click('Скачать Excel')]);
  const x=require('xlsx'),wb=x.readFile(await file.path());
  const rows=name=>x.utils.sheet_to_json(wb.Sheets[name],{header:1});
  assert.deepEqual(rows('Зарплатная ведомость')[1].slice(2),[50000,60000,5000,65000,50000,65000,'Премия']);
  assert.deepEqual(rows('План и факт')[2],['2026-02',60000,40000]);
  assert.equal(rows('Выплаты по операциям').length,3);
  assert.deepEqual(rows('Итоги по сотрудникам')[1].slice(1,3),[50000,725000]);
  assert(rows('График выплат').some(r=>r[0]==='2026-02-28'&&r[3]===40000));
  await page.locator('[data-tab=chart]').click();
  assert.equal(await page.locator('.pay-month').count(),12);
  await page.selectOption('[data-pay-filter=year]','2027');
  assert.match(await page.locator('body').innerText(),/Долг\s+0\s+₽/);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.locator('[data-tab=staff]').click();
  await page.evaluate(()=>{
    const input=['Зарплата производственного персонала','З/П','Заработная плата','НДФЛ с зарплаты','Комиссия за зарплату','Материалы','Зарплата коммерческого персонала','Премия','Аванс сотруднику','','Зарплата','Зарплата производственного персонала (прочее)'];
    KCApp.commit({newRecords:input.map((article,i)=>KC.newRecord({date:'2026-03-01',counterparty:i?'  ПРИМЕР ':'Пример',wallet:'cash',amount:-10000,description:'Зарплата',bankPurpose:'Зарплата административного персонала',article}))});
    KCApp.render();
  });
  await page.selectOption('[data-pay-filter=year]','2026');
  assert.equal(await actual.count(),2);
  assert.match(await actual.filter({hasText:'Пример'}).innerText(),/100/);
  for(const width of [320,390,430]){
    await page.setViewportSize({width,height:844});
    for(const tab of ['settings','chart','staff']){
      await page.locator('[data-tab='+tab+']').click();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tab+width);
    }
    if(process.env.PAY_SCREENSHOTS)await page.screenshot({path:require('node:path').join(process.env.PAY_SCREENSHOTS,'pay-'+width+'.png')});
  }
  await page.reload();await page.waitForFunction(()=>window.KCApp);
  await click('Зарплата');
  await page.selectOption('[data-pay-filter=year]','2026');
  assert.equal(await actual.count(),2);
  assert.deepEqual(errors,[]);
  console.log('Payroll: carry, bonus, plan vs actual, day cap, future, Excel, mobile passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
