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
    const at='2026-01-03T12:00:00Z',s=KCApp.S;
    const lead=KC.newLead('Первый',{source:'Сайт',priceFrom:'10',result:'да'},at);
    lead.stage=4;
    const converted=KC.leadConvert(lead,'Первый',{},at);
    s.meta.leads[lead.id]=converted.lead;
    const lost=KC.newLead('Второй',{source:' сайт '},at);
    lost.status='lost';s.meta.leads[lost.id]=lost;
    s.meta.projects['Первый']=converted.project;
    s.meta.projects['Второй']={...KC.crmNewCard(at),f:{contractDate:'2025-12-10',source:'Салон'}};
    KCApp.commit({newRecords:[
      {project:'Первый',amount:700000,date:'2026-01-04'},
      {project:'Второй',amount:300000,date:'2026-02-01'},
      {amount:-30000,date:'2026-01-04',article:'Продвижение'},
      {amount:-40000,date:'2026-02-01',article:'Продвижение'},
      {amount:-50000,date:'2026-01-04',article:'Продвижение',planned:true}
    ].map(r=>KC.newRecord({wallet:'cash',...r}))});
    KCApp.render();
  });
  const click=name=>page.getByRole('button',{name,exact:true}).first().click();
  await click('Каналы заказов');
  await page.fill('#channel-name','Сайт');
  await page.locator('[data-channel-article][value="channel:продвижение"]').check();
  await click('🔒 Закрепить за источником');
  await page.getByText('Фактические расходы вручную').click();
  await page.fill('#channel-month','2026-01');
  await page.fill('#channel-amount','600');
  await click('В черновик · бюджет');
  await click('Проверить и сохранить');
  await click('Сохранить в базу');
  await page.getByText(/Изменения записаны в журнал/).waitFor();
  await page.reload();await page.waitForFunction(()=>window.KCApp);
  await click('Отчёты');
  await page.selectOption('[data-report-field="book"]','channels');
  await page.selectOption('[data-report-field="channelMetric"]','spend');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.match(await page.locator('details').first().innerText(),/600/);
  await page.addScriptTag({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
  const [file]=await Promise.all([page.waitForEvent('download'),click('Excel · все разделы')]);
  const x=require('xlsx'),wb=x.readFile(await file.path());
  const rows=name=>x.utils.sheet_to_json(wb.Sheets[name],{header:1});
  assert.deepEqual(rows('Каналы заказов')[1].slice(0,11),['Сайт',1,100,2,100,7000,7000,70,1000,500,1000]);
  assert.equal(rows('Каналы заказов')[2][1],0);
  assert.deepEqual(rows('Каналы по месяцам')[1].slice(5),[300,600,600,300,600]);
  assert.equal(rows('Каналы по месяцам')[2][8],'—');
  await page.locator('.nav [data-v=projects]').click();
  await page.locator('[data-act=openproject][data-p="Первый"]').click();
  assert.equal(await page.inputValue('#cf-source'),'Сайт');
  assert.equal(await page.locator('#project-channels option[value="Салон"]').count(),1);
  await page.fill('#cf-source','Выставка');
  assert.equal(await page.evaluate(()=>KCApp.S.meta.projects['Первый'].f.source),'Выставка');
  assert.deepEqual(errors,[]);
  console.log('Channels: project, lead, cross-year, budget override, costs, Excel, mobile passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
