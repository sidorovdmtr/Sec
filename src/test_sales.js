// Локальный тест после python3 src/build.py. Только синтетические данные.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const KC=require('./core.js');
const projects={
  'Кухня':{f:{sum:'120 000,50',contractDate:'2025-12-10',prepay:'2026-01-03'}},
  'Шкаф':{status:'done',f:{sum:'79999,50',prepay:'2026-01-02'}},
  'Удалён':{trash:{deleted:true},f:{sum:'90000',prepay:'2026-01-01'}},
  'Без даты':{f:{sum:'10000',contractDate:'2026-01-02'}},
  'Нет суммы':{f:{prepay:'2026-01-02'}},
  'Другой год':{f:{prepay:'2025-01-01',sum:'500'}}
};
const old={amount:10000000,updatedAt:'2026-01-01T10:00:00.000Z'};
const newer={amount:25000000,updatedAt:'2026-01-02T10:00:00.000Z'};
const plans=KC.mergeSalesPlans({'2026-01':newer},{'2026-01':old,'2026-02':old});
assert.deepEqual(plans,{'2026-01':newer,'2026-02':old});
const records=[
  {project:'Кухня',date:'2026-03-01',amount:10000050},
  {project:'Кухня',date:'2026-01-04',amount:2000000},
  {project:'Шкаф',date:'2026-01-02',amount:1000000},
  {project:'Удалён',date:'2026-01-08',amount:10000},
  {project:'Нет суммы',date:'2026-01-08',amount:10000},
  {project:'Другой год',date:'2025-01-01',amount:10000},
  ...[{deleted:true},{planned:true},{kind:'transfer_in'},{article:'Корректировка остатка'},{amount:-50}]
    .map(x=>({project:'Кухня',date:'2025-12-10',amount:10000,...x}))
];
const sales=(month,today='2026-03-31')=>KC.salesMonth(projects,plans,month,today,{},records);
assert.equal(sales('2025-12').plan,200000000);
assert.equal(sales('2027-01').plan,200000000);
assert.equal(KC.salesPlanAmount({'2026-03':{amount:0}},'2026-03'),0);
const data=sales('2026-01');
assert.equal(data.fact,20010000);
assert.equal(data.rows.find(r=>r.name==='Кухня').date,'2026-01-04');
assert.equal(data.percent,80.04);
assert.equal(data.missing.length,1);
assert.equal(sales('2026-01','2026-01-03').fact,7999950);
assert.equal(sales('2025-12').fact,0);
assert.equal(sales('2026-03').fact,0);
const paid=(sum,day='2026-03-31',ops=records)=>KC.projectPayments(ops,'Кухня',{f:{sum}},{},day);
assert.deepEqual(paid('120000,50','2026-02-01'),{
  start:'2026-01-04',end:'',total:12000050,paid:2000000,remaining:10000050,entered:12000050,source:"Сумма из проекта",percent:2000000/12000050*100
});
assert.equal(paid('120000,50').end,'2026-03-01');
assert.equal(paid('120000,51').end,'');
assert.equal(paid('120000,51').remaining,1);
assert.equal(paid('20000').end,'2026-03-01');
assert.equal(paid('20000').total,12000050);
assert.equal(paid('20000').entered,2000000);
assert.equal(paid('20000').percent,100);
assert.equal(paid('50000','2026-03-31',records.slice(1)).total,5000000);
assert.equal(paid('120000,50').source,'Сумма из проекта');
assert.equal(paid('120000,49').source,'По поступлениям');
assert.equal(paid('').remaining,0);
assert.equal(paid('').end,'2026-03-01');
assert.equal(paid('100','2026-03-31',[]).start,'');
assert.equal(paid('120000,50','2026-03-31',records.slice(1)).end,'');
const lead=KC.newLead('Заявка',{sum:'1000000',priceFrom:'1',result:'да'},old.updatedAt);
lead.stage=4;
const converted=KC.leadConvert(lead,'Заказ',{},newer.updatedAt);
assert.equal(converted.project.f.sum,'1000000');
const check=month=>KC.salesMonth({'Заказ':converted.project},plans,month,'2026-03-31',
  {[lead.id]:converted.lead},[{project:'Заказ',date:'2026-01-04',amount:20000000},{project:'Заказ',date:'2026-03-10',amount:80000000}]);
