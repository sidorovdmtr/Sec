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
    s.meta.projects['Демо Б']={...KC.crmNewCard(at),status:'done',result:{fixedAllocated:123450}};
    KCApp.commit({newRecords:[
      {project:'Демо А',date:'2025-01-01',amount:100},
      {project:'Демо А',date:'2026-03-01',amount:65044117},
      {project:'Демо А',date:'2026-03-03',amount:-26313954},
      {project:'Демо Б',date:'2026-03-06',amount:150},
      {project:'Демо Б',date:'2026-03-08',amount:-100}
    ].map(row=>KC.newRecord({wallet:'cash',...row}))});KCApp.render();
  });
  await page.locator('[data-act=report-workspace][data-v=reader]').click();
  const breakdown=page.locator('.report-panel').filter({has:page.getByRole('heading',{name:'По проектам',exact:true})});
  const amounts=await breakdown.innerText();
  assert.match(amounts,/263\s139,54\s₽/);
  assert.match(amounts,/650\s441,17\s₽/);
  await page.addScriptTag({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
  const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-act=report-export]').click()]);
  const x=require('xlsx');
  const sheets=x.readFile(await file.path()).Sheets;
  const rows=x.utils.sheet_to_json(sheets['По проектам'],{header:1});
  assert.deepEqual(rows[1].slice(4,6),[650441.17,263139.54]);
  assert.equal(rows[2][6],1234.5);
  console.log('Excel round trip passed');
  assert.deepEqual(errors,[]);
  console.log('Mobile: project amounts passed');
 }finally{await b.close();}
})().catch(err=>{console.error(err);process.exit(1);});
