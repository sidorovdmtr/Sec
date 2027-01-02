const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const XLSX=require('xlsx');
const fs=require('node:fs');
const example=XLSX.utils.book_new();
XLSX.utils.book_append_sheet(example,XLSX.utils.aoa_to_sheet([['Проект','Демо'],['Тип','Кухня']]),'Паспорт');
XLSX.utils.book_append_sheet(example,XLSX.utils.aoa_to_sheet([
  ['Плановый расчёт','Кухня'],['Площадь листового материала, м²',42.5],
  ['Статья расходов','Сумма, ₽','Комментарий'],
  ['ЛДСП',150000,'Включая распил'],['Фурнитура',80000,''],['Монтаж',20000,''],
  ['Итого',250000,'Без проектирования']
]),'Затраты');
if(process.env.PLAN_SAMPLE)XLSX.writeFile(example,process.env.PLAN_SAMPLE);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 page.setDefaultTimeout(4000);
 const url='http://localhost:39133/';
 await page.route('**/*',r=>r.request().url()===url?r.fulfill({path:__dirname+'/dist/artifact.html',contentType:'text/html'}):
 r.request().url().endsWith('/xlsx.full.min.js')?r.fulfill({path:require.resolve('xlsx/dist/xlsx.full.min.js'),contentType:'application/javascript'}):r.abort());
 await page.goto(url);await page.waitForFunction(()=>window.KCApp);
 await page.evaluate(()=>{
 const project='Кухня Демо';
 KCApp.commit({newRecords:[KC.newRecord({project,kind:'income',amount:70000000,wallet:'alfa',date:'2026-01-03'})]},'create','demo');
 KCApp.S.meta.projects[project].f={sum:'1000000'};
 KCApp.S.view='projects';KCApp.render();
 });
 const click=key=>page.click('[data-act="'+key+'"]');
 const tab=v=>page.click('[data-act="pc-estimate-tab"][data-v="'+v+'"]');
 const check=async text=>{const s=(await page.innerText('#cost-summary')).replace(/\s/g,'');assert.ok(s.includes(text),s)};
 const open=async()=>{await page.click('.kcard[data-key="Кухня Демо"]');await tab('cost');await page.waitForSelector('#cost-summary');};
 await open();await check('500000');await check('25000');
 await page.fill('[data-cost=designText]','22000');await check('22000');
 await page.fill('[data-cost=designText]','');await check('25000');
 await page.selectOption('[data-cost="type"]','wardrobe');await check('15000');
 await page.selectOption('[data-cost="type"]','kitchen');await check('25000');
 await click('pc-cost-save');
 const upload=async book=>page.setInputFiles('#cost-file',{name:'Кухня.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'})});
 await upload(example);await page.waitForSelector('.cost-line');
 await check('275000');await check('25000');
 assert.equal(await page.inputValue('[data-cost="index"]'),'1');
 await page.click('.cost-raw>summary');await page.click('[data-cost-sheet="1"]>summary');
 await page.getByText('Включая распил').waitFor();
 await page.click('.cost-raw>summary');
 await page.locator('[data-cost=included]').check();await check('250000');
 await page.locator('[data-cost=included]').uncheck();
 await page.locator('[data-line=value]').first().fill('ошибка');
 assert(await page.isDisabled('[data-act=pc-cost-save]'));
 await page.locator('[data-line=value]').first().fill('150 000');
 await click('pc-cost-save');await check('275000');
 await tab('estimate');await page.waitForSelector('.project-estimate');
 await click('pc-close');await open();await check('275000');
 assert.equal(await page.evaluate(()=>KCApp.S.records.length),1);
 assert(await page.evaluate(()=>document.querySelector('#pcard .sheet').scrollWidth<=390));
 if(process.env.PLAN_SCREEN)await page.screenshot({path:process.env.PLAN_SCREEN});
 await page.locator('[data-line=value]').first().fill('170000');await check('295000');
 await click('pc-cost-cancel');await check('275000');
 const second=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(second,XLSX.utils.aoa_to_sheet([['Статья','Сумма','Площадь листового материала','Описание'],['Материал',150000,40],['Услуги подрядчика',19000,'','Проектирование']]),'План');
 await upload(second);await page.getByText(/Учтён в строках Excel/).waitFor();await check('169000');
 await click('pc-cost-cancel');await check('275000');
 await click('pc-cost-reset');await check('500000');await click('pc-cost-save');
 await click('pc-close');await open();await check('500000');
 const full=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(full,XLSX.utils.aoa_to_sheet([
   ['Площадь листового материала, м²',42.5],['Статья','Сумма'],
   ['Листовой материал для корпуса',100000],['Листовой материал для фасадов',80000],
   ['Производство',60000],['Проектирование',21250],['Фурнитура',30000],['Столешница',40000],
   ['Доля постоянных расходов на проект',120000],['Чистая прибыль',450000],['Налог',60000],['ДРР',38750],
   ['Итого',1000000]
 ]),'Кухня');
 if(process.env.PLAN_SAMPLE)XLSX.writeFile(full,process.env.PLAN_SAMPLE);
 await click('pc-close');
 await page.evaluate(()=>{
   const project='Кухня Демо';
   KCApp.commit({newRecords:[
    {article:'Материалы',amount:-9000000},
    {article:'Услуги подрядчика',description:'проектирование',amount:-1900000},
    {article:'Аренда',amount:-2000000,project:''},
    {article:'Налог',amount:-1000000},
    {article:'Фурнитура',amount:-4500000,planned:true},
    {article:'Фурнитура',amount:-4500000,project:'Другое'}
   ].map(r=>KC.newRecord({wallet:'cash',project,date:'2026-01-03',...r}))});
   KCApp.render();
 });
 await open();await upload(full);await check('331250');
 const facts=async selector=>(await page.locator(selector+' .plan-row').allTextContents()).map(s=>s.replace(/[\s₽]/g,''));
 const verify=async selector=>{
   const rows=await facts(selector);
   for(const expected of ['Прямыерасходы331250109000','Корпуснойматериал10000090000','Проектирование2125019000','Доляпостоянныхрасходов12000020000','Чистаяприбыль450000561000','Налог6000010000','ДРР38750—','Фурнитура30000—'])
     assert(rows.some(s=>s.startsWith(expected)),JSON.stringify(rows));
 };
 await page.click('.plan-links summary');
 await page.locator('.plan-links label').filter({hasText:'· Материалы · 90'}).locator('select').selectOption('body');
 await verify('#cost-facts');await click('pc-cost-save');
 await click('pc-close');await open();await verify('#cost-facts');
 await page.locator('.cost-compare').scrollIntoViewIfNeeded();
 if(process.env.PLAN_SCREEN)await page.screenshot({path:process.env.PLAN_SCREEN});
 await click('pc-close');
 await page.evaluate(()=>{KCApp.S.view='reports';KCApp.render()});
 await page.click('[data-act=report-workspace][data-v=reader]');
 await page.selectOption('[data-report-field=year]','2026');
 await page.selectOption('[data-report-field=book]','projects');
 await page.click('[data-act=report-cost][data-project="Кухня Демо"]');
 await page.waitForSelector('.plan-report .plan-row');
 await verify('.plan-report');
 assert.deepEqual(errors,[]);
 console.log('Excel, area, normative, preview, duplication, replacement and reopening OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
