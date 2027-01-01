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
 await open();await check('500000');
 await page.selectOption('[data-cost="type"]','wardrobe');await check('15000');
 await page.selectOption('[data-cost="type"]','kitchen');await check('25000');
 await click('pc-cost-save');
 const upload=async book=>page.setInputFiles('#cost-file',{name:'Кухня.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'})});
 await upload(example);await page.waitForSelector('.cost-line');
 await check('271250');await check('21250');
 assert.equal(await page.inputValue('[data-cost="index"]'),'1');
 await page.click('.cost-raw>summary');await page.click('[data-cost-sheet="1"]>summary');
 await page.getByText('Включая распил').waitFor();
 await page.click('.cost-raw>summary');
 await page.locator('[data-cost=included]').check();await check('250000');
 await page.locator('[data-cost=included]').uncheck();
 await page.locator('[data-line=value]').first().fill('ошибка');
 assert(await page.isDisabled('[data-act=pc-cost-save]'));
 await page.locator('[data-line=value]').first().fill('150 000');
 await click('pc-cost-save');await check('271250');
 await tab('estimate');await page.waitForSelector('.project-estimate');
 await click('pc-close');await open();await check('271250');
 assert.equal(await page.evaluate(()=>KCApp.S.records.length),1);
 assert(await page.evaluate(()=>document.querySelector('#pcard .sheet').scrollWidth<=390));
 if(process.env.PLAN_SCREEN)await page.screenshot({path:process.env.PLAN_SCREEN});
 await page.locator('[data-line=value]').first().fill('170000');await check('291250');
 await click('pc-cost-cancel');await check('271250');
 const second=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(second,XLSX.utils.aoa_to_sheet([['Статья','Сумма','Площадь листового материала','Описание'],['Материал',150000,40],['Услуги подрядчика',19000,'','Проектирование']]),'План');
 await upload(second);await page.getByText(/В файле другая сумма/).waitFor();await check('169000');
 await click('pc-cost-cancel');await check('271250');
 await click('pc-cost-reset');await check('500000');await click('pc-cost-save');
 await click('pc-close');await open();await check('500000');
 assert.deepEqual(errors,[]);
 console.log('Excel, area, normative, preview, duplication, replacement and reopening OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
