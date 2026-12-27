// После сборки запустить с playwright и xlsx. Внешние запросы заблокированы.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  const page=await b.newPage({viewport:{width:390,height:900}});
  page.setDefaultTimeout(45000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://localhost:39133'?r.fulfill({path:require('node:path').join(__dirname,'dist/artifact.html'),contentType:'text/html'}):r.abort());
  await page.goto('http://localhost:39133/?view=reports');
  await page.waitForFunction(()=>window.KCApp);
  await page.evaluate(()=>{
    const at=KC.nowISO(),s=KCApp.S;
    const records=[];
    for (const name of ['Целиком','Делимый']) {
      s.meta.projects[name]={...KC.crmNewCard(at),status:'done',f:{start:'2025-07-01',due:'2026-06-30'}};
      for (const [date,amount] of [['2025-12-01',10000],['2025-12-03',-3000],['2026-01-03',20000],['2026-01-05',-5000]])
        records.push({date,amount,project:name});
    }
    records.push({date:'2025-12-10',amount:-6000},{date:'2026-01-10',amount:-4000});
    KCApp.commit({newRecords:records.map(row=>KC.newRecord({wallet:'cash',...row}))});
    KCApp.render();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  const year=y=>page.locator('[data-report-field=year]').selectOption(y);
  await click('Переходящие проекты');
  assert.equal(await page.getByText(/Рекомендуется разделить/).count(),2);
  await page.locator('[data-year-policy="Целиком"]').selectOption('2026');
  await page.locator('[data-year-policy="Делимый"]').selectOption('split');
  await click('Проверить и сохранить');
  await click('Сохранить в базу');
  await page.getByText(/Изменения записаны в журнал/).waitFor();
  await page.reload();
  await click('Переходящие проекты');
  assert.equal(await page.locator('[data-year-policy="Целиком"]').inputValue(),'2026');
  await click('Отчёты');
  const panel=page.locator('.report-panel').filter({has:page.getByRole('heading',{name:'По проектам',exact:true})});
  await panel.getByText('Показать проект целиком').first().click();
  assert.match(await panel.innerText(),/2025 → 2026/);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  await page.addScriptTag({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
  const x=require('xlsx');
  async function read() {
    const [file]=await Promise.all([page.waitForEvent('download'),click('Скачать Excel')]);
    const sheets=x.readFile(await file.path()).Sheets;
    const rows=name=>x.utils.sheet_to_json(sheets[name],{header:1}).slice(1);
    assert.equal(rows('Контрольная сверка').at(-1)[1],0);
    return {projects:rows('По проектам'),cash:rows('По статьям')[0].slice(1,3)};
  }
  const b26=await read();
  assert.deepEqual(b26.cash,[400,140]);
  assert.deepEqual(b26.projects.find(r=>r[0]==='Целиком').slice(4,7),[300,80,50]);
  assert.deepEqual(b26.projects.find(r=>r[0]==='Делимый').slice(4,7),[200,50,20]);
  await year('2025');
  const b25=await read();
  assert.deepEqual(b25.cash,[200,120]);
  assert.equal(b25.projects.length,1);
  assert.deepEqual(b25.projects[0].slice(4,7),[100,30,30]);
  assert.equal(b25.projects.concat(b26.projects).reduce((n,r)=>n+r[11],0),340);
  await click('Редактор базы');
  await click('Откатить пакет');
  await click('Подтвердить откат');
  await click('Отчёты');
  assert.equal((await read()).projects.length,2);
  assert.deepEqual(errors,[]);
  console.log('Year allocation, split, mobile, reload, cash, Excel, rollback passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
