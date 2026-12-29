// После сборки запустить с playwright и xlsx. Внешние запросы заблокированы.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  const page=await b.newPage({viewport:{width:390,height:900}});
  page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://localhost:39133'?r.fulfill({path:require('node:path').join(__dirname,'dist/artifact.html'),contentType:'text/html'}):r.abort());
  await page.goto('http://localhost:39133/?view=reports');
  await page.waitForFunction(()=>window.KCApp);
  await page.evaluate(()=>{
    const at=KC.nowISO(),s=KCApp.S;
    s.meta.projects.Sample={...KC.crmNewCard(at),f:{sum:'300000',start:'2026-01-01',due:'2026-01-30'}};
    const input=[
      ['alfa','Оплата',250000,'Клиент','Sample'],['alfa','Зарплата',-30000,'Тестов'],
      ['alfa','Заработная плата',-10000,'Тестова'],['cash','Выплаты',-5000,'Тестову'],
      ['promos','Зарплата',-4000,'Тестову'],['alfa','Кредит',-15000,'Банк'],
      ['alfa','Станок',-7000,'Цех','Sample'],['cash','Налоги',-2000,'ФНС'],
      ['credit','Остаток',-50000,'Тестов'],['alfa','Материалы',-20000,'Цех','Sample']
    ];
    KCApp.commit({newRecords:input.map(([wallet,article,amount,counterparty,project],i)=>KC.newRecord({
       id:'sample'+i,date:i===8?'2025-12-30':'2026-01-02',wallet,article,amount:amount*100,counterparty,project}))});
    KCApp.render();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  const select=(k,v)=>page.locator('[data-report-field="'+k+'"]').selectOption(v);
  await select('period','m1');
  await click('Управленческий учёт');
  await page.fill('#mgmt-setup','100000 | Тестов, Тестова | Тестов, Тестову');
  await click('В черновик · правило зарплаты');
  for(const [name,code] of [['Станок','equipment'],['Налоги','tax'],['Кредит','repay']]){
    await page.locator('label.report-article').filter({hasText:name}).locator('input').check();
    await page.selectOption('#mgmt-code',code);
    await click('В черновик · выбранные статьи');
  }
  const op=s=>page.locator('[data-mgmt-box]').filter({has:page.locator('b').filter({hasText:s})});
  await op('Кредит').locator('input').fill('1200');
  await op('Кредит').locator('button').click();
  await op('Выплаты').locator('select').selectOption('salary');
  await op('Выплаты').locator('button').click();
  await click('Проверить и сохранить');
  await click('Сохранить в базу');
  await page.getByText(/Изменения записаны в журнал/).waitFor();
  await page.reload();await page.waitForFunction(()=>window.KCApp);
  await select('period','m1');
  await click('Отчёты');
  await page.addScriptTag({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
  const [file]=await Promise.all([page.waitForEvent('download'),click('Excel · все разделы')]);
  const x=require('xlsx'),wb=x.readFile(await file.path());
  const rows=name=>x.utils.sheet_to_json(wb.Sheets[name],{header:1});
  assert.deepEqual(rows('Генеральный директор')[1],['2026-01',100000,45000,55000]);
  assert.deepEqual(rows('Собственник').slice(1).map(a=>a[1]),[50000,7000,55000,112000]);
  assert.equal(rows('Финансовый результат')[9][1],115800);
  assert.deepEqual(rows('Экономика проектов')[1].slice(4,9),[250000,20000,230000,104000,126000]);
  assert.deepEqual(rows('Кредиты')[1].slice(2),[15000,1200,13800]);
  for(const book of ['owner','profit','projects','cash','parties','cost','fixed','audit']){
    await select('book',book);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),book);
  }
  await click('Редактор базы');
  await click('Управленческий учёт');
  await page.getByText('Изменить ставку с месяца').click();
  await page.fill('#mgmt-month','2026-02');
  await page.fill('#mgmt-rate','90000');
  await click('В черновик · ставка');
  await click('Проверить и сохранить');
  await click('Сохранить в базу');
  await page.getByText(/Изменения записаны в журнал/).waitFor();
  await select('period','m2');
  await click('Отчёты');
  await select('book','owner');
  const payroll=page.locator('section').filter({has:page.getByRole('heading',{name:'Генеральный директор'})}).locator('tbody');
  assert.match(await payroll.innerText(),/90\s000.*145\s000/);
  await click('Редактор базы');
  await click('Откатить пакет');
  await click('Подтвердить откат');
  await click('Отчёты');
  assert.match(await payroll.innerText(),/100\s000.*155\s000/);
  assert.deepEqual(await page.evaluate(()=>{
    const p={alfa:'Тестов',cash:'Тестову','rate:2026-01':10000000};
    const list=['2025-12-01','2026-01-15','2026-02-01'].map((date,i)=>KC.newRecord({wallet:'cash',amount:-1000000,date,article:'Выплаты Тестову'}));
    const data=Management.calculate(list,p,'2026-01-01','2026-12-31','2026-02-15');
    return [data.debt,data.payroll.length,data.total.fixed,data.total.spent];
  }),[18000000,2,20000000,2000000]);
  assert.deepEqual(errors,[]);
  console.log('Management: payroll, exceptions, credit, owner balances, overhead, mobile and Excel passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
