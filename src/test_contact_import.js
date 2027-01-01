// Проверяем экран импорта в изолированной сборке без подключения к Firebase.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fs=require('node:fs');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page=await browser.newPage({viewport:{width:360,height:800}});
    page.setDefaultTimeout(3000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const html=fs.readFileSync(__dirname+'/dist/artifact.html','utf8').replace('window.KCApp = {',`
      window.fixture=()=>{
        S.view='contacts';
        canImportCounterparties=()=>true; // Только внутри тестовой страницы с локальным хранилищем
        const records=['ТБМ','ООО ТБМ','Альфа','ИП Альфа'].map(counterparty=>({counterparty,amount:-100}));
        const groups=KCContacts.counterpartiesPlan(records,[],{});
        const singles=Array.from({length:20},(_,i)=>KCContacts.counterpartiesPlan([{counterparty:'Тест '+i,amount:10}],[],{})[0]);
        contactImport={user:Remote.user,groups:singles.concat(groups),page:0};
        render();
      };
      window.decisions=()=>KCContacts.importDecisions(contactImport.groups);
      window.KCApp = {`);
    const url='http://localhost:39133/';
    await page.route('**/*',r=>r.request().url()===url?r.fulfill({body:html,contentType:'text/html'}):r.abort());
    await page.goto(url);
    await page.waitForFunction(()=>window.KCApp);
    await page.evaluate(()=>window.fixture());
    const act=name=>page.locator('[data-act="contact-import-'+name+'"]').first();
    assert.match(await act('next').innerText(),/2 гр/);
    await act('confirm').click();
    assert(await act('merge').isVisible());
    assert(await act('merge').evaluate(el=>el.getBoundingClientRect().bottom<700));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await act('merge').click();
    await page.locator('[data-contact-import="name"]').fill('Общий контакт');
    await act('distinct').click();
    const decisions=await page.evaluate(()=>window.decisions());
    assert.equal(decisions.length,23);
    assert.equal(decisions.find(d=>d.name==='Общий контакт').keys.length,2);
    // Приостановим второй шаг до записи. Проверяем настоящий промежуточный экран.
    await page.evaluate(()=>{
      const digest=crypto.subtle.digest.bind(crypto.subtle);
      let calls=0;
      crypto.subtle.digest=async(...args)=>{
        if (++calls===2) await new Promise(resolve=>{window.resumeImport=resolve;});
        return digest(...args);
      };
    });
    await act('confirm').click();
    await page.waitForFunction(()=>window.resumeImport!==undefined);
    const panel=page.locator('#contact-import-progress');
    assert.match(await panel.innerText(),/Обработано 1 из 23/);
    assert.match(await panel.innerText(),/Создано 1/);
    assert.equal(await panel.locator('progress').getAttribute('value'),'1');
    assert.equal(await panel.locator('progress').getAttribute('max'),'23');
    assert.equal(await act('confirm').count(),0);
    await page.evaluate(()=>KCApp.render());
    assert.match(await panel.innerText(),/Обработано 1 из 23/);
    await page.evaluate(()=>window.resumeImport());
    await page.getByText(/Создано контактов: 23/).waitFor();
    assert.equal(await panel.count(),0);
    assert.equal(await act('next').count(),0);
    await page.evaluate(()=>window.fixture());
    await act('next').click();
    await act('separate').click();
    assert.match(await act('next').innerText(),/1 гр/);
    await act('next').click();
    await act('merge').click();
    assert.equal(await act('next').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Contact import OK');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