assert.equal(check('2026-01').fact,100000000);
assert.equal(check('2026-03').fact,0);
converted.project.f.sum='900000';
assert.equal(check('2026-01').fact,100000000);
delete converted.project.f.sum;
assert.equal(check('2026-01').fact,100000000);
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  const page=await b.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const url='http://localhost:39133/';
  await page.route('**/*',r=>r.request().url()===url?r.fulfill({path:require('node:path').join(__dirname,'dist/artifact.html'),contentType:'text/html'}):r.abort());
  await page.goto(url);
  await page.waitForFunction(()=>window.KCApp);
  await page.evaluate(({projects,records})=>{
    KCApp.S.meta.projects=projects;
    KCApp.S.records=records.map((r,i)=>({...r,id:'op'+i}));
    KCApp.render();
  },{projects,records});
  const click=a=>page.click('[data-act="sales-'+a+'"]');
  async function visit(tab){
    await page.click('.nav button[data-v="'+tab+'"]');
    assert.equal(await page.locator('[data-v="sales"]').count(),0);
    await page.selectOption('#sales-year','2026');
    await page.selectOption('#sales-month','01');
  }
  await page.click('.nav button[data-v="projects"]');
  assert.equal(await page.locator('.sales').count(),0);
  await visit('leads');
  assert.match(await page.locator('.sales-totals').innerText(),/2\s000\s000\s₽/);
  assert.equal(await page.locator('.sales strong').innerText(),'10,01 %');
  await click('edit');
  assert.equal(await page.inputValue('#sales-value'),'2000000');
  await page.fill('#sales-value','-500');
  await click('save');
  assert(await page.isVisible('#sales-value'));
  await page.fill('#sales-value','160 000');
  await click('save');
  assert.equal(await page.locator('.sales strong').innerText(),'125,06 %');
  assert.equal(await page.locator('.sales-track span').evaluate(e=>e.style.width),'100%');
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.SALES_SCREENSHOTS)await page.screenshot({path:process.env.SALES_SCREENSHOTS+'/sales-'+width+'.png'});
  }
  await click('prev');
  assert.equal(await page.inputValue('#sales-year'),'2025');
  assert.equal(await page.inputValue('#sales-month'),'12');
  assert.equal(await page.locator('.sales strong').innerText(),'0 %');
  await click('next');
  await click('edit');
  assert.equal(await page.inputValue('#sales-value'),'160000');
  await page.fill('#sales-value','250000');
  await click('save');
  await page.reload();await page.waitForFunction(()=>window.KCApp);
  await visit('leads');
  assert.equal(await page.locator('.sales strong').innerText(),'80,04 %');
  await page.locator('.sales-list summary').first().click();
  await page.locator('.sales-item[data-p="Кухня"]').click();
  assert.equal(await page.inputValue('#cf-prepay'),'2026-01-03');
  const panel=page.locator('#project-payments');
  assert.match(await panel.innerText(),/100 %.*04.01.2026.*01.03.2026/s);
  await page.fill('#cf-sum','');
  await page.locator('#cf-sum').blur();
  assert.equal(await page.inputValue('#cf-sum'),'120000,50');
  assert.match(await page.innerText('#contract-source'),/По поступлениям/);
  await page.fill('#cf-sum','50000');
  await page.locator('#cf-sum').blur();
  assert.equal(await page.inputValue('#cf-sum'),'120000,50');
  assert.equal(await page.evaluate(()=>KCApp.S.meta.projects['Кухня'].f.sum),'50000');
  await page.fill('#cf-sum','240001');
  assert.match(await panel.innerText(),/50 %.*Осталось оплатить\s+120\s000,50.*Ожидается оплата/s);
  assert.equal(await page.inputValue('#cf-prepay'),'2026-01-03');
  await page.fill('#cf-prepay','');
  await page.locator('#cf-prepay').blur();
  assert.equal(await page.inputValue('#cf-prepay'),'2026-01-04');
  assert.equal(await page.evaluate(()=>KCApp.S.meta.projects['Кухня'].f.prepay),'');
  await page.fill('#cf-prepay','2026-01-06');
  await page.locator('#cf-prepay').blur();
  assert.equal(await page.inputValue('#cf-prepay'),'2026-01-06');
  await page.setViewportSize({width:320,height:844});
  assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(errors,[]);
  console.log('Sales: prepayment, totals, month boundaries, edit, reload, sync merge, mobile, inline leads passed');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exit(1);});
