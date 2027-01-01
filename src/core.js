/* Kubcrafter Деньги: ядро логики (без интерфейса). Работает в браузере и в Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- кошельки ---------- */
  // bank: есть выписка банка; ledger: главный учёт наш, выписка только сверяет (Промос)
  var WALLETS = [
    { id: 'alfa', name: 'Альфа-банк', bank: true, ledger: false },
    { id: 'cash', name: 'Наличные', bank: false, ledger: false },
    { id: 'promos', name: 'Промос', bank: true, ledger: true, note: 'по нашему учёту' },
    { id: 'credit', name: 'Кредитный счёт личных средств', bank: false, ledger: false, hidden: true }
  ];
  function wallet(id) { for (var i = 0; i < WALLETS.length; i++) if (WALLETS[i].id === id) return WALLETS[i]; return null; }

  /* ---------- деньги: храним в копейках (целое число) ---------- */
  // Разбираем десятичные разряды без умножения дроби на 100.
  // При точной половине сохраняем правило Math.round (к большему числу).
  function decimalKopecks(s) {
    var negative = s[0] === '-', parts = s.replace(/^[+-]/, '').split('.');
    var fraction = (parts[1] || '') + '00';
    var amount = Number(parts[0] + fraction.slice(0, 2));
    var remainder = fraction.slice(2);
    if (remainder[0] > '5' || (remainder[0] === '5' && (!negative || /[1-9]/.test(remainder.slice(1))))) amount++;
    return Number.isSafeInteger(amount) ? (negative ? -amount : amount) : NaN;
  }
  function parseMoney(v) {
    if (typeof v === 'number') {
      if (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER / 100) return NaN;
      if (Math.abs(v) < 0.005) return 0;
      return decimalKopecks(String(v));
    }
    if (v == null) return NaN;
    var s = String(v).replace(/[\s\u00A0\u202F]/g, '').replace(/[₽рР]|руб\.?/g, '').replace('\u2212', '-');
    // разделители: «1,215.00» (запятая тысяч, как в выписках Альфы), «1.215,00», «1215,50», «1215.50»
    var lastC = s.lastIndexOf(','), lastD = s.lastIndexOf('.');
    if (lastC >= 0 && lastD >= 0) {
      if (lastC > lastD) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, '');
    } else if (lastC >= 0) {
      if (/^[+-]?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, ''); else s = s.replace(',', '.');
    } else if (lastD >= 0 && /^[+-]?\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '');
    if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return NaN;
    return decimalKopecks(s);
  }
  function group(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0'); }
  function formatMoney(k, o) {
    o = o || {};
    k = Math.round(k);
    var neg = k < 0, abs = Math.abs(k), rub = Math.floor(abs / 100), kop = abs % 100;
    var s = group(rub) + (kop ? ',' + (kop < 10 ? '0' + kop : kop) : '') + '\u00A0₽';
    if (o.sign) return (neg ? '\u2212' : (k > 0 ? '+' : '')) + s;
    return (neg ? '\u2212' : '') + s;
  }

  /* ---------- даты (строки ГГГГ-ММ-ДД) ---------- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return isoDate(new Date()); }
  function parseISO(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function diffDays(a, b) { return Math.round((parseISO(a) - parseISO(b)) / 86400000); }
  function addDays(s, n) { var t = new Date(parseISO(s) + n * 86400000); return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()); }
  var MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var MONTHS_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  var WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  function monthKey(s) { return s.slice(0, 7); }
  function monthLabel(key) { var p = key.split('-'); return MONTHS_NOM[+p[1] - 1] + ' ' + p[0]; }
  function shiftMonth(key, n) { var p = key.split('-'); var m = (+p[0]) * 12 + (+p[1] - 1) + n; return Math.floor(m / 12) + '-' + pad((m % 12) + 1); }
  function dayLabel(s, t) {
    var p = s.split('-'), base = (+p[2]) + ' ' + MONTHS_GEN[+p[1] - 1];
    var d = diffDays(s, t);
    if (d === 0) return 'Сегодня, ' + base;
    if (d === -1) return 'Вчера, ' + base;
    return base + ', ' + WEEKDAYS[new Date(parseISO(s)).getUTCDay()];
  }
  function shortDate(s) { var p = s.split('-'); return (+p[2]) + ' ' + MONTHS_GEN[+p[1] - 1]; }
  function parseDateInput(v) {
    if (v == null || v === '') return '';
    // библиотека xlsx в некоторых поясах (Москва) отдаёт полночь как 23:59:43 предыдущего дня: прибавляем 10 минут, чтобы получить нужные сутки
    if (v instanceof Date && !isNaN(v)) return isoDate(new Date(v.getTime() + 10 * 60 * 1000));
    if (typeof v === 'number' && v > 20000 && v < 80000) { // серийный номер Excel
      var t = new Date(Math.round((v - 25569) * 86400000));
      return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
    }
    var s = String(v).trim(), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s))) return m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]);
    return '';
  }
  function validDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(parseISO(s)); }

  /* ---------- записи ---------- */
  function uid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function nowISO() { return new Date().toISOString(); }
  function isTransfer(r) { return r.kind === 'transfer_out' || r.kind === 'transfer_in'; }
  // вне отчётов и оборота: переводы и корректировки остатка (в остатки кошельков входят)
  var ADJUST_ARTICLE = 'корректировка остатка';
  function isOffReport(r) { return isTransfer(r) || (r.article || '').trim().toLowerCase() === ADJUST_ARTICLE; }
  // запись, ждущая выписку, всегда в остатке: старое состояние pending читаем как unconfirmed (Дмитрий, 01.11.2026)
  function bankStateOf(r) { return r.bankState === 'pending' ? 'unconfirmed' : r.bankState; }
  function typeOf(r) { return isTransfer(r) ? 'transfer' : (r.amount < 0 ? 'expense' : 'income'); }

  // статус банка: none (наличные), pending (старое название unconfirmed), unconfirmed (ждёт выписку, в остатке),
  // confirmed (подтверждено выпиской), absent (в периоде выписки, но в ней нет)
  function defaultBankState(walletId, source) {
    var w = wallet(walletId);
    if (!w || !w.bank) return 'none';
    if (source === 'bank' || source === 'import') return 'confirmed';
    return 'unconfirmed';
  }
  // Каноническая статья и её исторические варианты в справочнике.
  function furnitureSale(article) {
    return ['продажа мебели','продажи мебель','продажа мебель без ндс','продажа мебель с ндс']
      .includes(String(article || '').trim().toLowerCase().replace(/\s+/g,' '));
  }
  function isSalesAdvance(r) {
    return r.salesAdvance === true && r.amount > 0 && !isTransfer(r) && furnitureSale(r.article);
  }
  const materialCategories=Object.freeze({
    body:'Корпусной материал',front:'Фасад',top:'Столешница',hardware:'Фурнитура',
    supplies:'Расходники',otherMaterials:'Прочие материалы'
  });
  function materialArticle(article){
    return /^(?:(?:закупка|покупка|приобретение) )?материал(?:ы|а|ов)?$/.test(normText(article));
  }
  function mergeMaterialLocks(...sources){
    const out={};
    for(const source of sources)for(const [key,entry] of Object.entries(source||{})){
      if(!key.startsWith('supplier:')||typeof entry?.name!=='string'||typeof entry.updatedAt!=='string')continue;
      if(entry.category!==''&&!Object.hasOwn(materialCategories,entry.category))continue;
      if(!out[key]||entry.updatedAt>out[key].updatedAt)out[key]=entry;
    }
    return out;
  }
  function materialKey(r){
    return r.amount<0&&!isTransfer(r)&&Object.hasOwn(materialCategories,r.materialCategory)?r.materialCategory:'';
  }
  function newRecord(f) {
    var amt = Math.round(f.amount || 0), now = nowISO();
    return {
      id: f.id || uid(),
      kind: f.kind || (amt < 0 ? 'expense' : 'income'),
      ...(materialKey(f)?{materialCategory:f.materialCategory}:{}),
      ...(isSalesAdvance(f) ? {salesAdvance:true} : {}),
      wallet: f.wallet, amount: amt, date: f.date || today(), planned: !!f.planned,
      counterparty: (f.counterparty || '').trim(), ...(f.contactId ? {contactId:f.contactId} : {}), article: (f.article || '').trim(), project: (f.project || '').trim(),
      description: (f.description || '').trim(), accrualDate: f.accrualDate || '', docNo: f.docNo || '', order: f.order || '',
      source: f.source || 'phone', bankState: f.bankState || defaultBankState(f.wallet, f.source),
      bankKey: f.bankKey || '', bankDate: f.bankDate || '', bankPurpose: f.bankPurpose || '', pairId: f.pairId || '',
      autofill: f.autofill || '', extId: f.extId || '', note: f.note || '', absentAck: false,
      deleted: false, createdAt: now, updatedAt: now
    };
  }
  function validate(f) {
    var e = [];
    if (!wallet(f.wallet)) e.push('Не выбран кошелёк');
    if (!f.amount || !isFinite(f.amount) || Math.round(f.amount) === 0) e.push('Введите сумму');
    if (!validDate(f.date)) e.push('Неверная дата');
    return e;
  }
  function makeTransfer(f) {
    var abs = Math.abs(Math.round(f.amount)), pairId = uid(), d = f.date || today();
    var common = { date: d, planned: !!f.planned, description: f.description || '', source: f.source || 'phone', pairId: pairId };
    var out = newRecord(Object.assign({ kind: 'transfer_out', wallet: f.from, amount: -abs }, common));
    var inn = newRecord(Object.assign({ kind: 'transfer_in', wallet: f.to, amount: abs }, common));
    [out, inn].forEach(function (r) { var w = wallet(r.wallet); if (w && w.bank && r.source !== 'bank' && r.source !== 'import') r.bankState = 'unconfirmed'; });
    return [out, inn];
  }
  function validateTransfer(f) {
    var e = [];
    if (!wallet(f.from) || !wallet(f.to)) e.push('Выберите оба кошелька');
    else if (f.from === f.to) e.push('Кошельки должны отличаться');
    if (!f.amount || f.amount <= 0) e.push('Введите сумму');
    if (!validDate(f.date)) e.push('Неверная дата');
    return e;
  }
  function missingFields(r) {
    if (r.deleted || isTransfer(r)) return [];
    var m = [];
    if (!r.counterparty) m.push('контрагент');
    if (!r.article) m.push('статья');
    if (!r.project) m.push('проект');
    return m;
  }
  function unfilledCount(records) { var n = 0; records.forEach(function (r) { if (!r.deleted && missingFields(r).length) n++; }); return n; }
  // у части импортированных переводов в колонке пары стоит текст «пары не найдено»: это не номер пары
  function hasPair(r) { return !!r.pairId && r.pairId !== 'пары не найдено'; }
  function unpairedTransfers(records) { return records.filter(function (r) { return !r.deleted && isTransfer(r) && !hasPair(r); }); }

  /* ---------- остатки ---------- */
  function balances(records) {
    var by = {}; WALLETS.forEach(function (w) { by[w.id] = { id: w.id, name: w.name, hidden: !!w.hidden, note: w.note || '', balance: 0, unconfirmed: 0 }; });
    records.forEach(function (r) {
      if (r.deleted || r.planned) return;
      var w = wallet(r.wallet), a = by[r.wallet]; if (!w || !a) return;
      var st = bankStateOf(r);
      a.balance += r.amount;
      if (w.bank && (st === 'unconfirmed' || st === 'absent')) a.unconfirmed += r.amount;
    });
    var list = WALLETS.map(function (w) { return by[w.id]; });
    var total = 0;
    list.forEach(function (a) { if (!a.hidden) total += a.balance; });
    return { wallets: list, total: total };
  }

  /* ---------- поиск и фильтры ---------- */
  function matchToken(r, tok) {
    var t = tok.toLowerCase(), fields = [r.counterparty, r.description, r.article, r.project, r.docNo, r.order];
    for (var i = 0; i < fields.length; i++) if (fields[i] && String(fields[i]).toLowerCase().indexOf(t) >= 0) return true;
    var digits = tok.replace(/[\s\u00A0]/g, '').replace(',', '.');
    if (/^\d+(\.\d{1,2})?$/.test(digits)) {
      var abs = Math.abs(r.amount);
      if (digits.indexOf('.') >= 0) return (abs / 100).toFixed(2).indexOf(digits) >= 0;
      return String(Math.floor(abs / 100)).indexOf(digits) >= 0;
    }
    return false;
  }
  function matchQuery(r, q) {
    var toks = (q || '').trim().split(/\s+/).filter(Boolean);
    for (var i = 0; i < toks.length; i++) if (!matchToken(r, toks[i])) return false;
    return true;
  }
  function filterRecords(records, o) {
    o = o || {};
    return records.filter(function (r) {
      if (r.deleted && !o.includeDeleted) return false;
      if (o.month && monthKey(r.date) !== o.month) return false;
      if (o.type && o.type !== 'all' && typeOf(r) !== o.type) return false;
      if (o.project != null && o.project !== '' && (r.project || '') !== (o.project === '__none__' ? '' : o.project)) return false;
      if (o.wallet && r.wallet !== o.wallet) return false;
      if (o.unfilled && !missingFields(r).length) return false;
      if (o.query && !matchQuery(r, o.query)) return false;
      return true;
    }).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0); });
  }
  function groupByDay(records) {
    var out = [], idx = {};
    records.forEach(function (r) { if (!(r.date in idx)) { idx[r.date] = out.length; out.push({ date: r.date, items: [] }); } out[idx[r.date]].items.push(r); });
    return out;
  }

  /* ---------- подсказки по истории ---------- */
  function lc(s) { return (s || '').toLowerCase(); }
  function suggestFrom(records, getter, q, limit, filter) {
    var map = {}, ql = lc(q);
    records.forEach(function (r) {
      if (r.deleted || isTransfer(r) || (filter && !filter(r))) return;
      var v = getter(r); if (!v) return;
      var k = lc(v), m = map[k] || (map[k] = { name: v, count: 0, last: '' });
      m.count++; if (r.date > m.last) m.last = r.date;
    });
    var arr = Object.keys(map).map(function (k) { return map[k]; });
    if (ql) arr = arr.filter(function (m) { return lc(m.name).indexOf(ql) >= 0; });
    arr.sort(function (a, b) {
      var sa = ql && lc(a.name).indexOf(ql) === 0 ? 0 : 1, sb = ql && lc(b.name).indexOf(ql) === 0 ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (a.count !== b.count) return b.count - a.count;
      if (a.last !== b.last) return a.last < b.last ? 1 : -1;
      return a.name < b.name ? -1 : 1;
    });
    return arr.slice(0, limit || 6).map(function (m) { return m.name; });
  }
  function suggestCounterparties(records, q, limit) { return suggestFrom(records, function (r) { return r.counterparty; }, q, limit); }
  function suggestArticles(records, q, sign, limit) { return suggestFrom(records, function (r) { return r.article; }, q, limit, function (r) { return !sign || (r.amount < 0) === (sign < 0); }); }
  function suggestProjects(records, q, limit) { return suggestFrom(records, function (r) { return r.project; }, q, limit || 8); }
  // статья, которую чаще всего ставили этому контрагенту
  function suggestArticleFor(records, counterparty, sign) {
    var c = lc(counterparty); if (!c) return null;
    var map = {};
    records.forEach(function (r) {
      if (r.deleted || isTransfer(r) || !r.article || lc(r.counterparty) !== c) return;
      if (sign && (r.amount < 0) !== (sign < 0)) return;
      var m = map[r.article] || (map[r.article] = { article: r.article, count: 0, last: '' });
      m.count++; if (r.date > m.last) m.last = r.date;
    });
    var best = null;
    Object.keys(map).forEach(function (k) { var m = map[k]; if (!best || m.count > best.count || (m.count === best.count && m.last > best.last)) best = m; });
    return best ? best.article : null;
  }

  /* ---------- проекты (срезы) ---------- */
  function projectStats(records) {
    var map = {};
    records.forEach(function (r) {
      if (r.deleted || r.planned || isOffReport(r)) return;
      var key = r.project || '', m = map[key] || (map[key] = { project: key, income: 0, expense: 0 });
      if (r.amount > 0) m.income += r.amount; else m.expense += -r.amount;
    });
    var arr = Object.keys(map).map(function (k) {
      var m = map[k]; m.profit = m.income - m.expense; m.margin = m.income > 0 ? m.profit / m.income : null; return m;
    });
    arr.sort(function (a, b) { if (!a.project !== !b.project) return a.project ? -1 : 1; return b.profit - a.profit; });
    var tot = { income: 0, expense: 0 };
    arr.forEach(function (m) { tot.income += m.income; tot.expense += m.expense; });
    tot.profit = tot.income - tot.expense;
    return { list: arr, total: tot };
  }


  /* ---------- справочник статей (номенклатура): виды деятельности, постоянные расходы ---------- */
  var ACTIVITIES = [
    { id: 'operating', name: 'Операционная' }, { id: 'investing', name: 'Инвестиционная' },
    { id: 'financing', name: 'Финансовая' }, { id: 'none', name: 'Не определена' }
  ];
  function activityName(id) { for (var i = 0; i < ACTIVITIES.length; i++) if (ACTIVITIES[i].id === id) return ACTIVITIES[i].name; return ACTIVITIES[3].name; }
  function validActivity(id) { for (var i = 0; i < ACTIVITIES.length; i++) if (ACTIVITIES[i].id === id) return id; return 'none'; }
  // виды деятельности по статьям из файла «Статьи и виды деятельности» (утверждено 31.10.2026); применяются только к новым статьям
  var DEFAULT_ACTIVITY = {
    'административные подрядчики': 'operating', 'аренда офиса': 'operating', 'возвраты от поставщиков': 'operating', 'закупка материала': 'operating',
    'зарплата административного персонала': 'operating', 'зарплата коммерческого персонала': 'operating', 'зарплата производственного персонала': 'operating',
    'маркетинговые подрядчики': 'operating', 'налоги': 'operating', 'нераспределенные расходы': 'operating', 'нераспределённые расходы': 'operating', 'обучение персонала': 'operating',
    'оплата рекламных систем': 'operating', 'поиск и найм персонала': 'operating', 'представительские расходы': 'operating', 'продажа мебель без ндс': 'operating',
    'продажа мебель с ндс': 'operating', 'продажи маркетплейс': 'operating', 'продажи мебель': 'operating', 'рко': 'operating', 'расходы на персонал': 'operating',
    'содержание офиса': 'operating', 'содержание цеха': 'operating', 'транспортные услуги': 'operating', 'услуги подрядчиков': 'operating',
    'покупка ос': 'investing', 'возврат кредитов и займов': 'investing', 'выдача кредитов и займов': 'investing',
    'лизинг': 'financing', 'оплаты по кредитам и займам': 'financing', 'получение кредитов и займов': 'financing', 'прочие поступл. от фин. операций': 'financing'
  };
  function defaultActivity(name) { return DEFAULT_ACTIVITY[lc(name).trim()] || 'none'; }
  var SYSTEM_ARTICLES = [{ name: 'Нераспределённые расходы', kind: 'expense' }, { name: 'Нераспределённые приходы', kind: 'income' }];
  function newArticle(f) {
    var kind = f.kind === 'income' ? 'income' : 'expense';
    return { id: f.id || uid(), name: (f.name || '').trim().replace(/\s+/g, ' '), kind: kind, activity: validActivity(f.activity), archived: !!f.archived, system: !!f.system, updatedAt: f.updatedAt || nowISO() };
  }
  function findArticle(catalog, name) {
    var n = lc(name).trim(); if (!n) return null;
    for (var i = 0; i < catalog.length; i++) if (lc(catalog[i].name) === n) return catalog[i];
    return null;
  }
  function validateArticleDraft(catalog, d, ignoreId) {
    var e = [], name = (d.name || '').trim().replace(/\s+/g, ' ');
    if (!name) e.push('Введите название статьи');
    else { var f = findArticle(catalog, name); if (f && f.id !== ignoreId) e.push('Такая статья уже есть'); }
    return e;
  }
  // добавляет недостающие статьи: системные и встреченные в записях (вид деятельности не определён)
  function ensureCatalog(catalog, records) {
    var have = {}, added = []; catalog.forEach(function (a) { have[lc(a.name)] = 1; });
    SYSTEM_ARTICLES.forEach(function (s) { if (!have[lc(s.name)]) { have[lc(s.name)] = 1; added.push(newArticle({ name: s.name, kind: s.kind, activity: 'none', system: true })); } });
    records.forEach(function (r) {
      if (r.deleted || !r.article || isTransfer(r)) return;
      var k = lc(r.article); if (have[k]) return; have[k] = 1;
      added.push(newArticle({ name: r.article, kind: r.amount < 0 ? 'expense' : 'income', activity: defaultActivity(r.article) }));
    });
    return added;
  }
  function articleUsage(records) {
    var m = {}; records.forEach(function (r) { if (!r.deleted && r.article && !isTransfer(r)) { var k = lc(r.article); m[k] = (m[k] || 0) + 1; } });
    return m;
  }
  // подсказки только из справочника: нужного вида (приход или расход), без архивных и системных
  function suggestCatalog(catalog, records, q, sign, limit) {
    var use = articleUsage(records), ql = lc(q).trim();
    var list = catalog.filter(function (a) { return !a.archived && !a.system && (!sign || (sign < 0) === (a.kind === 'expense')) && (!ql || lc(a.name).indexOf(ql) >= 0); });
    list.sort(function (a, b) {
      var sa = ql && lc(a.name).indexOf(ql) === 0 ? 0 : 1, sb = ql && lc(b.name).indexOf(ql) === 0 ? 0 : 1;
      if (sa !== sb) return sa - sb;
      var ua = use[lc(a.name)] || 0, ub = use[lc(b.name)] || 0; if (ua !== ub) return ub - ua;
      return a.name < b.name ? -1 : 1;
    });
    return list.slice(0, limit || 8).map(function (a) { return a.name; });
  }
  // слияние справочника с облаком: по id побеждает более поздняя правка; удалённые статьи хранятся метками; две статьи с одним названием схлопываются
  function mergeArticles(localArts, localDel, remoteArts, remoteDel) {
    var del = {}, now = nowISO();
    (localDel || []).concat(remoteDel || []).forEach(function (d) { del[d.id] = d.at || ''; });
    var map = {};
    (localArts || []).concat(remoteArts || []).forEach(function (a) {
      if (del[a.id] !== undefined) return;
      var cur = map[a.id]; if (!cur || (a.updatedAt || '') > (cur.updatedAt || '')) map[a.id] = a;
    });
    var list = Object.keys(map).sort().map(function (k) { return map[k]; }), seen = {}, out = [];
    list.forEach(function (a) {
      var k = lc(a.name);
      if (seen[k]) { del[a.id] = now; return; }
      seen[k] = 1; out.push(a);
    });
    var deleted = Object.keys(del).sort().map(function (id) { return { id: id, at: del[id] }; });
    return { articles: out, deleted: deleted };
  }
  // статусы проектов: объект по названию проекта; побеждает более поздняя правка
  function mergeProjects(local, remote) {
    var out = {}, k;
    function at(p) { return (p && (p.updatedAt || p.doneAt)) || ''; }
    for (k in (local || {})) out[k] = local[k];
    for (k in (remote || {})) {
      var mine = out[k], theirs = remote[k];
      var latest = !mine || at(theirs) > at(mine) ? theirs : mine;
      var l = mine && mine.trash, r = theirs && theirs.trash;
      // Удаление и восстановление объединяются отдельно от правок полей карточки.
      var trash = r && (!l || r.at > l.at || (r.at === l.at && r.deleted)) ? r : l;
      var localFocus = mine && mine.focus, remoteFocus = theirs && theirs.focus;
      var focus = remoteFocus && (!localFocus || remoteFocus.at > localFocus.at) ? remoteFocus : localFocus;
      if (trash && latest.trash !== trash) latest = Object.assign({}, latest, { trash: trash });
      if (focus && latest.focus !== focus) latest = Object.assign({}, latest, { focus: focus });
      var localShipment = mine && mine.shippingMark, remoteShipment = theirs && theirs.shippingMark;
      var shippingMark = remoteShipment && (!localShipment || remoteShipment.at > localShipment.at) ? remoteShipment : localShipment;
      out[k] = shippingMark && latest.shippingMark !== shippingMark ? Object.assign({}, latest, { shippingMark: shippingMark }) : latest;
    }
    return out;
  }
  function projectInTrash(pm) { return !!(pm && pm.trash && pm.trash.deleted); }
  function projectsToList(map) { return Object.keys(map || {}).sort().map(function (k) { return Object.assign({ key: k }, map[k]); }); }
  function projectsFromList(list) { var m = {}; (list || []).forEach(function (p) { var o = Object.assign({}, p); delete o.key; m[p.key] = o; }); return m; }

  /* ---------- CRM: стадии проектов (канбан). Данные лежат в meta.projects[название]: stage, f (поля карточки), hist ---------- */
  // Стадии 1–4 (лиды) живут на вкладке «Лиды»; в проектах цепочка начинается с договора. Номера сквозные, как в общей цепочке из 18 стадий.
  var CRM = {
    FIRST: 5, DONE: 18, LAST: 19,
    GROUPS: ['Договор и проект', 'Закупка и цех', 'Доставка и монтаж', 'Завершение'],
    STAGES: [
      { n: 5, name: 'Договор и предоплата', g: 0 }, { n: 6, name: 'Замер', g: 0 }, { n: 7, name: 'Техзадание', g: 0 }, { n: 8, name: 'Проектирование', g: 0 }, { n: 9, name: 'Согласование проекта', g: 0 },
      { n: 10, name: 'Закупка материалов', g: 1 }, { n: 11, name: 'Производство', g: 1 }, { n: 12, name: 'Доставка в цех', g: 1 }, { n: 13, name: 'Сборка', g: 1 },
      { n: 14, name: 'Доставка', g: 2 }, { n: 15, name: 'Монтаж', g: 2 }, { n: 16, name: 'Доделки', g: 2 },
      { n: 17, name: 'Нужен отзыв', g: 3 }, { n: 18, name: 'Сдано', g: 3 }, { n: 19, name: 'Рекламации', g: 3 }
    ],
    // что нужно заполнить, чтобы уйти с этой стадии вперёд (черновик; остальные переходы без обязательных полей)
    REQUIRED: { 5: ['contractNo', 'sum', 'prepay'], 6: ['measure'], 7: ['tz'], 8: ['projectDoc'], 9: ['estimate'], 13: ['install'], 15: ['act'] },
    FIELDS: [
      { title: 'Клиент', fields: [['client', 'Клиент', 'text'], ['phone', 'Телефон', 'text'], ['address', 'Адрес объекта', 'text'], ['resp', 'Ответственный', 'text'], ['source', 'Источник заказа', 'text']] },
      { title: 'Договор', fields: [['contractNo', 'Номер договора', 'text'], ['sum', 'Сумма договора, ₽', 'text'], ['prepay', 'Дата предоплаты', 'date'], ['contractDate', 'Дата заключения договора', 'date']] },
      { title: 'Сроки', fields: [['start', 'Начало изготовления', 'date'], ['workDays', 'Срок изготовления, раб. дней', 'text'], ['due', 'Дата сдачи (считается сама)', 'date'], ['measure', 'Дата замера', 'date'], ['install', 'Дата монтажа', 'date'], ['act', 'Акт подписан, дата', 'date']] },
      { title: 'Документы', fields: [['tz', 'Техзадание (ссылка или «есть»)', 'text'], ['projectDoc', 'Проект (ссылка или «есть»)', 'text'], ['estimate', 'Смета (ссылка или «есть»)', 'text']] },
      { title: 'Контакт', fields: [['next', 'Дата следующего контакта', 'date']] }
    ]
  };
  function crmStageInfo(n) { for (var i = 0; i < CRM.STAGES.length; i++) if (CRM.STAGES[i].n === n) return CRM.STAGES[i]; return CRM.STAGES[0]; }
  // Независимые планы по месяцам. При синхронизации выигрывает последняя правка месяца.
  function mergeSalesPlans(a,b) {
    var plans = {};
    [a,b].forEach(function(source) {
      Object.keys(source || {}).sort().forEach(function(month) {
        var row = source[month];
        if (!/^\d{4}-(0[1-9]|1[012])$/.test(month) || !row ||
            !Number.isSafeInteger(row.amount) || row.amount < 0 || !validISO(row.updatedAt)) return;
        var old = plans[month];
        if (!old || row.updatedAt > old.updatedAt || (row.updatedAt === old.updatedAt && row.amount > old.amount))
          plans[month] = {amount:row.amount, updatedAt:row.updatedAt};
      });
    });
    return plans;
    function validISO(s) {
      return typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
    }
  }

  // Одинаковый отбор платежей в карточке и в плане продаж.
  function projectReceipt(r, todayIso) {
    return r.project && !r.deleted && !r.planned && !isOffReport(r) &&
      Number.isSafeInteger(r.amount) && r.amount > 0 && exactProjectDate(r.date) && r.date <= todayIso;
  }
  // Ручное значение остаётся в f.sum. Итог пересчитывается и после исправления платежей.
  function contractInfo(card, lead, paid) {
    var raw=crmField(card,'sum').trim(), input=parseMoney(raw || leadField(lead,'sum'));
    var entered=Number.isSafeInteger(input) && input>0 ? input : null;
    return {entered:entered,total:Math.max(entered||0,paid||0)||null,
      source:paid>(entered||0)?'По поступлениям':raw?'Сумма из проекта':'Сумма из лида'};
  }
  function contractMap(records, projects, leads, todayIso) {
    var paid=new Map(), first=new Map(), won=new Map(), result=new Map();
    records.forEach(function(r){
      if(!projectReceipt(r,todayIso))return;
      paid.set(r.project,(paid.get(r.project)||0)+r.amount);
      if(!isSalesAdvance(r) && (!first.has(r.project)||r.date<first.get(r.project)))first.set(r.project,r.date);
    });
    Object.values(leads||{}).forEach(function(l){
      if(l.status==='won' && l.projectKey)won.set(l.projectKey,l);
    });
    new Set([...Object.keys(projects||{}),...paid.keys()]).forEach(function(name){
      var card=projects?.[name], lead=card?.lead ? leads?.[card.lead.id] || card.lead : won.get(name);
      result.set(name,{...contractInfo(card,lead,paid.get(name)),start:first.get(name)||'',paid:paid.get(name)||0});
    });
    return result;
  }
  function projectPayments(records, name, card, leads, todayIso) {
    var lead = card?.lead ? leads[card.lead.id] || card.lead :
      Object.values(leads).find(l => l.status === 'won' && l.projectKey === name);
    var paid=0, start='', last='';
    records.forEach(function(r){
      if(r.project!==name || !projectReceipt(r,todayIso))return;
      paid+=r.amount;
      if(!isSalesAdvance(r) && (!start || r.date<start))start=r.date;
      if(r.date>last)last=r.date;
    });
    var info=contractInfo(card,lead,paid), total=info.total;
    return {...info,start:start, end:start && paid===total ? last : '', paid:paid,
      remaining:total ? total-paid : null, percent:total ? paid/total*100 : null};
  }

  // В копейках. В хранилище остаются только планы, заданные вручную.
  function salesPlanAmount(plans,month) {
    return plans[month]?.amount ?? 2_000_000 * 100;
  }

  // Одна продажа на проект. Сначала ищем первое поступление за ВСЮ историю.
  function salesMonth(projects, plans, month, todayIso, leads, records) {
    var rows = [], missing = [], fact = 0, years = new Set();
    var linked = new Set(), contracts = contractMap(records,projects,leads,todayIso);
    Object.keys(projects).forEach(function(name) {
      var card = projects[name];
      if (!card) return;
      if (card.lead) linked.add(card.lead.id);
      if (projectInTrash(card)) return;
      var info=contracts.get(name), date=info.start, amount=info.total;
      if (!date) {
        if (amount > 0) missing.push({name:name, reason:info.paid?'Только аванс · ждём предоплату':'Нет поступлений по проекту'});
        return;
      }
      years.add(date.slice(0,4));
      if (date.slice(0,7) !== month) return;
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        missing.push({name:name, reason:'Укажите полную сумму договора'});
        return;
      }
      rows.push({name:name, date:date, amount:amount, source:info.source});
      fact += amount;
    });
    Object.values(leads).forEach(function(l) {
      if (l.status !== 'lost' && l.status !== 'won' && !linked.has(l.id) && parseMoney(leadField(l,'sum')) > 0)
        missing.push({name:l.name,leadId:l.id,reason:'Лид ещё не переведён в проект'});
    });
    rows.sort(function(a,b){return b.date.localeCompare(a.date) || a.name.localeCompare(b.name,'ru');});
    var plan = salesPlanAmount(plans,month);
    return {rows:rows, missing:missing, years:years, fact:fact, plan:plan, percent:plan ? fact / plan * 100 : null};
  }

  function crmFieldLabel(key) { for (var i = 0; i < CRM.FIELDS.length; i++) for (var j = 0; j < CRM.FIELDS[i].fields.length; j++) if (CRM.FIELDS[i].fields[j][0] === key) return CRM.FIELDS[i].fields[j][1]; return key; }
  // закрытый проект всегда «Сдано»; проект без стадии (все прежние) стоит на первой стадии
  function crmStage(pm) { if (pm && pm.status === 'done') return CRM.DONE; var s = pm && pm.stage; return s >= CRM.FIRST && s <= CRM.LAST ? s : CRM.FIRST; }
  const DEFAULT_WORK_DAYS = 35;
  function crmField(pm, k) {
    var v = pm?.f?.[k];
    if (k === 'workDays' && !String(v ?? '').trim()) return String(DEFAULT_WORK_DAYS);
    return v == null ? '' : String(v);
  }
  function crmMissing(pm, from, to) {
    var out = [];
    for (var s = from; s < to; s++) (CRM.REQUIRED[s] || []).forEach(function (k) { if (!crmField(pm, k).trim() && out.indexOf(k) < 0) out.push(k); });
    return out;
  }
  function addWorkDays(startIso, n) {
    if (!validDate(startIso) || !(n > 0)) return null;
    var cur = new Date(startIso + 'T00:00:00Z'), left = n;
    if (isNaN(cur.getTime()) || cur.toISOString().slice(0, 10) !== startIso) return null;
    while (left > 0) { cur.setUTCDate(cur.getUTCDate() + 1); var d = cur.getUTCDay(); if (d !== 0 && d !== 6) left--; }
    return cur.toISOString().slice(0, 10);
  }
  function crmWorkDays(pm) { var raw = crmField(pm, 'workDays').trim(), n = parseInt(raw, 10); return n > 0 && String(n) === raw ? n : 0; }
  // Расчётный срок виден в CRM, но не подменяет фактические даты в отчётах.
  function crmDeadlineStart(pm, first) {
    return crmField(pm,'start').trim() || crmField(pm,'prepay').trim() || first || '';
  }
  function crmManualDue(pm) {
    var due=crmField(pm,'due');
    if (!due || crmField(pm,'dueFromOperations')==='yes' || pm?.f?.manualDue) return due;
    // Ранние версии сохраняли расчёт по началу изготовления прямо в due.
    return pm?.f?.workDays && due===addWorkDays(crmField(pm,'start'),crmWorkDays(pm)) ? '' : due;
  }
  function crmScheduledDue(pm, first) {
    return crmManualDue(pm) || addWorkDays(crmDeadlineStart(pm,first),crmWorkDays(pm)) || '';
  }
  function crmDueAuto(pm,first) {
    return !crmManualDue(pm) && !!String(pm?.f?.workDays ?? '').trim() &&
      !!addWorkDays(crmDeadlineStart(pm,first),crmWorkDays(pm));
  }
  function crmSetField(pm, key, val, now, first) {
    var o = Object.assign({ status: 'work' }, pm); o.f = Object.assign({}, o.f); o.f[key] = val; o.updatedAt = now;
    if (key === 'due') {
      delete o.f.dueFromOperations;
      if (val) o.f.manualDue=true; else delete o.f.manualDue;
    }
    if ((key === 'start' || key === 'workDays') && o.f.dueFromOperations!=='yes') {
      if (crmField(o,'prepay') || first) {
        if (!crmManualDue(pm)) delete o.f.due;
        return o;
      }
      var due = addWorkDays(crmField(o, 'start'), crmWorkDays(o));
      if (due && String(o.f.workDays ?? '').trim()) { o.f.due = due; delete o.f.manualDue; }
      else if (crmDueAuto(pm) && !String(val ?? '').trim()) delete o.f.due;
    }
    return o;
  }
  // единая карточка: у каждого проекта из операций есть карточка на первой стадии
  function crmNewCard(now, note) { return { status: 'work', stage: CRM.FIRST, f: {}, hist: [{ at: now, t: note || 'Карточка создана' }], updatedAt: now }; }
  function projNorm(name) { return String(name || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim(); }
  // тот же проект, написанный иначе (регистр, пробелы, знаки): возвращает уже существующее название
  function findProjectName(records, projectsMeta, name) {
    var n = projNorm(name); if (!n) return null;
    var byNorm = null, cnt = {}, best = null;
    var keys = Object.keys(projectsMeta || {});
    if (keys.indexOf(name) >= 0) return name;
    keys.forEach(function (k) { if (!byNorm && projNorm(k) === n) byNorm = k; });
    if (byNorm) return byNorm;
    (records || []).forEach(function (r) { if (r.project && !r.deleted) cnt[r.project] = (cnt[r.project] || 0) + 1; });
    if (cnt[name]) return name;
    Object.keys(cnt).forEach(function (k) { if (projNorm(k) === n && (!best || cnt[k] > cnt[best])) best = k; });
    return best;
  }
  function suggestProjectNames(records, projectsMeta, q, limit) {
    var pseudo = Object.keys(projectsMeta || {}).filter(Boolean).map(function (k) { return { project: k, date: '', amount: 0 }; });
    return suggestFrom((records || []).concat(pseudo), function (r) { return r.project; }, q, limit || 8);
  }
  function crmMove(pm, to, now, note) {
    var o = Object.assign({ status: 'work' }, pm), from = crmStage(o);
    o.stage = to; o.updatedAt = now;
    o.hist = [{ at: now, t: 'Стадия: ' + crmStageInfo(from).name + ' → ' + crmStageInfo(to).name + (note ? ' (' + note + ')' : '') }].concat(o.hist || []).slice(0, 60);
    return o;
  }
  // рабочие дни (пн–пт) от a до b: начало не считается, конец считается; отрицательно, если b раньше a
  function workDaysBetween(a, b) {
    if (!validDate(a) || !validDate(b)) return null;
    var sign = 1; if (b < a) { var t = a; a = b; b = t; sign = -1; }
    var cur = new Date(a + 'T00:00:00Z'), end = new Date(b + 'T00:00:00Z'), n = 0;
    cur.setUTCDate(cur.getUTCDate() + 1);
    while (cur <= end) { var d = cur.getUTCDay(); if (d !== 0 && d !== 6) n++; cur.setUTCDate(cur.getUTCDate() + 1); }
    return sign * n;
  }
  // срок проекта: mode = none (даты не указаны), overdue, ok
  function crmTiming(pm, todayIso, first) {
    if (pm && pm.shippingMark && pm.shippingMark.shipped) return { mode: 'shipped', pct: null, days: null };
    var st = crmDeadlineStart(pm,first), due = crmScheduledDue(pm,first);
    if (!validDate(due)) return { mode: 'none', pct: 0, days: null };
    var left = workDaysBetween(todayIso, due);
    if (left < 0) return { mode: 'overdue', pct: 100, days: -left };
    var total = validDate(st) ? workDaysBetween(st, due) : crmWorkDays(pm);
    var pct = todayIso === due ? 100 : total > 0 ? Math.max(0, Math.min(100, Math.round((total - left) / total * 100))) : null;
    return { mode: 'ok', pct: pct, days: left };
  }
  // доска: проекты из операций и из карточек, по стадиям и группам; закрытые считаются отдельно и на доске не показываются
  function crmBoard(records, projectsMeta, o) {
    o = o || {};
    var todayIso = o.today || today(), q = (o.query || '').toLowerCase(), fin = {}, keys = {}, byStage = {}, done = 0, total = 0;
    var contracts=contractMap(o.receipts || records,projectsMeta,o.leads,todayIso);
    projectStats(records).list.forEach(function (m) { if (m.project) { fin[m.project] = m; keys[m.project] = 1; } });
    Object.keys(projectsMeta || {}).forEach(function (k) { if (k) keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      if (q && k.toLowerCase().indexOf(q) < 0) return;
      var pm = projectsMeta && projectsMeta[k];
      if (projectInTrash(pm)) return;
      var isDone = !!(pm && pm.status === 'done'); if (isDone) done++;
      var f = fin[k] || { income: 0, expense: 0, profit: 0, margin: null }, st = crmStage(pm), card = Object.assign({ key: k, stage: st, income: f.income, expense: f.expense, profit: f.profit, sum: (contracts.get(k)?.total || 0)/100, next: crmField(pm, 'next'), due: crmScheduledDue(pm,contracts.get(k)?.start), closed: isDone, doneAt: isDone ? (pm.doneAt || '') : '', net: isDone && pm.result ? pm.result.net : null }, crmTiming(pm, todayIso,contracts.get(k)?.start));
      (byStage[st] = byStage[st] || []).push(card); if (!isDone) total++;
    });
    Object.keys(byStage).forEach(function (s) {
      byStage[s].sort(function (a, b) { if (a.closed !== b.closed) return a.closed ? 1 : -1; if (a.closed) return a.doneAt < b.doneAt ? 1 : a.doneAt > b.doneAt ? -1 : a.key.localeCompare(b.key, 'ru'); if (!a.due !== !b.due) return a.due ? -1 : 1; if (a.due !== b.due) return a.due < b.due ? -1 : 1; return a.key.localeCompare(b.key, 'ru'); });
    });
    var groups = CRM.GROUPS.map(function (name, gi) {
      var stages = CRM.STAGES.filter(function (s) { return s.g === gi; }).map(function (s) { return { n: s.n, name: s.name, cards: byStage[s.n] || [] }; });
      return { name: name, stages: stages, count: stages.reduce(function (a, s) { return a + s.cards.filter(function (c) { return !c.closed; }).length; }, 0) };
    });
    return { groups: groups, done: done, total: total };
  }

  /* ---------- CRM: лиды (воронка до договора), долгострой, не прошли. Данные: meta.leads[id] ---------- */
  var LEADS = {
    STAGES: [{ n: 1, name: 'Новая заявка' }, { n: 2, name: 'Прогрев на встречу' }, { n: 3, name: 'Встреча назначена' }, { n: 4, name: 'После встречи' }],
    LATER: ['Перезвонить позже', '1й перезвон', '2й перезвон', '3й перезвон'],
    REASONS: ['Не распределены', 'Цена', 'Срок', 'Расположение', 'Заказчик', 'Другие', 'Ни разу не ответили'],
    // что нужно заполнить, чтобы уйти с этой стадии вперёд (и чтобы создать проект) — черновик
    REQUIRED: { 1: ['phone', 'source'], 2: ['next'], 3: ['address'], 4: ['result', 'priceFrom'] },
    FIELDS: [
      { title: 'Заявка', fields: [['name', 'Название заявки', 'text'], ['client', 'Клиент', 'text'], ['phone', 'Телефон', 'text'], ['source', 'Источник обращения', 'text'], ['address', 'Адрес объекта', 'text'], ['next', 'Дата следующего контакта', 'date'], ['sum', 'Сумма договора, ₽', 'text'], ['comment', 'Комментарий', 'text']] },
      { title: 'Заполнить во время разговора', fields: [['urgency', 'Срочность', 'text'], ['features', 'Особенности, которые нужно учесть', 'text'], ['important', 'Что важно при выборе', 'text'], ['size', 'Размер в расчёте цены', 'text'], ['materials', 'Материалы в расчёте цены', 'text'], ['priceFrom', 'Наша цена от, ₽', 'text'], ['priceTo', 'Наша цена до, ₽', 'text'], ['budget', 'Максимальный бюджет заказчика, ₽', 'text'], ['ready', 'Готовность к встрече', 'text'], ['result', 'Итог встречи', 'text']] }
    ]
  };
  function leadFieldLabel(key) { for (var i = 0; i < LEADS.FIELDS.length; i++) for (var j = 0; j < LEADS.FIELDS[i].fields.length; j++) if (LEADS.FIELDS[i].fields[j][0] === key) return LEADS.FIELDS[i].fields[j][1]; return key; }
  function leadStage(l) { var s = l && l.stage; return s >= 1 && s <= 4 ? s : 1; }
  function leadField(l, k) { if (k === 'name') return l && l.name ? String(l.name) : ''; var v = l && l.f ? l.f[k] : ''; return v == null ? '' : String(v); }
  function leadPush(o, text, now) { o.hist = [{ at: now, t: text }].concat(o.hist || []).slice(0, 60); }
  function newLead(name, f, now) { return { id: uid(), name: name || '', status: 'lead', stage: 1, f: Object.assign({}, f), hist: [{ at: now, t: 'Заявка создана' }], createdAt: now, updatedAt: now }; }
  function leadMissing(l, from, to) {
    var out = [];
    for (var s = from; s < to; s++) (LEADS.REQUIRED[s] || []).forEach(function (k) { if (!leadField(l, k).trim() && out.indexOf(k) < 0) out.push(k); });
    return out;
  }
  function leadSetField(l, k, v, now) {
    var o = Object.assign({}, l);
    if (k === 'name') o.name = v; else { o.f = Object.assign({}, o.f); o.f[k] = v; }
    o.updatedAt = now; return o;
  }
  function leadMove(l, to, now) {
    var o = Object.assign({}, l), from = leadStage(l);
    o.stage = to; o.updatedAt = now; leadPush(o, 'Стадия: ' + LEADS.STAGES[from - 1].name + ' → ' + LEADS.STAGES[to - 1].name, now); return o;
  }
  function leadToLater(l, laterIdx, next, now) {
    var o = Object.assign({}, l); o.status = 'later'; o.later = laterIdx; o.f = Object.assign({}, o.f, { next: next || '' }); o.updatedAt = now;
    leadPush(o, 'Долгострой: ' + LEADS.LATER[laterIdx] + (next ? ', связаться ' + next : ''), now); return o;
  }
  function leadToLost(l, reason, now) {
    var o = Object.assign({}, l); o.status = 'lost'; o.reason = reason; o.updatedAt = now; leadPush(o, 'Не прошёл: ' + reason, now); return o;
  }
  function leadBack(l, now) {
    var o = Object.assign({}, l); o.status = 'lead'; delete o.later; delete o.reason; o.updatedAt = now; leadPush(o, 'Возвращён в воронку', now); return o;
  }
  // лид становится проектом на первой стадии проектов; карточка и история переходят в проект, лид помечается «won»
  function leadConvert(l, projectKey, projectsMeta, now) {
    var key = String(projectKey || '').trim();
    if (l.status === 'won') return { error: 'Этот лид уже стал проектом «' + (l.projectKey || '') + '»' };
    if (!key) return { error: 'Укажите название проекта' };
    if (projectsMeta && projectsMeta[key]) return { error: 'Проект «' + key + '» уже есть: выберите другое название' };
    var miss = leadMissing(l, leadStage(l), 5);
    if (miss.length) return { error: 'Чтобы создать проект, заполните: ' + miss.map(leadFieldLabel).join(', '), missing: miss };
    var f = {}; ['client', 'phone', 'address', 'next', 'contactId', 'source', 'sum'].forEach(function (k) { var v = leadField(l, k); if (v) f[k] = v; });
    var project = { status: 'work', stage: CRM.FIRST, f: f, lead: { id: l.id, name: l.name, f: Object.assign({}, l.f) }, hist: [{ at: now, t: 'Создан из лида «' + (l.name || '') + '»' }].concat(l.hist || []).slice(0, 60), updatedAt: now };
    var lead = Object.assign({}, l); lead.status = 'won'; lead.projectKey = key; lead.updatedAt = now; leadPush(lead, 'Создан проект «' + key + '»', now);
    return { lead: lead, project: project };
  }
  function mergeLeads(local, remote) {
    var out = {}, k;
    for (k in (local || {})) out[k] = local[k];
    for (k in (remote || {})) if (!out[k] || (remote[k].updatedAt || '') > (out[k].updatedAt || '')) out[k] = remote[k];
    return out;
  }
  function leadsToList(map) { return Object.keys(map || {}).sort().map(function (k) { return map[k]; }); }
  function leadsFromList(list) { var m = {}; (list || []).forEach(function (l) { if (l && l.id) m[l.id] = l; }); return m; }
  function leadsBoard(leads, o) {
    o = o || {};
    var todayIso = o.today || today(), q = (o.query || '').toLowerCase(), byStage = {}, later = [], lost = [], won = 0, total = 0;
    Object.keys(leads || {}).forEach(function (id) {
      var l = leads[id];
      if (q && (leadField(l, 'name') + ' ' + leadField(l, 'client') + ' ' + leadField(l, 'phone')).toLowerCase().indexOf(q) < 0) return;
      if (l.status === 'won') { won++; return; }
      var next = leadField(l, 'next'), card = { id: l.id, name: l.name || 'Без названия', client: leadField(l, 'client'), phone: leadField(l, 'phone'), source: leadField(l, 'source'), next: next, late: !!next && next < todayIso, priceFrom: Number(leadField(l, 'priceFrom')) || 0, priceTo: Number(leadField(l, 'priceTo')) || 0, stage: leadStage(l), later: l.later, reason: l.reason || '', updatedAt: l.updatedAt || '' };
      if (l.status === 'later') later.push(card); else if (l.status === 'lost') lost.push(card); else { (byStage[card.stage] = byStage[card.stage] || []).push(card); total++; }
    });
    function byNext(a, b) { if (!a.next !== !b.next) return a.next ? -1 : 1; if (a.next !== b.next) return a.next < b.next ? -1 : 1; return a.name.localeCompare(b.name, 'ru'); }
    var stages = LEADS.STAGES.map(function (s) { return { n: s.n, name: s.name, cards: (byStage[s.n] || []).sort(byNext) }; });
    later.sort(byNext); lost.sort(function (a, b) { return a.updatedAt < b.updatedAt ? 1 : -1; });
    return { stages: stages, later: later, lost: lost, won: won, total: total };
  }
  /* ---------- CRM: задачи. Данные: meta.tasks[id]; задача привязана к карточке проекта (key = название) или лида (key = id) ---------- */
  var TASKS = {
    ZONES: [{ id: 'none', name: 'Не распределены' }, { id: 'shop', name: 'Цех' }, { id: 'office', name: 'Офис' }, { id: 'director', name: 'Директор' }, { id: 'contractors', name: 'Подрядчики' }],
    DEFAULT_ZONE: 'none'
  };
  function taskZone(id) { for (var i = 0; i < TASKS.ZONES.length; i++) if (TASKS.ZONES[i].id === id) return TASKS.ZONES[i]; return TASKS.ZONES[0]; }
  function taskPush(o, text, now) { o.hist = [{ at: now, t: text }].concat(o.hist || []).slice(0, 40); }
  function nowLocal() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function newTask(title, o, now) {
    o = o || {};
    var t = { id: uid(), title: String(title || '').trim(), desc: o.desc || '', zone: taskZone(o.zone).id, due: o.due || '', remind: o.remind || '', comment: o.comment || '', status: 'open', doneAt: '', hist: [], createdAt: now, updatedAt: now };
    if (o.ownerType === 'project' || o.ownerType === 'lead') { t.ownerType = o.ownerType; t.ownerKey = String(o.ownerKey || ''); } else { t.ownerType = ''; t.ownerKey = ''; }
    taskPush(t, 'Задача создана', now); return t;
  }
  function scheduleLeadContact(tasks, lead, now) {
    var id = 'lead-contact:' + lead.id, task = tasks[id], due = leadField(lead, 'next');
    if (!validDate(due)) {
      if (!task || task.status === 'done' || task.contactCancelled) return false;
      tasks[id] = Object.assign({},task,{contactCancelled:true,updatedAt:now});
      return true;
    }
    var title = 'Связаться с «' + (lead.name || 'Без названия') + '»';
    if (!task) {
      tasks[id] = Object.assign(newTask(title,{zone:'none',ownerType:'lead',ownerKey:lead.id,due:due},now),{id:id});
      return true;
    }
    if (task.title === title && task.due === due && !task.contactCancelled) return false;
    var updated = task.status === 'done' && task.due !== due ? taskReopen(task,now) : task;
    tasks[id] = Object.assign({},updated,{title:title,due:due,contactCancelled:false,updatedAt:now});
    return true;
  }
  function taskSet(t, k, v, now) {
    var o = Object.assign({}, t);
    if (k === 'zone') o.zone = taskZone(v).id; else o[k] = v;
    o.updatedAt = now; return o;
  }
  function taskSetOwner(t, type, key, now) {
    var o = Object.assign({}, t); o.ownerType = type === 'project' || type === 'lead' ? type : ''; o.ownerKey = o.ownerType ? String(key || '') : ''; o.updatedAt = now; return o;
  }
  // перенос на доске в другую зону: пишется в историю задачи
  function taskMoveZone(t, zone, now) {
    var z = taskZone(zone), o = Object.assign({}, t); if (z.id === taskZone(t.zone).id) return o;
    taskPush(o, 'Зона: ' + taskZone(t.zone).name + ' → ' + z.name, now); o.zone = z.id; o.updatedAt = now; return o;
  }
  // фактическая дата закрытия ставится сама
  function taskDone(t, now) { var o = Object.assign({}, t); o.status = 'done'; o.doneAt = now; o.updatedAt = now; taskPush(o, 'Выполнена', now); return o; }
  function taskReopen(t, now) { var o = Object.assign({}, t); o.status = 'open'; o.doneAt = ''; o.updatedAt = now; taskPush(o, 'Возвращена в работу', now); return o; }
  // будильник сработал: время напоминания наступило, задача не закрыта
  function taskAlarm(t, nowLoc) { return !!t && !t.contactCancelled && t.status !== 'done' && !!t.remind && t.remind <= (nowLoc || nowLocal()); }
  function taskLate(t, todayIso) { return !!t && !t.contactCancelled && t.status !== 'done' && !!t.due && t.due < (todayIso || today()); }
  function mergeTasks(local, remote) {
    var out = {}, k;
    for (k in (local || {})) out[k] = local[k];
    for (k in (remote || {})) {
      var mine = out[k], theirs = remote[k];
      var latest = !mine || (theirs.updatedAt || '') > (mine.updatedAt || '') ? theirs : mine;
      var localRank = mine && mine.priorityOrder, remoteRank = theirs.priorityOrder;
      var rank = remoteRank && (!localRank || remoteRank.at > localRank.at) ? remoteRank : localRank;
      out[k] = rank && latest.priorityOrder !== rank ? Object.assign({}, latest, {priorityOrder:rank}) : latest;
    }
    return out;
  }
  function tasksToList(map) { return Object.keys(map || {}).sort().map(function (k) { return map[k]; }); }
  function tasksFromList(list) { var m = {}; (list || []).forEach(function (t) { if (t && t.id) m[t.id] = t; }); return m; }
  function taskOwnerName(t, leads) {
    if (t.ownerType === 'project') return t.ownerKey || '';
    if (t.ownerType === 'lead') { var l = (leads || {})[t.ownerKey]; return l ? (l.name || 'Без названия') : ''; }
    return '';
  }
  function taskCmp(a, b) {
    if (!a.due !== !b.due) return a.due ? -1 : 1;
    if (a.due !== b.due) return a.due < b.due ? -1 : 1;
    return (a.createdAt || '') < (b.createdAt || '') ? -1 : 1;
  }
  function taskPriorityLists(tasks) {
    var groups = new Map();
    Object.values(tasks || {}).forEach(function (task) {
      if (task.status === 'done' || task.contactCancelled) return;
      var zone = taskZone(task.zone).id;
      if (!groups.has(zone)) groups.set(zone, []);
      groups.get(zone).push(task);
    });
    function rank(task) {
      var order = task.priorityOrder;
      return order && order.zone === taskZone(task.zone).id && Number.isSafeInteger(order.rank) && order.rank > 0 ? order.rank : Infinity;
    }
    groups.forEach(function (items) {
      items.sort(function (a,b) {
        return (rank(a) - rank(b)) || (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31') ||
          (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id);
      });
    });
    return groups;
  }
  function reorderTask(tasks, id, targetId, after, now) {
    var task = tasks[id], target = tasks[targetId];
    if (!task || !target || task.contactCancelled || target.contactCancelled || task.status === 'done' || target.status === 'done' || id === targetId ||
        taskZone(task.zone).id !== taskZone(target.zone).id) return false;
    var zone = taskZone(task.zone).id, items = taskPriorityLists(tasks).get(zone);
    var before = items.map(function (item) { return item.id; });
    items.splice(before.indexOf(id),1);
    var targetIndex = items.findIndex(function (item) { return item.id === targetId; });
    items.splice(targetIndex + (after ? 1 : 0),0,task);
    if (items.every(function (item,i) { return item.id === before[i]; })) return false;
    items.forEach(function (item,i) {
      var prev = item.priorityOrder;
      if (!prev || prev.rank !== i+1 || prev.zone !== zone) tasks[item.id] = Object.assign({},item,{priorityOrder:{rank:i+1,zone:zone,at:now}});
    });
    return true;
  }
  function taskView(t, o) {
    return { id: t.id, title: t.title || 'Без названия', desc: t.desc || '', zone: taskZone(t.zone).id, zoneName: taskZone(t.zone).name, due: t.due || '', remind: t.remind || '', comment: t.comment || '', status: t.status === 'done' ? 'done' : 'open', doneAt: t.doneAt || '', ownerType: t.ownerType || '', ownerKey: t.ownerKey || '', owner: taskOwnerName(t, o.leads), late: taskLate(t, o.today), alarm: taskAlarm(t, o.nowLocal), createdAt: t.createdAt || '' };
  }
  // задачи одной карточки: открытые по сроку, затем выполненные
  function tasksFor(tasks, type, key, o) {
    o = o || {};
    var all = Object.keys(tasks || {}).map(function (id) { return tasks[id]; }).filter(function (t) { return !t.contactCancelled && t.ownerType === type && t.ownerKey === key; }).map(function (t) { return taskView(t, o); });
    var open = all.filter(function (t) { return t.status === 'open'; }).sort(taskCmp), done = all.filter(function (t) { return t.status === 'done'; }).sort(function (a, b) { return a.doneAt < b.doneAt ? 1 : -1; });
    return { open: open, done: done, list: open.concat(done), alarms: open.filter(function (t) { return t.alarm; }).length };
  }
  // вкладка «Задачи»: фильтр по зоне ('all' или id зоны), статусу ('open'|'done') и тексту
  function tasksBoard(tasks, o) {
    o = o || {};
    var q = (o.query || '').toLowerCase(), zoneCounts = { all: 0 }, doneCount = 0, openCount = 0, items = [];
    TASKS.ZONES.forEach(function (z) { zoneCounts[z.id] = 0; });
    Object.keys(tasks || {}).forEach(function (id) {
      if (tasks[id].contactCancelled) return;
      var v = taskView(tasks[id], o);
      if (q && (v.title + ' ' + v.desc + ' ' + v.comment + ' ' + v.owner).toLowerCase().indexOf(q) < 0) return;
      if (v.status === 'done') doneCount++; else { openCount++; zoneCounts.all++; zoneCounts[v.zone]++; }
      if (v.status !== (o.status || 'open')) return;
      if (o.zone && o.zone !== 'all' && v.zone !== o.zone) return;
      items.push(v);
    });
    if ((o.status || 'open') === 'done') items.sort(function (a, b) { return a.doneAt < b.doneAt ? 1 : -1; });
    else {
      var priorities = new Map();
      taskPriorityLists(tasks).forEach(function (group) {
        group.forEach(function (task,i) { priorities.set(task.id,{rank:i+1,count:group.length}); });
      });
      items.forEach(function (item) {
        item.priority = priorities.get(item.id).rank;
        item.priorityCount = priorities.get(item.id).count;
      });
      items.sort(taskCmp);
      var visible = new Map();
      items.forEach(function (item) {
        if (!visible.has(item.zone)) visible.set(item.zone, []);
        visible.get(item.zone).push(item);
      });
      visible.forEach(function (group) { group.sort(function (a,b) { return b.priority-a.priority; }); });
      items = items.map(function (item) { return visible.get(item.zone).pop(); });
    }
    return { items: items, zoneCounts: zoneCounts, openCount: openCount, doneCount: doneCount };
  }
  /* ---------- Перенос из дашборда заказов (разовый): сверка названий, карточки, задачи ---------- */
  // стадии дашборда 1–11 идут подряд после нашей 4-й (5–15), 12 «Сдано» это наша 18; всё остальное — первая стадия
  var DASH_ZONES = { unassigned: 'none', workshop: 'shop', office: 'office', contractors: 'contractors' };
  function dashStage(n) { n = Number(n); if (n >= 1 && n <= 11 && n === Math.floor(n)) return n + 4; if (n === 12) return CRM.DONE; return CRM.FIRST; }
  function dashZone(z) { return DASH_ZONES[z] || TASKS.DEFAULT_ZONE; }
  function dashTokens(name) { return projNorm(name).split(' ').filter(function (t) { return t.length >= 6; }); }
  // кандидаты «возможно, тот же проект»: общее значимое слово (6+ букв), точное совпадение названия сюда не входит
  function dashSimilar(name, existingNames) {
    var tk = dashTokens(name), n = projNorm(name), out = [];
    existingNames.forEach(function (e) {
      if (projNorm(e) === n) return;
      var et = dashTokens(e), shared = tk.filter(function (t) { return et.indexOf(t) >= 0; }).length;
      if (shared) out.push({ name: e, shared: shared });
    });
    out.sort(function (a, b) { return b.shared - a.shared || a.name.localeCompare(b.name, 'ru'); });
    return out.slice(0, 6).map(function (x) { return x.name; });
  }
  function dashList(dash) { return (Array.isArray(dash) ? dash : (dash && dash.projects) || []).filter(function (p) { return p && String(p.name || '').replace(/\s+/g, ' ').trim(); }); }
  // overrides[i]: undefined — решать автоматически, '' — создать новую карточку, иначе — склеить с карточкой/проектом с этим названием
  function dashPlan(dash, projectsMeta, records, tasksMeta, overrides) {
    overrides = overrides || {}; projectsMeta = projectsMeta || {}; tasksMeta = tasksMeta || {};
    var list = dashList(dash), exist = {}, claimed = {}, byDashId = {}, items = new Array(list.length), order = list.map(function (p, i) { return i; });
    Object.keys(projectsMeta).forEach(function (k) { if (k) exist[k] = 1; });
    (records || []).forEach(function (r) { if (r.project && !r.deleted) exist[r.project] = 1; });
    Object.keys(projectsMeta).forEach(function (k) { var m = projectsMeta[k]; if (m && m.dashId) byDashId[m.dashId] = k; });
    var existNames = Object.keys(exist);
    // раньше начатый проект получает имя первым; пустая дата начала идёт в конец
    order.sort(function (a, b) { var sa = list[a].startDate || '', sb = list[b].startDate || ''; if (!sa !== !sb) return sa ? -1 : 1; return sa < sb ? -1 : sa > sb ? 1 : a - b; });
    function freeName(base) { var n = 2, nm = base + ' (' + n + ')'; while (claimed[projNorm(nm)] || exist[nm] || projectsMeta[nm]) { n++; nm = base + ' (' + n + ')'; } return nm; }
    order.forEach(function (i) {
      var p = list[i], src = String(p.name).replace(/\s+/g, ' ').trim(), notes = [], target = '', matched;
      if (Object.prototype.hasOwnProperty.call(overrides, i) && overrides[i] !== undefined) matched = overrides[i] || null; else if (p._id && byDashId[p._id]) matched = byDashId[p._id]; else matched = findProjectName(records, projectsMeta, src);
      var finalName = src;
      if (matched && claimed[projNorm(matched)]) { notes.push('Название повторяется в дашборде: карточка создана отдельно'); finalName = freeName(src); matched = null; }
      else if (!matched && claimed[projNorm(src)]) { notes.push('Название повторяется в дашборде: добавлено «(2)»'); finalName = freeName(src); }
      if (matched) { target = matched; finalName = matched; }
      claimed[projNorm(finalName)] = 1;
      var pm = target ? projectsMeta[target] : null, f = {}, again = !!(pm && p._id && pm.dashId === p._id);
      if (p.startDate) f.start = p.startDate; if (p.workDays) f.workDays = String(p.workDays); if (p.dueDate) f.due = p.dueDate;
      var auto = f.start && f.workDays ? addWorkDays(f.start, parseInt(f.workDays, 10)) : null;
      if (auto) { if (f.due && f.due !== auto) notes.push('Дата сдачи в дашборде отличается от расчёта по рабочим дням, взят расчёт'); f.due = auto; }
      var stage = dashStage(p.stage), keepStage = false;
      if (again) { keepStage = true; f = {}; }
      else if (pm && (pm.status === 'done' || (pm.stage && pm.stage !== CRM.FIRST))) { keepStage = true; if (crmStage(pm) !== stage) notes.push('Стадия в карточке («' + crmStageInfo(crmStage(pm)).name + '») осталась вашей'); }
      var keptF = [];
      if (pm && !again) Object.keys(f).slice().forEach(function (k) { var cur = String(pm.f?.[k] ?? '').trim(); if (cur) { if (cur !== f[k]) keptF.push(crmFieldLabel(k)); delete f[k]; } });
      if (keptF.length) notes.push('Оставлены ваши значения: ' + keptF.join(', '));
      var tasks = (p.tasks || []).filter(function (t) { return t && String(t.text || '').trim(); }).map(function (t, ti) {
        var id = 'dash-' + (p._id || 'i' + i) + '-' + (t.id || ti);
        return { id: id, text: String(t.text).trim(), done: !!t.done, zone: dashZone(t.zone), exists: !!tasksMeta[id] };
      });
      var sim = target ? [] : dashSimilar(src, existNames);
      items[i] = { i: i, srcName: src, name: finalName, target: target, action: target ? 'merge' : 'new', hasCard: !!pm, again: again, dashId: p._id || '', stage: stage, keepStage: keepStage, f: f, tasks: tasks, notes: notes, similar: sim, noDates: !p.startDate && !p.dueDate };
    });
    var t = { projects: items.length, merge: 0, create: 0, tasks: 0, tasksNew: 0, tasksSkip: 0, done: 0, open: 0, noDates: 0, withNotes: 0 };
    items.forEach(function (x) { if (x.action === 'merge') t.merge++; else t.create++; if (x.noDates) t.noDates++; if (x.notes.length) t.withNotes++; x.tasks.forEach(function (k) { t.tasks++; if (k.exists) t.tasksSkip++; else { t.tasksNew++; if (k.done) t.done++; else t.open++; } }); });
    return { items: items, totals: t };
  }
  function dashApply(plan, projectsMeta, tasksMeta, now) {
    var projects = Object.assign({}, projectsMeta), tasks = Object.assign({}, tasksMeta);
    plan.items.forEach(function (it) {
      var key = it.name, pm = projects[key], o, stName = crmStageInfo(it.stage).name;
      if (!pm) { o = crmNewCard(now, 'Создана из дашборда заказов'); o.stage = it.stage; o.f = Object.assign({}, it.f); o.updatedAt = now; }
      else if (it.again) { o = pm; }
      else {
        o = Object.assign({}, pm); o.f = Object.assign({}, pm.f, it.f); if (!it.keepStage) o.stage = it.stage;
        o.hist = [{ at: now, t: 'Склеено с дашбордом заказов' + (it.keepStage ? '' : ': стадия «' + stName + '»') }].concat(o.hist || []).slice(0, 60); o.updatedAt = now;
      }
      if (it.dashId) o.dashId = it.dashId;
      projects[key] = o;
      it.tasks.forEach(function (k) {
        if (tasks[k.id]) return;
        var t = newTask(k.text, { zone: k.zone, ownerType: 'project', ownerKey: key }, now);
        t.id = k.id; t.hist = [{ at: now, t: 'Перенесена из дашборда заказов' }];
        if (k.done) { t.status = 'done'; t.doneAt = ''; }
        tasks[k.id] = t;
      });
    });
    return { projects: projects, tasks: tasks };
  }
  function renameArticlePatches(records, oldName, newName) {
    var o = lc(oldName), out = [];
    records.forEach(function (r) { if (r.article && lc(r.article) === o && r.article !== newName) out.push({ id: r.id, patch: { article: newName } }); });
    return out;
  }
  function sampleCatalog() {
    var A = function (n, k, act) { return newArticle({ name: n, kind: k, activity: act }); };
    return [
      A('Продажа мебели', 'income', 'operating'), A('Возвраты от поставщиков', 'income', 'operating'), A('Проценты по вкладам', 'income', 'investing'), A('Кредиты и займы полученные', 'income', 'financing'),
      A('Закупка материала', 'expense', 'operating'), A('Услуги подрядчиков', 'expense', 'operating'), A('Аренда офиса', 'expense', 'operating'), A('Аренда цеха', 'expense', 'operating'),
      A('Зарплата производственного персонала', 'expense', 'operating'), A('Зарплата административного персонала', 'expense', 'operating'), A('Интернет и связь', 'expense', 'operating'),
      A('СММ специалист', 'expense', 'operating'), A('Содержание офиса', 'expense', 'operating'), A('Содержание цеха', 'expense', 'operating'), A('Оплата сервисов', 'expense', 'operating'),
      A('Налоги', 'expense', 'operating'), A('Покупка оборудования', 'expense', 'investing'), A('Погашение кредитов', 'expense', 'financing')
    ];
  }

  /* ---------- карточка проекта и завершение проекта ---------- */
  function exactProjectDate(date) {
    return typeof date === 'string' && validDate(date) && new Date(parseISO(date)).toISOString().slice(0,10) === date;
  }
  function projectOperationBounds(records, onlyProject) {
    var bounds = new Map();
    records.forEach(function (row) {
      if (!row.project || (onlyProject && row.project !== onlyProject) || row.deleted ||
          row.planned || isOffReport(row) || !exactProjectDate(row.date)) return;
      var dates = bounds.get(row.project) || [row.date, row.date];
      if (row.date < dates[0]) dates[0] = row.date;
      if (row.date > dates[1]) dates[1] = row.date;
      bounds.set(row.project, dates);
    });
    return bounds;
  }
  // Даты карточки имеют приоритет только как полная, корректная пара.
  function projectPeriod(card, bounds) {
    var start = crmField(card, 'start'), due = crmField(card, 'due');
    var first = bounds ? bounds[0] : '', last = bounds ? bounds[1] : '';
    var fromCard = exactProjectDate(start) && exactProjectDate(due) && start <= due;
    var from = fromCard ? start : first, to = fromCard ? due : last;
    return {first:first, last:last, from:from, to:to, fromCard:fromCard, valid:!!from && !!to,
      days:from && to ? diffDays(to,from) + 1 : null};
  }
  function projectOps(records, project) {
    return records.filter(function (r) { return !r.deleted && (r.project || '') === project; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  }
  // финансы проекта без постоянных расходов: фактические поступления, переменные (прямые) расходы по статьям
  function projectFinance(records, project) {
    var inc = 0, exp = 0, by = Object.create(null), first = '', last = '';
    records.forEach(function (r) {
      if (r.deleted || r.planned || isOffReport(r) || (r.project || '') !== project) return;
      if (r.amount > 0) { inc += r.amount; if (!first || r.date < first) first = r.date; if (!last || r.date > last) last = r.date; }
      else { exp += -r.amount; var k = r.article || 'Статья не указана'; by[k] = (by[k] || 0) + (-r.amount); }
    });
    var list = Object.keys(by).map(function (k) { return { article: k, sum: by[k] }; }).sort(function (a, b) { return b.sum - a.sum; });
    return { income: inc, variable: exp, byArticle: list, gross: inc - exp, margin: inc > 0 ? (inc - exp) / inc : null, firstPay: first, lastPay: last };
  }
  // Первый месяц всегда полный. Последний, если он другой, включаем с 15-го дня.
  function costMonths(from,to) {
    if (!exactProjectDate(from) || !exactProjectDate(to) || from > to) return null;
    var first=monthKey(from), end=monthKey(to);
    var excluded=first!==end && Number(to.slice(8))<15;
    return {first:first,last:excluded?shiftMonth(end,-1):end,excluded:excluded?end:''};
  }
  function costDates(card,bounds) {
    var dates=projectPeriod(card,bounds), saved=card?.result;
    if (saved && (saved.customPeriod || !dates.valid) && costMonths(saved.from,saved.to))
      return {from:saved.from,to:saved.to,valid:true};
    return dates;
  }
  function allocateMonth(records, month, eligible) {
    var from=month+'-01', to=addDays(shiftMonth(month,1)+'-01',-1), excludedIncome=0;
    var projects = new Map(), articles = new Map(), all = 0, generalIncome = 0, pool = 0, count = 0, incomeCount = 0;
    records.forEach(function (r) {
      if (r.deleted || r.planned || r.date < from || r.date > to || isOffReport(r) || !exactProjectDate(r.date)) return;
      var amount = Math.round(r.amount), linked = !!String(r.project || '').trim();
      if (amount > 0 && linked) {
        if (!eligible(r.project,month)) { excludedIncome+=amount; return; }
        var item = projects.get(r.project) || {name:r.project, income:0};
        item.income += amount;
        projects.set(r.project,item);
        all += amount;
        incomeCount++;
      } else if (amount > 0) generalIncome += amount;
      else if (amount < 0) {
        var name = r.article || 'Без статьи';
        var line = articles.get(name) || {name:name, direct:0, fixed:0};
        if (linked) line.direct -= amount;
        else { line.fixed -= amount; pool -= amount; count++; }
        articles.set(name,line);
      }
    });
    // Метод наибольших остатков сохраняет сумму распределения до копейки.
    var shares = Array.from(projects.values()), left = pool;
    var ranked = shares.map(function (item) {
      var product = BigInt(pool) * BigInt(item.income);
      item.allocated = Number(product / BigInt(all));
      left -= item.allocated;
      item.share = item.income / all;
      return {item:item, remainder:product % BigInt(all)};
    });
    ranked.sort(function (a,b) {
      if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
      return a.item.name < b.item.name ? -1 : a.item.name > b.item.name ? 1 : 0;
    });
    ranked.slice(0,left).forEach(function (row) { row.item.allocated++; });
    return {month:month, excludedIncome:excludedIncome, unallocated:all?0:pool, from:from, to:to, allIncome:all, generalIncome:generalIncome, fixedTotal:pool, fixedCount:count, incomeCount:incomeCount,
      projects:shares.sort(function (a,b) {return b.income-a.income;}),
      articles:Array.from(articles.values()).sort(function (a,b) {return b.fixed-a.fixed || b.direct-a.direct;})};
  }
  // Один общий расчёт на календарный месяц, включая открытые проекты.
  function monthlyLedger(records,cards,override) {
    var bounds=projectOperationBounds(records), ranges=new Map(), buckets=new Map(), cache=new Map();
    bounds.forEach(function (pair,name) {
      var dates=override && override.name===name ? override : costDates(cards?.[name],pair);
      ranges.set(name,costMonths(dates.from,dates.to));
    });
    records.forEach(function (row) {
      if (typeof row.date!=='string') return;
      var key=monthKey(row.date);
      if (!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(row);
    });
    function eligible(name,month) {
      var range=ranges.get(name);
      return range && range.first<=month && month<=range.last;
    }
    function period(from,to,forProject) {
      var range=costMonths(from,to);
      if (!range) throw new RangeError('Некорректный период расчёта');
      var last=forProject?range.last:monthKey(to);
      var projects=new Map(), articles=new Map();
      var total={from:from,to:to,excluded:forProject?range.excluded:'',months:[],allIncome:0,generalIncome:0,
        fixedTotal:0,fixedCount:0,incomeCount:0,excludedIncome:0,unallocated:0};
      for (var month=range.first;month<=last;month=shiftMonth(month,1)) {
        if (!cache.has(month)) cache.set(month,allocateMonth(buckets.get(month)||[],month,eligible));
        var m=cache.get(month);
        total.months.push(m);
        ['allIncome','generalIncome','fixedTotal','fixedCount','incomeCount','excludedIncome','unallocated'].forEach(function (k) {total[k]+=m[k];});
        m.projects.forEach(function (item) {
          var row=projects.get(item.name)||{name:item.name,income:0,allocated:0};
          row.income+=item.income; row.allocated+=item.allocated;
          projects.set(row.name,row);
        });
        m.articles.forEach(function (line) {
          var row=articles.get(line.name)||{name:line.name,direct:0,fixed:0};
          row.direct+=line.direct; row.fixed+=line.fixed;
          articles.set(row.name,row);
        });
        if (month===last) break;
      }
      total.projects=Array.from(projects.values()).sort(function (a,b) {return b.allocated-a.allocated;});
      total.articles=Array.from(articles.values()).sort(function (a,b) {return b.fixed-a.fixed || b.direct-a.direct;});
      return total;
    }
    return {period:period,bounds:bounds};
  }
  function allocationPeriod(records,from,to,cards,project) {
    var override=project?{name:project,from:from,to:to}:null;
    return monthlyLedger(records,cards,override).period(from,to,!!project);
  }
  // Факт из журнала сверяем независимо от помесячного распределения.
  function expenseCheck(records, cards, period) {
    var actual=0, closed=0, open=0;
    records.forEach(function (r) {
      if (r.deleted || r.planned || isOffReport(r) || !(r.amount<0) ||
          !(r.date>=period.from && r.date<=period.to)) return;
      actual-=Math.round(r.amount);
    });
    var direct=period.articles.reduce(function (sum,line) {return sum+line.direct;},0);
    period.projects.forEach(function (row) {
      if (cards[row.name]?.status==='done') closed+=row.allocated;
      else open+=row.allocated;
    });
    var total=direct+closed+open+period.unallocated;
    return {direct:direct,closed:closed,open:open,unallocated:period.unallocated,total:total,
      actual:actual,difference:actual-total};
  }
  function fixedAllocation(records, project, o) {
    return allocationFor(allocationPeriod(records,o.from,o.to,o.cards,project),project);
  }
  function allocationFor(period,project) {
    var item = period.projects.find(function (p) {return p.name === project;});
    return {from:period.from, to:period.to, mode:'monthly',excluded:period.excluded,unallocated:period.unallocated,
      months:period.months.map(function (m) {
        var entry=m.projects.find(function (p) {return p.name===project;});
        return {month:m.month,allIncome:m.allIncome,ownIncome:entry?.income||0,fixedTotal:m.fixedTotal,
          share:m.allIncome?(entry?.share||0):null,fixedAllocated:entry?.allocated||0,unallocated:m.unallocated};
      }), ownIncome:item ? item.income : 0,
      allIncome:period.allIncome, ordersCount:period.projects.length, incomeCount:period.incomeCount,
      share:period.months.length===1 && period.allIncome ? (item ? item.income/period.allIncome : 0) : null, fixedTotal:period.fixedTotal,
      fixedCount:period.fixedCount, fixedAllocated:item ? item.allocated : 0};
  }
  function projectResult(records, project, o) {
    var f = projectFinance(records, project), a = fixedAllocation(records, project, o);
    return financialResult(project,f,a);
  }
  function financialResult(project,f,a) {
    // Период определяет долю общих расходов. Все операции самого проекта входят в его итог.
    var inc = f.income;
    var net = inc - f.variable - a.fixedAllocated;
    return { project: project, income: inc, variable: f.variable, byArticle: f.byArticle, gross: inc - f.variable, margin: inc > 0 ? (inc - f.variable) / inc : null,
      alloc: a, net: net, netMargin: inc > 0 ? net / inc : null };
  }
  // Проекция на текущих операциях. Не меняет сохранённый снимок и дату закрытия.
  // Один проход по журналу для прямых сумм, один расчёт на каждый уникальный период.
  function liveProjects(records, projects, only) {
    var keys = only || Object.keys(projects);
    if (!keys.some(function (key) {return projects[key]?.status === 'done';})) return projects;
    var result = Object.create(null), ledger=monthlyLedger(records,projects), totals=new Map();
    projectStats(records).list.forEach(function (row) { totals.set(row.project,row); });
    keys.forEach(function (key) {
      var card = projects[key];
      if (!card) return;
      result[key] = card;
      if (card.status !== 'done' || !key) return;
      var saved = card.result || {}, dates = costDates(card,ledger.bounds.get(key));
      if (!dates.valid) return;
      var allocation = allocationFor(ledger.period(dates.from,dates.to,true),key);
      var stats = totals.get(key) || {income:0,expense:0};
      var current = financialResult(key,{income:stats.income,variable:stats.expense},allocation);
      result[key] = Object.assign({},card,{result:Object.assign({},allocation,{
        income:current.income,variable:current.variable,net:current.net,netMargin:current.netMargin,
        allocationRule:'live',customPeriod:!!saved.customPeriod
      })});
    });
    return result;
  }
  // Список всех поступлений периода для просмотра
  function periodIncomes(records, from, to) {
    return records.filter(function (r) { return !r.deleted && !r.planned && !isOffReport(r) && r.amount > 0 && r.date >= from && r.date <= to; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  }
  function expenseSumsByArticle(records, from, to) {
    var m = {}; records.forEach(function (r) { if (r.deleted || r.planned || isOffReport(r) || r.amount >= 0 || r.date < from || r.date > to) return; var k = r.article || ''; m[k] = (m[k] || 0) + (-r.amount); });
    return m;
  }
  function expenseArticles(records) {
    var map = {}; records.forEach(function (r) { if (!r.deleted && !isTransfer(r) && r.amount < 0 && r.article) map[r.article] = (map[r.article] || 0) + 1; });
    return Object.keys(map).sort(function (a, b) { return map[b] - map[a] || (a < b ? -1 : 1); });
  }

  /* ---------- выписки и сверка ---------- */
  var TRANSFER_RE = /перевод|внесени|снят|пополнени|выдач[аи]\s+налич/i;
  var COMMISSION_RE = /комисси/i;
  function normText(s) { return (s || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40); }
  function rowBaseKey(r) { return [r.date, r.amount, r.docNo || '', normText(r.counterparty)].join('|'); }
  function stampKeys(rows) { // ключ строки: дата|сумма|номер|контрагент, повторы внутри файла нумеруются
    var seen = {};
    rows.forEach(function (r) { var b = rowBaseKey(r); seen[b] = (seen[b] || 0) + 1; r.key = b + '#' + seen[b]; });
    return rows;
  }
  function recordFromBankRow(walletId, row) {
    var like = (TRANSFER_RE.test(row.purpose || '') || TRANSFER_RE.test(row.counterparty || '')) && !COMMISSION_RE.test(row.purpose || ''); // «Комиссия за переводы» не перевод
    return newRecord({
      source: 'bank', wallet: walletId, amount: row.amount, date: row.date, counterparty: row.counterparty, description: row.purpose,
      docNo: row.docNo, bankKey: row.key, bankState: 'confirmed', bankDate: row.date, bankPurpose: row.purpose,
      kind: like ? (row.amount < 0 ? 'transfer_out' : 'transfer_in') : undefined,
      article: like ? '' : (row.amount < 0 ? 'Нераспределённые расходы' : 'Нераспределённые приходы'),
      note: like ? 'нет пары' : ''
    });
  }
  function confirmPatch(rec, row) {
    return { id: rec.id, patch: { bankState: 'confirmed', bankKey: row.key, bankDate: row.date, bankPurpose: row.purpose || '', docNo: rec.docNo || row.docNo || '' } };
  }
  function reconcile(o) {
    var records = o.records, walletId = o.wallet, tol = o.tolerance == null ? 4 : o.tolerance, w = wallet(walletId);
    var rows = stampKeys(o.rows.map(function (r) { return { date: r.date, amount: r.amount, counterparty: r.counterparty || '', purpose: r.purpose || '', docNo: r.docNo || '' }; }));
    var ignored = {}; (o.ignored || []).concat(o.skipKeys || []).forEach(function (k) { ignored[k] = 1; });
    var res = { patches: [], newRecords: [], decisions: [], period: null, stats: { rows: rows.length, duplicates: 0, matched: 0, added: 0, decisions: 0, absent: 0, onlyInBank: 0 } };
    if (!rows.length) return res;
    var known = {}; records.forEach(function (r) { if (r.bankKey) known[r.bankKey] = 1; });
    var pmin = rows[0].date, pmax = rows[0].date;
    rows.forEach(function (r) { if (r.date < pmin) pmin = r.date; if (r.date > pmax) pmax = r.date; });
    res.period = { from: pmin, to: pmax };
    var fresh = rows.filter(function (r) { if (known[r.key] || ignored[r.key]) { res.stats.duplicates++; return false; } return true; });
    var pool = records.filter(function (r) { return !r.deleted && !r.planned && r.wallet === walletId && (r.bankState === 'pending' || r.bankState === 'unconfirmed' || r.bankState === 'absent'); });
    var cands = fresh.map(function (row) {
      return pool.filter(function (r) { return r.amount === row.amount && Math.abs(diffDays(row.date, r.date)) <= tol; })
        .sort(function (a, b) { return Math.abs(diffDays(row.date, a.date)) - Math.abs(diffDays(row.date, b.date)); });
    });
    var recDeg = {}; cands.forEach(function (list) { list.forEach(function (r) { recDeg[r.id] = (recDeg[r.id] || 0) + 1; }); });
    var touched = {};
    // уже подтверждённые записи без ключа выписки (например, из сводной таблицы): строка с той же суммой и датой привязывается к ним, а не добавляется заново
    var confirmedPool = records.filter(function (r) { return !r.deleted && !r.planned && r.wallet === walletId && r.bankState === 'confirmed' && !r.bankKey; });
    var usedConfirmed = {};
    fresh.forEach(function (row, i) {
      var list = cands[i];
      if (!list.length) {
        for (var ci = 0; ci < confirmedPool.length; ci++) {
          var c = confirmedPool[ci];
          if (!usedConfirmed[c.id] && c.amount === row.amount && c.date === row.date) {
            usedConfirmed[c.id] = 1; res.patches.push({ id: c.id, patch: { bankKey: row.key, bankDate: row.date, bankPurpose: row.purpose || '' } });
            res.stats.matched++; res.stats.linked = (res.stats.linked || 0) + 1; return;
          }
        }
        // банк пишет комиссию за день одной строкой, а в учёте она разбита по платежам («Комиссия за перевод … N 324 от …»):
        // привязываем группу, если это записи того же дня и кошелька, а их сумма ровно равна строке выписки
        if (COMMISSION_RE.test(row.purpose || '') || COMMISSION_RE.test(row.counterparty || '')) {
          var group = records.filter(function (r) {
            return !r.deleted && !r.planned && r.wallet === walletId && r.date === row.date && !r.bankKey && !usedConfirmed[r.id] && !isTransfer(r) &&
              (r.amount < 0) === (row.amount < 0) && COMMISSION_RE.test((r.description || '') + ' ' + (r.bankPurpose || '')) &&
              (r.bankState === 'confirmed' || r.bankState === 'pending' || r.bankState === 'unconfirmed');
          });
          var sum = 0; group.forEach(function (r) { sum += r.amount; });
          if (group.length >= 2 && sum === row.amount) {
            group.forEach(function (r) { usedConfirmed[r.id] = 1; touched[r.id] = 1; res.patches.push({ id: r.id, patch: { bankState: 'confirmed', bankKey: row.key, bankDate: row.date, bankPurpose: row.purpose || '' } }); });
            res.stats.matched++; res.stats.linked = (res.stats.linked || 0) + 1; res.stats.commissionGroups = (res.stats.commissionGroups || 0) + 1; return;
          }
        }
      }
      if (list.length === 1 && recDeg[list[0].id] === 1) {
        res.patches.push(confirmPatch(list[0], row)); touched[list[0].id] = 1; res.stats.matched++;
      } else if (list.length >= 1) {
        list.forEach(function (r) { touched[r.id] = 1; });
        res.decisions.push({ id: uid(), type: 'choose', wallet: walletId, row: row, candidates: list.map(function (r) { return r.id; }), createdAt: nowISO() });
        res.stats.decisions++;
      } else if (w && w.ledger) {
        res.decisions.push({ id: uid(), type: 'only_in_bank', wallet: walletId, row: row, createdAt: nowISO() });
        res.stats.onlyInBank++; res.stats.decisions++;
      } else {
        res.newRecords.push(recordFromBankRow(walletId, row)); res.stats.added++;
      }
    });
    if (w && w.ledger) {
      pool.forEach(function (r) {
        if (r.bankState !== 'unconfirmed' || touched[r.id]) return;
        if (r.date >= pmin && r.date <= pmax) {
          res.patches.push({ id: r.id, patch: { bankState: 'absent' } });
          res.decisions.push({ id: uid(), type: 'absent', wallet: walletId, recId: r.id, createdAt: nowISO() });
          res.stats.absent++; res.stats.decisions++;
        }
      });
    }
    return res;
  }
  // choice: {recId} | 'new' | 'add' | 'ignore' | 'keep' | 'delete'
  function resolveDecision(d, choice, records) {
    var out = { patches: [], newRecords: [], ignoredKeys: [] };
    function rec(id) { for (var i = 0; i < records.length; i++) if (records[i].id === id) return records[i]; return null; }
    if (d.type === 'choose') {
      if (choice && choice.recId) {
        var r = rec(choice.recId);
        // запись уже привязана к другой строке выписки: вторую строку добавляем как новую, чтобы не потерять первую привязку
        if (r && r.bankKey) out.newRecords.push(recordFromBankRow(d.wallet, d.row));
        else if (r) out.patches.push(confirmPatch(r, d.row));
      }
      else if (choice === 'new') out.newRecords.push(recordFromBankRow(d.wallet, d.row));
    } else if (d.type === 'only_in_bank') {
      if (choice === 'add') out.newRecords.push(recordFromBankRow(d.wallet, d.row));
      else if (choice === 'ignore') out.ignoredKeys.push(d.row.key);
    } else if (d.type === 'absent') {
      if (choice === 'keep') out.patches.push({ id: d.recId, patch: { absentAck: true } });
      else if (choice === 'delete') out.patches.push({ id: d.recId, patch: { deleted: true } });
    }
    return out;
  }

  /* ---------- слияние с облаком: решения по выпискам, журнал, история загрузок ---------- */
  function mergeDecisions(local, remote) {
    var m = {};
    (local || []).concat(remote || []).forEach(function (d) { var c = m[d.id]; if (!c || (!c.resolvedAt && d.resolvedAt)) m[d.id] = d; });
    return Object.keys(m).sort().map(function (k) { return m[k]; });
  }
  function mergeLog(local, remote, cap) {
    var m = {};
    (local || []).concat(remote || []).forEach(function (l) { m[l.id] = l; });
    var arr = Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : (a.id < b.id ? -1 : 1); });
    return arr.slice(-(cap || 1000));
  }
  function mergeStatements(local, remote) {
    var m = {};
    (local || []).concat(remote || []).forEach(function (s) { m[s.wallet + '|' + s.at] = s; });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  }
  function mergeKeys(a, b) { var m = {}; (a || []).concat(b || []).forEach(function (k) { m[k] = 1; }); return Object.keys(m).sort(); }
  function hashStr(str) { var h = 5381; for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return String(h) + ':' + str.length; }

  /* ---------- чтение таблиц (строки уже получены из xlsx) ---------- */
  var COLS = {
    date: ['дата проводки', 'дата операции', 'дата', 'date'],
    debit: ['дебет', 'списание', 'расход', 'debit'],
    credit: ['кредит', 'поступление', 'приход', 'credit'],
    amount: ['сумма', 'amount'],
    counterparty: ['контрагент', 'получатель', 'плательщик', 'наименование контрагента', 'корреспондент', 'наименование'],
    purpose: ['назначение платежа', 'назначение', 'описание', 'комментарий'],
    docNo: ['№ документа', 'номер документа', '№ п.п.', 'номер', '№']
  };
  function detectColumns(header) {
    var map = {}, h = header.map(function (x) { return lc(String(x == null ? '' : x)).trim(); });
    Object.keys(COLS).forEach(function (k) {
      for (var j = 0; j < COLS[k].length && map[k] == null; j++) {
        for (var i = 0; i < h.length; i++) if (h[i] === COLS[k][j] || (COLS[k][j].length > 4 && h[i].indexOf(COLS[k][j]) >= 0)) { map[k] = i; break; }
      }
    });
    return map;
  }
  function findHeaderRow(table) {
    for (var i = 0; i < Math.min(table.length, 40); i++) { var m = detectColumns(table[i] || []); if (m.date != null && (m.amount != null || m.debit != null || m.credit != null)) return i; }
    return -1;
  }
  // колонки: {date, amount | debit+credit, counterparty, purpose, docNo} (индексы)
  function rowsFromTable(table, headerIdx, map) {
    var rows = [], errors = 0;
    for (var i = headerIdx + 1; i < table.length; i++) {
      var r = table[i]; if (!r) continue;
      var date = parseDateInput(r[map.date]); if (!date) continue;
      var amt;
      if (map.amount != null && map.debit == null && map.credit == null) amt = parseMoney(r[map.amount]);
      else {
        var d = map.debit != null ? parseMoney(r[map.debit]) : NaN, c = map.credit != null ? parseMoney(r[map.credit]) : NaN;
        amt = (isNaN(c) ? 0 : Math.abs(c)) - (isNaN(d) ? 0 : Math.abs(d));
      }
      if (!amt || isNaN(amt)) { errors++; continue; }
      rows.push({ date: date, amount: amt, counterparty: map.counterparty != null ? String(r[map.counterparty] || '').trim() : '', purpose: map.purpose != null ? String(r[map.purpose] || '').trim() : '', docNo: map.docNo != null ? String(r[map.docNo] || '').trim() : '' });
    }
    return { rows: rows, skipped: errors };
  }

  /* ---------- импорт сводной таблицы (колонки Финолога) ---------- */
  var TRANSFER_ARTICLE_RE = /перевод между счетами|вывод в наличные|перевод с наличных|покупка наличности|внесени[ея] налич/i;
  function importSummary(objs, existing) {
    var have = {}; (existing || []).forEach(function (r) { if (r.extId) have[r.extId] = 1; });
    var out = { records: [], skipped: 0, duplicates: 0 };
    function pick(o, names) { for (var i = 0; i < names.length; i++) for (var k in o) if (lc(k).trim() === names[i]) return o[k]; return ''; }
    // колонки кошельков ищем по началу названия: в таблице «Альфа-банк (₽)», а не просто «Альфа-банк»
    function pickWallet(o, name) { for (var k in o) { var l = lc(k).trim(); if (l === name || l.indexOf(name + ' ') === 0 || l.indexOf(name + '(') === 0) return o[k]; } return ''; }
    objs.forEach(function (o) {
      var date = parseDateInput(pick(o, ['дата операции', 'дата']));
      var wid = null, amt = 0;
      var cols = [['alfa', 'альфа-банк'], ['cash', 'наличные'], ['promos', 'промос']];
      cols.forEach(function (c) { var v = parseMoney(pickWallet(o, c[1])); if (v && !isNaN(v)) { wid = c[0]; amt = v; } });
      for (var k in o) if (lc(k).indexOf('кредит') >= 0 && lc(k).indexOf('лич') >= 0) { var v2 = parseMoney(o[k]); if (v2 && !isNaN(v2)) { wid = 'credit'; amt = v2; } }
      if (!date || !wid || !amt) { out.skipped++; return; }
      var ext = String(pick(o, ['id']) || '');
      if (ext && have[ext]) { out.duplicates++; return; }
      var fact = lc(String(pick(o, ['факт']))).trim();
      var article = String(pick(o, ['статья']) || '').trim();
      var like = TRANSFER_ARTICLE_RE.test(article);
      var note = [pick(o, ['комментарий']), pick(o, ['статус сверки']), pick(o, ['автозаполнение'])].filter(Boolean).join('; ');
      var rec = newRecord({
        source: 'import', extId: ext, wallet: wid, amount: amt, date: date, planned: fact === 'нет',
        kind: like ? (amt < 0 ? 'transfer_out' : 'transfer_in') : undefined,
        counterparty: String(pick(o, ['контрагент']) || ''), article: article, project: String(pick(o, ['проекты', 'проект']) || ''),
        description: String(pick(o, ['описание']) || ''), accrualDate: parseDateInput(pick(o, ['дата начисления'])),
        docNo: String(pick(o, ['№ п.п.']) || ''), order: String(pick(o, ['заказ']) || ''), note: note,
        pairId: like ? String(pick(o, ['пара перевода']) || '') : ''
      });
      if (ext) have[ext] = 1;
      out.records.push(rec);
    });
    return out;
  }


  /* ---------- автозагрузка выписок из папки на Диске ---------- */
  // кошелёк по имени файла: Промос — «Промос» в названии; Альфа — файл «Выписка…» или номер счёта; иначе не определён
  function statementWalletByName(name) {
    var n = name || '';
    if (/промос/i.test(n)) return 'promos';
    if (/^выписка/i.test(n) || /40702810626180001762/.test(n) || /альфа/i.test(n)) return 'alfa';
    return '';
  }
  function statementFileKey(f) { return [f.id, f.size, f.modified].join('|'); }
  // files: список из скрипта {id,name,size,modified}; processed: карта ключ → {…}
  function newStatementFiles(files, processed) {
    var out = { fresh: [], unknown: [], seen: 0 };
    (files || []).slice().sort(function (a, b) { return a.modified < b.modified ? -1 : a.modified > b.modified ? 1 : 0; }).forEach(function (f) {
      if ((processed || {})[statementFileKey(f)]) { out.seen++; return; }
      var w = statementWalletByName(f.name);
      if (w) out.fresh.push(Object.assign({ wallet: w, key: statementFileKey(f) }, f)); else out.unknown.push(f);
    });
    return out;
  }
  function mergeProcessed(a, b) { return Object.assign({}, b || {}, a || {}); }


  // Исправление записей, загруженных из сводной таблицы со сдвигом даты на день назад (ошибка чтения дат xlsx в поясе Москвы).
  // Затрагивает только записи импорта (source import с номером extId), которые ещё не исправлены. Остатки не меняются.
  function importDateFixPatches(records) {
    var patches = [];
    records.forEach(function (r) {
      if (r.deleted || r.source !== 'import' || !r.extId || r.dateFixed) return;
      var p = { dateFixed: true };
      if (validDate(r.date)) p.date = addDays(r.date, 1);
      if (r.accrualDate && validDate(r.accrualDate)) p.accrualDate = addDays(r.accrualDate, 1);
      patches.push({ id: r.id, patch: p });
    });
    return patches;
  }


  /* ---------- финансовый анализ закрытых проектов ---------- */
  // период по быстрым кнопкам: month, prevmonth, year, prevyear, all (даты ISO; пустые значит без ограничения)
  function periodRange(mode, today) {
    var t = today || today_(), ym = t.slice(0, 7), y = +t.slice(0, 4);
    function monthRange(key) { return { from: key + '-01', to: addDays(shiftMonth(key, 1) + '-01', -1) }; }
    if (mode === 'month') return monthRange(ym);
    if (mode === 'prevmonth') return monthRange(shiftMonth(ym, -1));
    if (mode === 'year') return { from: y + '-01-01', to: y + '-12-31' };
    if (mode === 'prevyear') return { from: (y - 1) + '-01-01', to: (y - 1) + '-12-31' };
    return { from: '', to: '' };
  }
  function today_() { return today(); }
  // Только закрытые проекты (status done), период по дате закрытия. Для актуальных сумм передаётся проекция liveProjects.
  function closedProjectsAnalysis(projectsMeta, from, to) {
    var list = [], tot = { count: 0, income: 0, variable: 0, fixed: 0, expense: 0, net: 0, margin: null };
    Object.keys(projectsMeta || {}).forEach(function (key) {
      var m = projectsMeta[key]; if (!key || !m || projectInTrash(m) || m.status !== 'done' || !m.result) return;
      var stamp = m.doneAt || m.updatedAt || '', doneDate = stamp ? isoDate(new Date(stamp)) : '';
      if (!doneDate) return;
      if (from && doneDate < from) return;
      if (to && doneDate > to) return;
      var r = m.result, variable = r.variable || 0, fixed = r.fixedAllocated || 0;
      list.push({ project: key, doneDate: doneDate, income: r.income || 0, variable: variable, fixed: fixed, expense: variable + fixed, net: r.net || 0 });
    });
    list.sort(function (a, b) { return a.doneDate < b.doneDate ? 1 : a.doneDate > b.doneDate ? -1 : (a.project < b.project ? -1 : 1); });
    list.forEach(function (p) { tot.count++; tot.income += p.income; tot.variable += p.variable; tot.fixed += p.fixed; tot.expense += p.expense; tot.net += p.net; });
    tot.margin = tot.income > 0 ? tot.net / tot.income : null;
    return { list: list, total: tot };
  }

  /* ---------- копии ---------- */
  var BACKUP_VERSION = 3; // 3: добавлены задачи (meta.tasks); копии версий 1 и 2 читаются
  function backupObject(state) {
    return { app: 'kubcrafter-money', version: BACKUP_VERSION, createdAt: nowISO(), namespace: state.namespace || '',
      records: state.records, log: state.log || [], decisions: state.decisions || [], meta: state.meta || {} };
  }
  function validateBackup(o) {
    if (!o || o.app !== 'kubcrafter-money') return 'Это не файл копии Kubcrafter';
    if (o.version > BACKUP_VERSION) return 'Копия сделана более новой версией';
    if (!Array.isArray(o.records)) return 'В копии нет записей';
    return '';
  }
  var XLSX_COLUMNS = [
    ['ID', function (r) { return r.id; }], ['Дата операции', function (r) { return r.date; }], ['Кошелёк', function (r) { var w = wallet(r.wallet); return w ? w.name : r.wallet; }],
    ['Сумма', function (r) { return r.amount / 100; }], ['Факт', function (r) { return r.planned ? 'Нет' : 'Да'; }], ['Описание', function (r) { return r.description; }],
    ['Статья', function (r) { return r.article; }], ['Проект', function (r) { return r.project; }], ['Контрагент', function (r) { return r.counterparty; }],
    ['Дата начисления', function (r) { return r.accrualDate; }], ['№ п.п.', function (r) { return r.docNo; }], ['Заказ', function (r) { return r.order; }],
    ['Вид', function (r) { return r.kind; }], ['Пара перевода', function (r) { return r.pairId; }], ['Статус банка', function (r) { return r.bankState; }],
    ['Источник', function (r) { return r.source; }], ['Назначение платежа (банк)', function (r) { return r.bankPurpose; }], ['Комментарий', function (r) { return r.note; }],
    ['Удалена', function (r) { return r.deleted ? 'Да' : ''; }]
  ];
  function recordsToTable(records) {
    var rows = [XLSX_COLUMNS.map(function (c) { return c[0]; })];
    records.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).forEach(function (r) { rows.push(XLSX_COLUMNS.map(function (c) { return c[1](r); })); });
    return rows;
  }

  /* ---------- тестовые данные (выдуманные, даты от сегодняшней) ---------- */
  function sampleRecords(t) {
    t = t || today();
    var d = function (n) { return addDays(t, -n); };
    var R = function (f) { return newRecord(f); };
    var list = [];
    list.push(R({ wallet: 'alfa', amount: 52000000, date: d(40), counterparty: 'Заказчик «Образец-2»', article: 'Продажа мебели', project: 'Образец 2', description: 'Предоплата', source: 'import' }));
    list.push(R({ wallet: 'alfa', amount: -9800000, date: d(30), counterparty: 'ООО «Образец-Плита»', article: 'Закупка материала', project: 'Образец 2', description: 'ЛДСП', source: 'import' }));
    list.push(R({ wallet: 'alfa', amount: -4500000, date: d(24), counterparty: 'Арендодатель «Образец»', article: 'Аренда офиса', description: 'Аренда', source: 'import' }));
    list.push(R({ wallet: 'alfa', amount: 62000000, date: d(21), counterparty: 'Заказчик «Образец-1»', article: 'Продажа мебели', project: 'Образец 1', description: 'Предоплата', source: 'import' }));
    list.push(R({ wallet: 'alfa', amount: -3500000, date: d(14), counterparty: 'Бригада монтажа', article: 'Услуги подрядчиков', project: 'Образец 2', description: 'Монтаж', source: 'import' }));
    list.push(R({ wallet: 'cash', amount: -730000, date: d(13), counterparty: '', article: '', project: '', description: 'Фурнитура на объект' }));
    list.push(R({ wallet: 'cash', amount: -1450000, date: d(11), counterparty: 'Образец-Фурнитура, ИП', article: 'Закупка материала', project: 'Образец 1', description: 'Петли, направляющие' }));
    list.push(R({ wallet: 'cash', amount: -1200000, date: d(9), counterparty: 'Образец-Фурнитура, ИП', article: 'Закупка материала', project: 'Образец 3', description: 'Ручки' }));
    makeTransfer({ from: 'alfa', to: 'cash', amount: 15000000, date: d(8), description: 'Снятие наличных', source: 'import' }).forEach(function (r) { r.bankState = r.wallet === 'alfa' ? 'confirmed' : 'none'; list.push(r); });
    list.push(R({ wallet: 'promos', amount: -4820000, date: d(0), counterparty: 'ООО «Образец-Плита»', article: 'Закупка материала', project: 'Образец 1', description: 'ЛДСП, 6 листов', source: 'agent' }));
    list.push(R({ wallet: 'promos', amount: -3100000, date: d(6), counterparty: 'Образец-Монтаж', article: 'Услуги подрядчиков', project: 'Образец 3', description: 'Доставка', source: 'agent' }));
    list.push(R({ wallet: 'promos', amount: 27000000, date: d(5), counterparty: 'Заказчик «Образец-3»', article: 'Продажа мебели', project: 'Образец 3', description: 'Оплата через Промос' }));
    list.push(R({ wallet: 'alfa', amount: 26000000, date: d(1), counterparty: 'Заказчик «Образец-2»', article: 'Продажа мебели', project: 'Образец 2', description: 'Доплата' }));
    makeTransfer({ from: 'alfa', to: 'cash', amount: 5000000, date: d(0), description: 'Наличные на объект' }).forEach(function (r) { list.push(r); });
    list.push(R({ wallet: 'cash', amount: -3500000, date: d(1), counterparty: 'Бригада монтажа', article: 'Услуги подрядчиков', project: 'Образец 2', description: 'Монтаж, аванс' }));
    list.push(R({ wallet: 'promos', amount: -7800000, date: d(2), counterparty: 'Образец-Плита', article: '', project: 'Образец 4', description: 'Счёт на материал' }));
    return list;
  }
  function sampleStatement(walletId, t) {
    t = t || today();
    var d = function (n) { return addDays(t, -n); };
    if (walletId === 'alfa') return [
      { date: d(1), amount: 26000000, counterparty: 'Заказчик «Образец-2»', purpose: 'Оплата по договору, доплата', docNo: '3101' },
      { date: d(0), amount: -5000000, counterparty: 'Альфа-Банк', purpose: 'Снятие наличных', docNo: '3115' },
      { date: d(2), amount: -5000000, counterparty: 'Альфа-Банк', purpose: 'Снятие наличных', docNo: '3098' },
      { date: d(1), amount: -1240000, counterparty: 'ООО «Образец-Сервис»', purpose: 'Оплата услуг по счёту', docNo: '3102' }
    ];
    return [
      { date: d(0), amount: -4820000, counterparty: 'ООО «Образец-Плита»', purpose: 'Оплата по счёту за ЛДСП', docNo: 'П-77' },
      { date: d(3), amount: -1240000, counterparty: 'ООО «Образец-Сервис»', purpose: 'Оплата услуг', docNo: 'П-71' },
      { date: d(5), amount: 27000000, counterparty: 'Заказчик «Образец-3»', purpose: 'Оплата по договору', docNo: 'П-70' }
    ];
  }

  function catalogText(value) {
    return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
  }
  function catalogKey(value) {
    return catalogText(value).toLowerCase().replace(/ё/g, 'е');
  }
  function catalogRows(table, options) {
    var rows = new Map(), duplicates = new Set(), issues = [];
    function cell(row, column) { return catalogText(row[column]); }
    table.slice(options.header + options.headerDepth).forEach(function (row, index) {
      var name = cell(row, options.name), article = cell(row, options.article);
      var structure = cell(row, options.structure), rowSize = cell(row, options.size);
      var number = options.header + options.headerDepth + index + 1;
      if (article && !options.prices.some(function (column) {
        var value = cell(row, column.index);
        return value && !/^[-–—]$/.test(value);
      })) {
        issues.push('Строка ' + number + ': для ' + article + ' нет цены в выбранных колонках');
        return;
      }
      options.prices.forEach(function (column) {
        var raw = cell(row, column.index);
        if (!raw || /^[-–—]$/.test(raw)) return;
        var normalized = raw.replace(/\s/g, '').replace(',', '.');
        var price = /^\d+(?:\.\d+)?$/.test(normalized) ? decimalKopecks(normalized) : NaN;
        if (!name || !Number.isSafeInteger(price) || price <= 0) {
          issues.push('Строка ' + number + ': ' + (!name ? 'нет названия' : 'проверьте цену ') + (name ? raw : ''));
          return;
        }
        var size = [rowSize, catalogText(column.variant)].filter(Boolean).join(' · ');
        var key = JSON.stringify([options.supplier, options.kind, article ? 'артикул:' + article : 'название:' + name, size, structure].map(catalogKey));
        var item = { supplier: options.supplier, kind: options.kind, name: name, article: article,
          size: size, structure: structure, price: price, currency: options.currency, unit: options.unit, date: options.date };
        if (rows.has(key) || duplicates.has(key)) {
          duplicates.add(key);
          rows.delete(key);
          issues.push('Строка ' + number + ': повтор позиции ' + (article || name) + (size ? ' · ' + size : ''));
          return;
        }
        rows.set(key, item);
      });
    });
    return { rows: rows, issues: issues };
  }

  return {
    catalogRows: catalogRows, catalogKey: catalogKey,
    WALLETS: WALLETS, wallet: wallet, parseMoney: parseMoney, formatMoney: formatMoney,
    crmManualDue: crmManualDue, crmScheduledDue: crmScheduledDue, contractMap: contractMap, furnitureSale: furnitureSale, isSalesAdvance: isSalesAdvance, projectPayments: projectPayments, salesPlanAmount: salesPlanAmount, salesMonth: salesMonth, mergeSalesPlans: mergeSalesPlans,
    isoDate: isoDate, today: today, diffDays: diffDays, addDays: addDays, monthKey: monthKey, monthLabel: monthLabel, shiftMonth: shiftMonth,
    dayLabel: dayLabel, shortDate: shortDate, parseDateInput: parseDateInput, validDate: validDate,
    uid: uid, nowISO: nowISO, isTransfer: isTransfer, hasPair: hasPair, periodRange: periodRange, closedProjectsAnalysis: closedProjectsAnalysis, importDateFixPatches: importDateFixPatches, statementWalletByName: statementWalletByName, statementFileKey: statementFileKey, newStatementFiles: newStatementFiles, mergeProcessed: mergeProcessed, isOffReport: isOffReport, bankStateOf: bankStateOf, typeOf: typeOf, materialCategories, materialArticle, mergeMaterialLocks, materialKey, newRecord: newRecord, validate: validate, makeTransfer: makeTransfer, validateTransfer: validateTransfer,
    missingFields: missingFields, unfilledCount: unfilledCount, unpairedTransfers: unpairedTransfers, defaultBankState: defaultBankState,
    balances: balances, matchQuery: matchQuery, filterRecords: filterRecords, groupByDay: groupByDay,
    suggestCounterparties: suggestCounterparties, suggestArticles: suggestArticles, suggestProjects: suggestProjects, suggestArticleFor: suggestArticleFor,
    liveProjects: liveProjects, monthlyLedger: monthlyLedger, costDates: costDates, costMonths: costMonths, projectPeriod: projectPeriod, projectOperationBounds: projectOperationBounds, projectStats: projectStats, projectOps: projectOps, projectFinance: projectFinance, allocationPeriod: allocationPeriod, expenseCheck: expenseCheck, fixedAllocation: fixedAllocation, projectResult: projectResult, expenseArticles: expenseArticles, periodIncomes: periodIncomes, expenseSumsByArticle: expenseSumsByArticle,
    ACTIVITIES: ACTIVITIES, defaultActivity: defaultActivity, activityName: activityName, newArticle: newArticle, findArticle: findArticle, validateArticleDraft: validateArticleDraft, ensureCatalog: ensureCatalog, articleUsage: articleUsage, suggestCatalog: suggestCatalog, renameArticlePatches: renameArticlePatches, sampleCatalog: sampleCatalog, mergeDecisions: mergeDecisions, mergeLog: mergeLog, mergeStatements: mergeStatements, mergeKeys: mergeKeys, hashStr: hashStr, mergeArticles: mergeArticles, mergeProjects: mergeProjects, projectInTrash: projectInTrash, projectsToList: projectsToList, projectsFromList: projectsFromList, LEADS: LEADS, leadFieldLabel: leadFieldLabel, leadStage: leadStage, leadField: leadField, newLead: newLead, leadMissing: leadMissing, leadSetField: leadSetField, leadMove: leadMove, leadToLater: leadToLater, leadToLost: leadToLost, leadBack: leadBack, leadConvert: leadConvert, mergeLeads: mergeLeads, leadsToList: leadsToList, leadsFromList: leadsFromList, leadsBoard: leadsBoard, TASKS: TASKS, taskZone: taskZone, nowLocal: nowLocal, newTask: newTask, scheduleLeadContact: scheduleLeadContact, taskSet: taskSet, taskSetOwner: taskSetOwner, taskMoveZone: taskMoveZone, taskDone: taskDone, taskReopen: taskReopen, taskAlarm: taskAlarm, taskLate: taskLate, mergeTasks: mergeTasks, tasksToList: tasksToList, tasksFromList: tasksFromList, taskOwnerName: taskOwnerName, tasksFor: tasksFor, tasksBoard: tasksBoard, taskPriorityLists: taskPriorityLists, reorderTask: reorderTask, dashList: dashList, dashStage: dashStage, dashZone: dashZone, dashSimilar: dashSimilar, dashPlan: dashPlan, dashApply: dashApply, addWorkDays: addWorkDays, crmDueAuto: crmDueAuto, crmNewCard: crmNewCard, findProjectName: findProjectName, suggestProjectNames: suggestProjectNames, CRM: CRM, crmStageInfo: crmStageInfo, crmFieldLabel: crmFieldLabel, crmStage: crmStage, crmField: crmField, crmMissing: crmMissing, crmSetField: crmSetField, crmMove: crmMove, crmTiming: crmTiming, crmBoard: crmBoard, workDaysBetween: workDaysBetween, reconcile: reconcile, resolveDecision: resolveDecision, stampKeys: stampKeys,
    detectColumns: detectColumns, findHeaderRow: findHeaderRow, rowsFromTable: rowsFromTable, importSummary: importSummary,
    backupObject: backupObject, validateBackup: validateBackup, recordsToTable: recordsToTable, sampleRecords: sampleRecords, sampleStatement: sampleStatement
  };
});
