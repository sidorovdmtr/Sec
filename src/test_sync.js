// Проверка синхронизации на двух «устройствах» с общей фиктивной базой вместо Firestore.
// Реальный Firebase не используется: проверяется наша логика обмена и слияния.
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.resolve('dist/deploy/index.html');
let pass = 0, fail = 0;
const ok = (n, c, i) => { if (c) pass++; else { fail++; console.log('FAIL', n, i === undefined ? '' : JSON.stringify(i)); } };
const store = {};
const clone = (x) => JSON.parse(JSON.stringify(x));
function fsCall(op, a) {
  if (op === 'setDoc') { const [c, id] = a.path.split('/'); (store[c] = store[c] || {})[id] = clone(a.data); return null; }
  if (op === 'batchSet') { a.items.forEach(([p, d]) => { const [c, id] = p.split('/'); (store[c] = store[c] || {})[id] = clone(d); }); return null; }
  if (op === 'batchDelete') { a.paths.forEach((p) => { const [c, id] = p.split('/'); if (store[c]) delete store[c][id]; }); return null; }
  if (op === 'getDoc') { const [c, id] = a.path.split('/'); return (store[c] || {})[id] ? clone(store[c][id]) : null; }
  if (op === 'getDocs') { const docs = Object.values(store[a.path] || {}); const w = a.where; return clone(w ? docs.filter(d => (d[w[0]] || '') > w[2]) : docs); }
  throw new Error('op ' + op);
}
const FAKE = {
  app: `export function initializeApp(c){return {c}}`,
  auth: `export class GoogleAuthProvider{}; export function getAuth(){return {}}; export function onAuthStateChanged(a,cb){setTimeout(()=>cb({email:'t@example.com'}),0)}; export function signInWithRedirect(){}; export function signInWithPopup(){return Promise.resolve({})}`,
  fs: `const call=(o,a)=>window.__fsCall(o,a);
export function getFirestore(){return {}}
export function collection(db,name){return {path:name}}
export function doc(c,id){return {path:c.path+'/'+id}}
export function writeBatch(){const items=[],dels=[];return {set(r,d){items.push([r.path,d])},delete(r){dels.push(r.path)},async commit(){if(items.length)await call('batchSet',{items});if(dels.length)await call('batchDelete',{paths:dels})}}}
export function where(f,o,v){return [f,o,v]}
export function query(c,w){return {path:c.path,where:w}}
export async function getDocs(q){const docs=await call('getDocs',{path:q.path,where:q.where||null});return {forEach(fn){docs.forEach(d=>fn({data:()=>d}))}}}
export async function getDoc(r){const d=await call('getDoc',{path:r.path});return {exists:()=>!!d,data:()=>d}}
export async function setDoc(r,d){return call('setDoc',{path:r.path,data:d})}`
};
async function device(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.exposeFunction('__fsCall', async (op, a) => fsCall(op, a));
  await ctx.route(/^https?:/, (r) => {
    const u = r.request().url();
    const hdr = { 'access-control-allow-origin': '*', 'content-type': 'application/javascript' };
    if (/firebase-app\.js/.test(u)) return r.fulfill({ status: 200, headers: hdr, body: FAKE.app });
    if (/firebase-auth\.js/.test(u)) return r.fulfill({ status: 200, headers: hdr, body: FAKE.auth });
    if (/firebase-firestore\.js/.test(u)) return r.fulfill({ status: 200, headers: hdr, body: FAKE.fs });
    return r.abort();
  });
  await ctx.route(/config\.js$/, (r) => r.fulfill({ status: 200, headers: { 'content-type': 'application/javascript' }, body: "window.KC_CONFIG={allowProd:false,sw:false,firebase:{projectId:'fake'}};" }));
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('dialog', d => d.accept());
  await page.goto(FILE);
  return { ctx, page, errors };
}
const settle = (p) => p.waitForTimeout(1800).then(() => p.evaluate(() => window.KCApp && KCApp.setAdmin(true)));
(async () => {
  const browser = await chromium.launch();
  const A = await device(browser), B = await device(browser);
  await settle(A.page);
  ok('A connected', (await A.page.evaluate(() => KCApp.S.sync.state)) === 'online', await A.page.evaluate(() => KCApp.S.sync));

  // 1. A заполняет данные -> уходят в «облако»
  await A.page.click('button[data-act="seed"]'); await settle(A.page);
  const nA = await A.page.evaluate(() => KCApp.S.records.length);
  ok('records pushed', Object.keys(store.money_test_records || {}).length === nA, [nA, Object.keys(store.money_test_records || {}).length]);
  ok('meta docs pushed', !!(store.money_test_meta && store.money_test_meta.state && store.money_test_meta.decisions && store.money_test_meta.log), Object.keys(store.money_test_meta || {}));

  // 2. B подключается и получает всё
  await B.page.reload(); await settle(B.page);
  const nB = await B.page.evaluate(() => KCApp.S.records.length);
  ok('B pulled records', nB === nA, [nA, nB]);
  const catA = await A.page.evaluate(() => KCApp.S.meta.articles.length), catB = await B.page.evaluate(() => KCApp.S.meta.articles.length);
  ok('B pulled catalog', catA === catB && catB > 10, [catA, catB]);
  ok('B total equals A total', (await B.page.evaluate(() => KC.balances(KCApp.S.records).total)) === (await A.page.evaluate(() => KC.balances(KCApp.S.records).total)));

  // 3. B переименовывает статью -> A получает и название статьи, и обновлённые операции
  await B.page.click('.nav button[data-v="settings"]'); await B.page.evaluate(() => { KCApp.S.artListOpen = true; KCApp.S.logOpen = true; KCApp.render(); });
  await B.page.locator('button[data-act="art-open"]:has-text("Закупка материала")').first().click();
  await B.page.fill('#a-name', 'Закупка материалов');
  await B.page.click('button[data-act="art-save"]'); await settle(B.page);
  await A.page.reload(); await settle(A.page);
  const renamedA = await A.page.evaluate(() => ({ cat: KCApp.S.meta.articles.some(a => a.name === 'Закупка материалов') && !KCApp.S.meta.articles.some(a => a.name === 'Закупка материала'), recs: KCApp.S.records.filter(r => r.article === 'Закупка материалов').length, old: KCApp.S.records.filter(r => r.article === 'Закупка материала').length }));
  ok('A sees renamed article in catalog and records', renamedA.cat && renamedA.recs > 0 && renamedA.old === 0, renamedA);

  // 4. A завершает проект -> B видит статус
  await A.page.click('.nav button[data-v="projects"]'); await A.page.click('button[data-act="projmode"][data-v="list"]');
  const pname = await A.page.locator('#projlist .op[data-p]:not([data-p="__none__"])').first().getAttribute('data-p');
  await A.page.locator('#projlist .op[data-p]:not([data-p="__none__"])').first().click();
  const client = A.page.locator('#cf-client');
  await client.fill('Тестовый клиент');
  await client.evaluate(el => { el.setSelectionRange(2, 5); window.__projectRoot = document.querySelector('#main'); });
  await A.page.waitForFunction(() => KCApp.S.sync.state === 'online' && document.querySelector('#main') !== window.__projectRoot);
  const cursor = await client.evaluate(el => [document.activeElement === el, el.selectionStart, el.selectionEnd]);
  ok('project input keeps focus and selection after cloud sync', cursor[0] && cursor[1] === 2 && cursor[2] === 5, cursor);
  ok('project field synced while focused', store.money_test_meta.state.projects.some(p => p.key === pname && p.f.client === 'Тестовый клиент'));
  await A.page.click('#pcard button[data-act="pc-done"]'); await A.page.click('#pcard button[data-act="pc-useperiod"]');
  await A.page.click('#pcard button[data-act="pc-calc2"]'); await A.page.click('#pcard button[data-act="pc-save"]'); await A.page.click('#pcard button[data-act="pc-close"]'); await settle(A.page);
  await B.page.reload(); await settle(B.page);
  ok('B sees project done', await B.page.evaluate((n) => KCApp.S.meta.projects[n] && KCApp.S.meta.projects[n].status === 'done', pname));

  // 4b. лиды: A создаёт заявку и отправляет в долгострой, B видит; B превращает в проект, A видит проект и лид «won»
  await A.page.click('.nav button[data-v="leads"]'); await A.page.click('button[data-act="ld-new"]');
  await A.page.fill('#lp-name', 'Облачная заявка'); await A.page.fill('#lp-phone', '+7 900 000-00-01'); await A.page.click('button[data-act="ld-new-save"]');
  await A.page.click('#lcard button[data-act="ld-panel"][data-v="later"]'); await A.page.click('#lcard button[data-act="ld-later-do"]'); await A.page.click('#lcard button[data-act="ld-close"]'); await settle(A.page);
  await B.page.reload(); await settle(B.page);
  const bLead = await B.page.evaluate(() => { const l = Object.values(KCApp.S.meta.leads)[0]; return l ? { name: l.name, status: l.status, phone: l.f.phone } : null; });
  ok('B sees lead from A', bLead && bLead.name === 'Облачная заявка' && bLead.status === 'later' && bLead.phone === '+7 900 000-00-01', bLead);
  await B.page.evaluate(() => {
    const now = new Date().toISOString(); let l = Object.values(KCApp.S.meta.leads)[0];
    l = KC.leadBack(l, now);
    ['source:Сайт', 'next:2026-11-10', 'address:Краснодар', 'result:Хочет до зимы', 'priceFrom:300000'].forEach(x => { const i = x.indexOf(':'); l = KC.leadSetField(l, x.slice(0, i), x.slice(i + 1), now); });
    const r = KC.leadConvert(l, 'Облачный проект', KCApp.S.meta.projects, now);
    KCApp.S.meta.leads[l.id] = r.lead; KCApp.S.meta.projects['Облачный проект'] = r.project;
    KCApp.commit({}, 'create', 'лид стал проектом');
  });
  await settle(B.page);
  await A.page.reload(); await settle(A.page);
  const aSees = await A.page.evaluate(() => { const l = Object.values(KCApp.S.meta.leads)[0], p = KCApp.S.meta.projects['Облачный проект']; return { lead: l && l.status, key: l && l.projectKey, stage: p && p.stage, phone: p && p.f.phone, fromLead: p && p.lead && p.lead.name }; });
  ok('A sees the lead won and the project created on B', aSees.lead === 'won' && aSees.key === 'Облачный проект' && aSees.stage === 5 && aSees.phone === '+7 900 000-00-01' && aSees.fromLead === 'Облачная заявка', aSees);

  // 4c. задачи: A создаёт задачу в карточке проекта, B видит и закрывает, A видит закрытие с фактической датой
  await A.page.click('.nav button[data-v="tasks"]'); await A.page.click('button[data-act="tk-new"][data-ot=""]');
  await A.page.selectOption('#tf-owner', 'p:Облачный проект'); await A.page.fill('#tf-title', 'Облачная задача'); await A.page.selectOption('#tf-zone', 'shop'); await A.page.fill('#tf-remind', '2026-11-03T08:00'); await A.page.fill('#tf-comment', 'из A');
  await A.page.click('button[data-act="tk-save"]'); await A.page.click('#tcard button[data-act="tk-close"]'); await settle(A.page);
  await B.page.reload(); await settle(B.page);
  const bTask = await B.page.evaluate(() => { const t = Object.values(KCApp.S.meta.tasks)[0]; return t ? { title: t.title, zone: t.zone, owner: t.ownerKey, remind: t.remind, comment: t.comment, status: t.status } : null; });
  ok('B sees task from A with zone, card, reminder and comment', bTask && bTask.title === 'Облачная задача' && bTask.zone === 'shop' && bTask.owner === 'Облачный проект' && bTask.remind === '2026-11-03T08:00' && bTask.comment === 'из A' && bTask.status === 'open', bTask);
  await B.page.evaluate(() => { const t = Object.values(KCApp.S.meta.tasks)[0]; KCApp.S.meta.tasks[t.id] = KC.taskDone(t, new Date().toISOString()); KCApp.commit({}, 'create', 'задача выполнена'); });
  await settle(B.page);
  await A.page.reload(); await settle(A.page);
  const aTask = await A.page.evaluate(() => { const t = Object.values(KCApp.S.meta.tasks)[0]; return { status: t.status, doneAt: !!t.doneAt }; });
  ok('A sees the task done on B with fact date', aTask.status === 'done' && aTask.doneAt, aTask);

  // 5. решения по выписке: A загружает тестовую выписку, B решает, A видит
  await A.page.click('.nav button[data-v="settings"]'); await A.page.click('button[data-act="stab"][data-v="statements"]');
  await A.page.click('button[data-act="teststm"][data-w="alfa"]'); await settle(A.page);
  const open = await A.page.evaluate(() => KCApp.S.decisions.filter(d => !d.resolvedAt).length);
  ok('A has open decisions', open >= 1, open);
  await B.page.reload(); await settle(B.page);
  ok('B sees same open decisions', (await B.page.evaluate(() => KCApp.S.decisions.filter(d => !d.resolvedAt).length)) === open);
  await B.page.click('.nav button[data-v="settings"]'); await B.page.click('button[data-act="stab"][data-v="statements"]');
  await B.page.locator('.dec button[data-act="resolve"]').first().click(); await settle(B.page);
  await A.page.reload(); await settle(A.page);
  ok('A sees decision resolved on B', (await A.page.evaluate(() => KCApp.S.decisions.filter(d => !d.resolvedAt).length)) === open - 1);

  // 6. журнал содержит записи обоих устройств, записи не теряются
  const logs = await A.page.evaluate(() => KCApp.S.log.map(l => l.summary));
  ok('log has entries from both devices', logs.some(s => /переимен|изменена|Статья «Закупка материалов»/.test(s)) && logs.some(s => /Проект «/.test(s)), logs.slice(-6));
  // 7. оба устройства сошлись
  await B.page.reload(); await settle(B.page);
  const sig = (p) => p.evaluate(() => JSON.stringify([KCApp.S.records.length, KCApp.S.meta.articles.length, Object.keys(KCApp.S.meta.projects).length, KCApp.S.decisions.filter(d => !d.resolvedAt).length]));
  ok('devices converge', (await sig(A.page)) === (await sig(B.page)), [await sig(A.page), await sig(B.page)]);
  // 8. ссылка скрипта выписок: A сохраняет, B получает; B удаляет, и удаление доходит до A и не возвращается из облака
  const URLX = 'https://script.google.com/macros/s/TEST/exec?key=abc';
  await A.page.click('.nav button[data-v="settings"]'); await A.page.click('button[data-act="stab"][data-v="statements"]');
  await A.page.fill('#stm-url', URLX); await A.page.click('button[data-act="stmurlsave"]'); await settle(A.page);
  await B.page.reload(); await settle(B.page);
  ok('B got script url from cloud', (await B.page.evaluate(() => KCApp.S.meta.stmUrl)) === URLX);
  await B.page.click('.nav button[data-v="settings"]'); await B.page.click('button[data-act="stab"][data-v="statements"]'); await B.page.click('button[data-act="stmurlclear"]'); await settle(B.page);
  ok('B cleared url and sync did not bring it back', (await B.page.evaluate(() => KCApp.S.meta.stmUrl)) === '');
  await B.page.reload(); await settle(B.page);
  ok('B url still empty after reload', (await B.page.evaluate(() => KCApp.S.meta.stmUrl)) === '');
  await A.page.reload(); await settle(A.page);
  ok('A got the deletion', (await A.page.evaluate(() => KCApp.S.meta.stmUrl)) === '');
  // можно вставить новую ссылку, она тоже расходится
  const URL2 = 'https://script.google.com/macros/s/NEW/exec?key=xyz';
  await A.page.click('.nav button[data-v="settings"]'); await A.page.click('button[data-act="stab"][data-v="statements"]'); await A.page.fill('#stm-url', URL2); await A.page.click('button[data-act="stmurlsave"]'); await settle(A.page);
  await B.page.reload(); await settle(B.page);
  ok('new url reaches B', (await B.page.evaluate(() => KCApp.S.meta.stmUrl)) === URL2);
  // 9. сброс тестовой базы чистит и облако; записи не возвращаются; ссылка скрипта остаётся, список прочитанных файлов очищается
  await A.page.evaluate(() => { KCApp.S.meta.stmFiles['f|1|x'] = { name: 'old.xlsx', wallet: 'alfa', at: '2026-11-01T00:00:00Z', rows: 1 }; KCApp.commit({}); });
  await settle(A.page);
  ok('before reset cloud has records', Object.keys(store.money_test_records || {}).length > 0);
  await A.page.click('.nav button[data-v="settings"]'); await A.page.evaluate(() => { KCApp.S.artListOpen = true; KCApp.S.logOpen = true; KCApp.render(); }); await A.page.click('button[data-act="stab"][data-v="data"]');
  await A.page.click('button[data-act="resetTest"]'); await settle(A.page);
  ok('reset: cloud test records deleted', Object.keys(store.money_test_records || {}).length === 0, Object.keys(store.money_test_records || {}).length);
  ok('reset: cloud decisions cleared', !((store.money_test_meta || {}).decisions) || ((store.money_test_meta.decisions.decisions || []).length === 0));
  ok('reset: A empty and url kept', (await A.page.evaluate(() => KCApp.S.records.length)) === 0 && !!(await A.page.evaluate(() => KCApp.S.meta.stmUrl)));
  // второе устройство хранит свою локальную копию: сброс нужно сделать и на нём
  await B.page.click('.nav button[data-v="settings"]'); await B.page.evaluate(() => { KCApp.S.artListOpen = true; KCApp.S.logOpen = true; KCApp.render(); }); await B.page.click('button[data-act="stab"][data-v="data"]'); await B.page.click('button[data-act="resetTest"]'); await settle(B.page);
  await A.page.reload(); await settle(A.page); await B.page.reload(); await settle(B.page);
  ok('records do not come back to A and B', (await A.page.evaluate(() => KCApp.S.records.length)) === 0 && (await B.page.evaluate(() => KCApp.S.records.length)) === 0, [await A.page.evaluate(() => KCApp.S.records.length), await B.page.evaluate(() => KCApp.S.records.length)]);
  ok('processed files list cleared', (await A.page.evaluate(() => Object.keys(KCApp.S.meta.stmFiles).length)) === 0 && (await B.page.evaluate(() => Object.keys(KCApp.S.meta.stmFiles).length)) === 0);
  ok('script url kept on both devices', !!(await A.page.evaluate(() => KCApp.S.meta.stmUrl)) && !!(await B.page.evaluate(() => KCApp.S.meta.stmUrl)));
  ok('prod collections untouched by test reset', !Object.keys(store).some(k => /^money_prod_/.test(k)));
  ok('no js errors', A.errors.length === 0 && B.errors.length === 0, [A.errors, B.errors]);
  await browser.close();
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('CRASH', e); process.exit(2); });
