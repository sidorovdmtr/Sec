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
    const at=KC.nowISO(), s=KCApp.S;
    s.meta.projects['Демо А']=KC.crmSetField(KC.crmNewCard(at),'due','2026-03-05',at);
    s.meta.projects['Демо Б']={...KC.crmNewCard(at),f:{start:'2026-03-05',due:'2026-03-10'},status:'done',result:{fixedAllocated:123450}};
    KCApp.commit({newRecords:[
      {project:'Демо А',date:'2025-01-01',amount:100},
      {project:'Демо А',date:'2026-03-01',amount:65044117},
      {project:'Демо А',date:'2026-03-03',amount:-26313954,article:'Аренда офиса'},
      {project:'',date:'2026-03-03',amount:-10000,article:'Аренда офиса'},
      {project:'',date:'2026-03-06',amount:-3456},
      {project:'Демо Б',date:'2026-03-06',amount:150},
      {project:'Демо Б',date:'2026-03-08',amount:-100},
      {project:'Демо В',date:'2026-04-01',amount:-100},
      {project:'Демо В',date:'2026-04-01',amount:1000},
      {project:'',date:'2026-04-30',amount:-5500},
      {project:'',date:'2026-05-01',amount:-3000}
    ].map(row=>KC.newRecord({wallet:'cash',...row}))});KCApp.render();
  });
  await page.locator('[data-act=report-workspace][data-v=reader]').click();
  const breakdown=page.locator('.report-panel').filter({has:page.getByRole('heading',{name:'По проектам',exact:true})});
  const detail=page.locator('details.report-panel').filter({hasText:'Распределение расходов за период'});
  await detail.locator(':scope > summary').click();
  await detail.getByText(/Расходы по статьям/).click();
  const line=await detail.locator('.report-article').filter({hasText:'Аренда офиса'}).innerText();
  assert.match(line,/263\s139,54\s₽/);
  assert.match(line,/100\s₽/);
  assert.match(await breakdown.locator('.report-article').filter({hasText:'Демо В'}).innerText(),/55\s+₽\s+Прибыль\s+−46\s+₽\s+Предварительно/);
  assert.match(await page.locator('.report-check .pos').innerText(),/0\s+₽/);
  assert.match(await page.locator('.report-check .banner').innerText(),/нераспределённые/);
  const amounts=await breakdown.innerText();
  assert.match(amounts,/263\s139,54\s₽/);
  assert.match(amounts,/650\s441,17\s₽/);
  await page.addScriptTag({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-act=report-export]').click()]);
  const x=require('xlsx');
  const sheets=x.readFile(await file.path()).Sheets;
  const rows=x.utils.sheet_to_json(sheets['По проектам'],{header:1});
  assert.deepEqual(rows[1].slice(4,6),[650441.17,263139.54]);
  assert.equal(rows[2][6],134.56);
  assert.equal(rows[3][6],55);
  assert.equal(rows[3][8],'Предварительно');
  const check=x.utils.sheet_to_json(sheets['Контрольная сверка'],{header:1});
  assert.deepEqual(check.slice(1).map(row=>row[1]),[263141.54,134.56,55,30,263361.10,263361.10,0]);
  const monthly=x.utils.sheet_to_json(sheets['Постоянные расходы'],{header:1});
  assert.deepEqual(monthly.find(r=>r[1]==='Демо Б'),['2026-03','Демо Б',1.5,100,134.56,0]);
  assert.deepEqual(rows[1].slice(1,4),['2025-01-01','2026-03-03',427]);
  assert.deepEqual(rows[2].slice(1,4),['2026-03-05','2026-03-10',6]);
  assert.deepEqual(rows[3].slice(1,4),['2026-04-01','2026-04-01',1]);
  assert.deepEqual(rows.slice(1).map(row=>row[7]),['По операциям','По карточке','По операциям']);
  const move=project=>page.evaluate(project=>{
    const expense=KCApp.S.records.find(r=>r.amount===-3456);
    KCApp.commit({patches:[{id:expense.id,patch:{project}}]});
    KCApp.render();
  },project);
  const closed=breakdown.locator('.report-article').filter({hasText:'Демо Б'});
  await move('Демо Б');
  assert.match(await closed.innerText(),/Прямые расходы\s+35,56\s+₽\s+Косвенные расходы\s+100\s+₽/);
  await move('');
  assert.match(await closed.innerText(),/Косвенные расходы\s+134,56\s+₽/);
  await page.locator('.nav [data-v=projects]').click();
  await page.locator('[data-act=openproject][data-p="Демо А"]').click();
  const period=page.locator('#project-operation-period');
  assert.match(await period.innerText(),/Первая операция\s+01.01.2025\s+Последняя операция\s+03.03.2026/);
  assert.match(await period.innerText(),/427 кал/);
  console.log('Excel round trip and project periods passed');
  assert.deepEqual(errors,[]);
  console.log('Mobile: project amounts passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
