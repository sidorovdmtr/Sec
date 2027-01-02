/* Kubcrafter Деньги: интерфейс, хранилище, копии, синхронизация */
(function () {
  'use strict';
  var KC = window.KC, CFG = window.KC_CONFIG || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var money = KC.formatMoney;

  /* ---------- хранилище (локально; всегда работает без связи) ---------- */
  // Хранилище. Большие данные (записи, журнал, решения, настройки базы) лежат в IndexedDB: в localStorage на iPhone около 5 МБ на сайт,
  // а рабочая и тестовая базы вместе не помещались. Если IndexedDB недоступен, работаем через localStorage, как раньше.
  var mem = {}, storageOk = true, idbOn = false, idbDb = null, idbQueue = {}, idbTimer = null;
  function isBig(k) { return /^kc\.(test|prod)\.(records|log|decisions|meta|contacts|contact_jobs|report_rules|report_journal|report_draft\.[^.]+)$/.test(k); }
  function lsGet(k) {
    if (idbOn && isBig(k)) return k in mem ? mem[k] : null;
    try { var v = localStorage.getItem(k); return v == null ? (k in mem ? mem[k] : null) : v; } catch (e) { return k in mem ? mem[k] : null; }
  }
  function lsSet(k, v) {
    if (idbOn && isBig(k)) { mem[k] = v; idbQueue[k] = v; idbSchedule(); return true; }
    try { localStorage.setItem(k, v); return true; } catch (e) { storageOk = false; mem[k] = v; return false; }
  }
  function lsDel(k) {
    if (idbOn && isBig(k)) { idbQueue[k] = null; idbSchedule(); }
    try { localStorage.removeItem(k); } catch (e) {} delete mem[k];
  }
  function idbSchedule() { if (!idbTimer) idbTimer = setTimeout(idbFlush, 0); }
  function idbFlush() {
    if (idbTimer) { clearTimeout(idbTimer); idbTimer = null; }
    var keys = Object.keys(idbQueue); if (!keys.length || !idbDb) return;
    var batch = idbQueue; idbQueue = {};
    try {
      var tx = idbDb.transaction('kv', 'readwrite'), st = tx.objectStore('kv');
      keys.forEach(function (k) { if (batch[k] === null) st.delete(k); else st.put(batch[k], k); });
      tx.oncomplete = function () { if (!storageOk) { storageOk = true; render(); } };
      tx.onerror = tx.onabort = function () { storageOk = false; Object.keys(batch).forEach(function (k) { if (!(k in idbQueue) && batch[k] !== null) idbQueue[k] = batch[k]; }); render(); };
    } catch (e) { storageOk = false; }
  }
  function storageInit() {
    return new Promise(function (resolve) {
      var done = false, finish = function () { if (!done) { done = true; resolve(); } };
      try {
        if (!window.indexedDB) return finish();
        var req = indexedDB.open('kubcrafter-money', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
        req.onerror = req.onblocked = function () { finish(); };
        req.onsuccess = function () {
          var db = req.result, got = {}, tx = db.transaction('kv', 'readonly'), cur = tx.objectStore('kv').openCursor();
          cur.onsuccess = function () { var c = cur.result; if (c) { got[c.key] = c.value; c.continue(); } };
          tx.onerror = tx.onabort = function () { finish(); };
          tx.oncomplete = function () {
            idbDb = db; idbOn = true; Object.keys(got).forEach(function (k) { mem[k] = got[k]; });
            // перенос из localStorage: старые данные удаляем оттуда только после подтверждённой записи в IndexedDB
            var moved = [];
            try {
              for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (isBig(k) && !(k in got)) moved.push(k); }
            } catch (e) {}
            if (!moved.length) return finish();
            var data = {}; moved.forEach(function (k) { data[k] = localStorage.getItem(k); });
            try {
              var tx2 = db.transaction('kv', 'readwrite'), st = tx2.objectStore('kv');
              moved.forEach(function (k) { st.put(data[k], k); });
              tx2.oncomplete = function () { moved.forEach(function (k) { mem[k] = data[k]; try { localStorage.removeItem(k); } catch (e) {} }); finish(); };
              tx2.onerror = tx2.onabort = function () { idbOn = false; finish(); };
            } catch (e) { idbOn = false; finish(); }
          };
        };
      } catch (e) { finish(); }
      setTimeout(finish, 4000);
    });
  }
  window.addEventListener('pagehide', idbFlush);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') idbFlush(); });
  function jparse(s, d) { try { var v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; } }

  var S = {
    mode: 'test', theme: 'dark', view: 'ops', month: KC.monthKey(KC.today()),
    type: 'all', query: '', project: '', unfilled: false, walletsOpen: true, projQuery: '',
    records: [], log: [], decisions: [], pcard: null, meta: { ignoredKeys: [], dirty: {}, lastBackupAt: '', statements: [], projects: {}, leads: {}, tasks: {}, articles: [], deletedArticles: [], synced: {}, stmUrl: '', stmUrlAt: '', stmFiles: {}, stmCheckedAt: '' },
    admin: false, projMode: 'board', doneAll: false, projectTrashOpen: false, leadMode: 'funnel', leadQuery: '', lcard: null, tcard: null, dimp: null, taskZone: 'all', taskMode: 'board', taskQuery: '', artListOpen: false, logOpen: false, anOpen: false, anPeriod: { mode: 'year', from: '', to: '' }, form: null, modal: null, settingsTab: 'articles', artSheet: null, online: navigator.onLine !== false, sync: { state: 'local', text: '' }
  };
  function pref() { return 'kc.' + S.mode + '.'; }
  function load() {
    var m = lsGet('kc.mode'); S.mode = (m === 'prod' && CFG.allowProd) ? 'prod' : 'test';
    var t = lsGet('kc.theme'); S.theme = t === 'light' ? 'light' : 'dark';
    S.records = jparse(lsGet(pref() + 'records'), []);
    S.log = jparse(lsGet(pref() + 'log'), []);
    S.decisions = jparse(lsGet(pref() + 'decisions'), []);
    var meta = jparse(lsGet(pref() + 'meta'), {});
    S.meta = { materialLocks:KC.mergeMaterialLocks(meta.materialLocks), salesPlans: KC.mergeSalesPlans(meta.salesPlans), ignoredKeys: meta.ignoredKeys || [], dirty: meta.dirty || {}, lastBackupAt: meta.lastBackupAt || '', statements: meta.statements || [], lastPull: meta.lastPull || '', stmUrl: meta.stmUrl || '', stmUrlAt: meta.stmUrlAt || '', stmFiles: meta.stmFiles || {}, stmCheckedAt: meta.stmCheckedAt || '', projects: meta.projects || {}, leads: meta.leads || {}, tasks: meta.tasks || {}, articles: meta.articles || [], deletedArticles: meta.deletedArticles || [], synced: meta.synced || {} };
    if (!S.records.length) S.meta.lastPull = ''; // на устройстве записей нет: берём всё из облака
    ensureCatalogNow(true); persist();
  }
  // добавляет в справочник недостающие статьи (системные и встреченные в записях); возвращает число добавленных несистемных
  function ensureCatalogNow(silent) {
    var added = KC.ensureCatalog(S.meta.articles, S.records);
    // статьи без вида деятельности получают вид из утверждённого списка (Дмитрий, 31.10.2026); уже выбранные виды не трогаем
    var upgraded = 0;
    S.meta.articles.forEach(function (a) { if (a.activity === 'none' && !a.system && KC.defaultActivity(a.name) !== 'none') { a.activity = KC.defaultActivity(a.name); a.updatedAt = KC.nowISO(); upgraded++; } });
    if (upgraded) S.log.push({ id: KC.uid(), at: KC.nowISO(), action: 'catalog', summary: 'Статьям без вида деятельности проставлен вид из утверждённого списка: ' + upgraded, recId: '' });
    if (added.length) S.meta.articles = S.meta.articles.concat(added);
    if ((added.length || upgraded) && !silent) persist();
    return added.filter(function (x) { return !x.system; }).length;
  }
  function persist(noSync) {
    var ok = lsSet(pref() + 'records', JSON.stringify(S.records));
    lsSet(pref() + 'log', JSON.stringify(S.log)); lsSet(pref() + 'decisions', JSON.stringify(S.decisions));
    // записи не сохранились на устройстве: метку получения из облака сбрасываем, чтобы при следующем запуске они подтянулись заново
    lsSet(pref() + 'meta', JSON.stringify(ok ? S.meta : Object.assign({}, S.meta, { lastPull: '' })));
    idbFlush(); // запись в IndexedDB стартует сразу, без задержки
    if (!noSync) scheduleSync();
  }
  function addLog(action, summary, recId) {
    S.log.push({ id: KC.uid(), at: KC.nowISO(), action: action, summary: summary, recId: recId || '' });
    if (S.log.length > 1000) S.log = S.log.slice(-1000);
  }
  function byId(id) { for (var i = 0; i < S.records.length; i++) if (S.records[i].id === id) return S.records[i]; return null; }
  var madeCards = [];
  function commit(ch, action, summary, recId) {
    var now = KC.nowISO();
    madeCards = [];
    var ensureCard = function (name) { if (name && !S.meta.projects[name]) { S.meta.projects[name] = KC.crmNewCard(now, 'Карточка создана из операции'); madeCards.push(name); } };
    function applyStatementRule(record) {
      if (record.deleted || KC.isTransfer(record)) return;
      record.counterparty=KCReports.nameAfter(record.counterparty,reportSettings.names);
      if (!KCReports.unclassified(record.article)) return;
      var article=KCReports.articleFor(record,reportSettings,S.meta.articles);
      if (article) {record.article=article.name;record.autofill='';}
    }
    (ch.newRecords || []).forEach(function (r) {
      if (action==='reconcile') {
        applyStatementRule(r);
        if(!r.deleted&&r.amount<0&&!KC.isTransfer(r)&&KC.materialArticle(r.article)&&!KC.materialKey(r)){
          const category=supplierRule(r);
          if(category)r.materialCategory=category;
        }
      }
      S.records.push(r); S.meta.dirty[r.id] = 1; ensureCard(r.project); });
    (ch.patches || []).forEach(function (p) { var r = byId(p.id); if (r) { Object.assign(r, p.patch, { updatedAt: now }); if (action==='reconcile') applyStatementRule(r); S.meta.dirty[r.id] = 1; if (p.patch.project) ensureCard(p.patch.project); } });
    if (action) addLog(action, summary, recId);
    persist();
  }

  /* ---------- синхронизация с Firebase (по настройке; без неё работает только локально) ---------- */
  // ВНИМАНИЕ: этот блок не проверялся на живом проекте Firebase.
  var Remote = { db: null, auth: null, fs: null, user: null, ready: false, timer: null };
  var teamEnabled = !!(CFG.firebase && CFG.teamOwnerEmail);
  var Team = { initialized: false, mode: 'login', email: '', busy: false, notice: '', state: '', stop: null, members: null };
  function teamOwner() { return teamEnabled && Remote.user && Remote.user.emailVerified && Remote.user.email === CFG.teamOwnerEmail; }
  function teamRef(uid) { return Remote.fs.doc(Remote.fs.collection(Remote.db, 'kubcrafter_members'), uid); }
  function setTeamAccess(allowed, state) {
    var wasReady = Remote.ready;
    Remote.ready = allowed;
    Team.state = state;
    if (wasReady && !allowed) {
      cash=null;
      if (contactPicker) closeContactPicker();
      contactPage.rows=[];contactPage.draft=null;contactPage.before=null;contactPage.mode='';contactImport=null;
      clearTimeout(Remote.timer);
      if (reportWatch) reportWatch();
      settingsGeneration++;report.findOp='';reportWatch=null;report.channelName='';report.lockNames.clear();report.matchProject='';report.savedList=null;reportSettings=emptyReportSettings();report.preview=null;report.dateReview=null;report.operation='';report.history=[];report.historyScope='';
      if (estimateWatch) estimateWatch.stop();
      estimateWatch = null;
      projectEstimates.clear();
      hardwareCloudReads.clear();
      Catalog = null;
    }
    if (allowed && !wasReady) {
      setSync('online', 'Облако: подключено'); syncNow(); watchReports();
      if (S.view==='contacts') loadContacts();
      if (['reports','payroll'].includes(S.view) && canUseReports()) refreshReportHistory();
    }
    render();
  }
  function checkTeamMember(user) {
    if (Team.stop) Team.stop();
    Team.stop = null;
    if (!user || !user.emailVerified) return setTeamAccess(false, user ? 'verify' : '');
    if (teamOwner()) return setTeamAccess(true, 'approved');
    setTeamAccess(false, 'checking');
    Team.stop = Remote.fs.onSnapshot(teamRef(user.uid), { includeMetadataChanges: true }, function (snap) {
      if (Remote.user !== user || snap.metadata.fromCache) return;
      var member = snap.exists() && snap.data();
      if (!member || member.email !== user.email) return setTeamAccess(false, 'request');
      setTeamAccess(member.approved === true, member.approved ? 'approved' : 'pending');
    }, function () { if (Remote.user === user) setTeamAccess(false, 'error'); });
  }
  function teamAuthMessage(error) {
    var messages = {
      'auth/invalid-email': 'Проверьте адрес электронной почты.',
      'auth/invalid-credential': 'Проверьте email и пароль.',
      'auth/wrong-password': 'Проверьте email и пароль.',
      'auth/user-not-found': 'Проверьте email и пароль.',
      'auth/email-already-in-use': 'Этот email уже зарегистрирован. Войдите или восстановите пароль.',
      'auth/weak-password': 'Используйте более надёжный пароль.',
      'auth/operation-not-allowed': 'Вход с паролем ещё не включён в Firebase Authentication.',
      'auth/too-many-requests': 'Слишком много попыток. Попробуйте позже.',
      'auth/network-request-failed': 'Проверьте интернет и повторите попытку.'
    };
    return messages[error.code] || 'Не удалось выполнить действие. Повторите попытку.';
  }
  function runTeamAction(action) {
    if (Team.busy) return;
    Team.busy = true; Team.notice = '';
    if (!Remote.ready) render();
    return Promise.resolve().then(action).catch(function (error) {
      Team.notice = error.code === 'permission-denied' ? 'Проверьте, что правила доступа Kubcrafter опубликованы в Firestore.' : teamAuthMessage(error);
      if (Remote.ready) toast(Team.notice);
    }).finally(function () { Team.busy = false; render(); });
  }
  async function sendTeamVerification(user) {
    try {
      await Remote.authMod.sendEmailVerification(user);
      Team.notice = 'Firebase принял запрос на отправку. Проверьте «Входящие» и «Спам» для указанного email.';
    } catch (error) {
      var code = error && error.code || '';
      var limit = code === 'auth/quota-exceeded' || code === 'auth/too-many-requests';
      Team.notice = limit ? 'Firebase ограничил отправку писем. Подождите и повторите попытку.' :
        'Firebase не смог отправить письмо. ' + teamAuthMessage(error || {});
      if (/^auth\/[a-z0-9-]+$/.test(code)) Team.notice += ' Код: ' + code + '.';
    }
  }
  function onTeamSubmit(event) {
    if (event.target.id !== 'team-auth-form') return;
    event.preventDefault();
    var form = event.target, mode = Team.mode, email = form.elements.email.value.trim();
    var password = form.elements.password ? form.elements.password.value : '';
    Team.email = email;
    return runTeamAction(async function () {
      var sdk = Remote.authMod;
      if (mode === 'reset') {
        await sdk.sendPasswordResetEmail(Remote.auth, email);
        Team.notice = 'Если этот адрес зарегистрирован, письмо для восстановления отправлено.';
      } else if (mode === 'register') {
        var result = await sdk.createUserWithEmailAndPassword(Remote.auth, email, password);
        await sendTeamVerification(result.user);
      } else await sdk.signInWithEmailAndPassword(Remote.auth, email, password);
    });
  }
  function teamLanding() {
    var notice = Team.notice ? '<div class="banner info" role="status">' + esc(Team.notice) + '</div>' : '';
    var disabled = Team.busy ? ' disabled' : '';
    function action(act, label) { return '<button type="button" class="btn" data-act="' + act + '"' + disabled + '>' + label + '</button>'; }
    var body;
    if (!Team.initialized) body = '<p class="mu">' + (Team.state === 'error' ? 'Не удалось подключиться к Firebase. Обновите страницу для повторной попытки.' : 'Подключение…') + '</p>';
    else if (Remote.user) {
      var messages = {
        checking: 'Проверяем доступ к рабочей базе…', verify: 'Подтвердите email по ссылке из письма.',
        request: 'Запросите у владельца доступ к рабочей базе.', pending: 'Заявка на доступ ожидает подтверждения владельцем.',
        error: 'Не удалось проверить доступ. Проверьте подключение и повторите попытку.'
      };
      body = '<p class="mu">' + esc(Remote.user.email || '') + '</p><p>' + esc(messages[Team.state] || '') + '</p>' +
        (Team.state === 'verify' ? action('team-verify', 'Я подтвердил email') + action('team-resend', 'Отправить письмо ещё раз') :
          Team.state === 'request' ? action('team-request', 'Запросить доступ') :
          Team.state === 'error' ? action('team-check', 'Повторить проверку') : '') + action('team-signout', 'Выйти');
    } else {
      var mode = Team.mode;
      body = '<div class="row gap8 wrap" role="group" aria-label="Способ входа">' +
        [['login', 'Вход'], ['register', 'Регистрация'], ['reset', 'Восстановление пароля']].map(function (tab) {
          return '<button type="button" class="chip' + (mode === tab[0] ? ' on' : '') + '" data-act="team-mode" data-v="' + tab[0] + '" aria-pressed="' + (mode === tab[0]) + '"' + disabled + '>' + tab[1] + '</button>';
        }).join('') + '</div><form id="team-auth-form" class="team-form">' +
        '<label>Email<input class="input" type="email" name="email" required autocomplete="username" value="' + esc(Team.email) + '"></label>' +
        (mode === 'reset' ? '' : '<label>Пароль<input class="input" type="password" name="password" required' + (mode === 'register' ? ' minlength="6"' : '') + ' autocomplete="' + (mode === 'register' ? 'new-password' : 'current-password') + '"></label>') +
        '<button class="btn main" type="submit"' + disabled + '>' + (mode === 'register' ? 'Зарегистрироваться' : mode === 'reset' ? 'Отправить ссылку' : 'Войти') + '</button></form>' +
        action('signin', 'Войти через Google');
    }
    return '<main class="team-entry"><section class="glass team-panel"><h1>Kubcrafter OS</h1>' + body + notice + '</section></main>';
  }
  function teamManage() {
    var rows = (Team.members || []).map(function (entry) {
      return '<div class="row gap8 wrap team-member"><span>' + esc(entry.email) + '</span><span class="pill">' + (entry.approved ? 'Доступ открыт' : 'Без доступа') + '</span>' +
        '<button type="button" class="btn" data-act="team-approve" data-id="' + esc(entry.id) + '" data-v="' + (entry.approved ? '0' : '1') + '"' + (Team.busy ? ' disabled' : '') + '>' +
        (entry.approved ? 'Отозвать доступ' : 'Подтвердить') + '</button></div>';
    }).join('');
    return '<section class="glass team-panel"><h2>Сотрудники</h2><p class="small mu">Подтверждённым сотрудникам доступны все разделы рабочей и тестовой базы.</p>' +
      '<button type="button" class="btn" data-act="team-list"' + (Team.busy ? ' disabled' : '') + '>' + (Team.members ? 'Обновить список' : 'Показать заявки') + '</button>' +
      (Team.members ? rows || '<p class="mu">Заявок пока нет.</p>' : '') + '</section>';
  }
  function loadTeamMembers() {
    return Remote.fs.getDocsFromServer(Remote.fs.collection(Remote.db, 'kubcrafter_members')).then(function (snap) {
      if (!teamOwner()) return;
      var rows = [];
      snap.forEach(function (doc) { var data = doc.data(); rows.push({ id: doc.id, email: data.email, approved: data.approved }); });
      Team.members = rows.sort(function (a, b) { return Number(a.approved) - Number(b.approved) || a.email.localeCompare(b.email); });
    });
  }
  function teamClick(action, button) {
    var fs = Remote.fs, sdk = Remote.authMod, user = Remote.user;
    if (action === 'team-mode') {
      var email = $('#team-auth-form input[name="email"]');
      if (email) Team.email = email.value;
      Team.mode = button.getAttribute('data-v'); Team.notice = ''; return render();
    }
    if (!sdk) return;
    if (action === 'team-signout') return runTeamAction(function () { return sdk.signOut(Remote.auth); });
    if (action === 'team-list' && teamOwner()) return runTeamAction(loadTeamMembers);
    if (action === 'team-approve' && teamOwner()) {
      var id = button.getAttribute('data-id'), approved = button.getAttribute('data-v') === '1';
      var member = (Team.members || []).find(function (entry) { return entry.id === id; });
      if (!member || !confirm((approved ? 'Дать полный доступ: ' : 'Отозвать доступ: ') + member.email + '?')) return;
      return runTeamAction(function () {
        // Правила разрешают владельцу менять только approved. Если email изменился после загрузки списка, запись отклонится.
        return fs.updateDoc(teamRef(id), { email: member.email, approved: approved }).then(loadTeamMembers);
      });
    }
    if (!user) return;
    if (action === 'team-resend' && !user.emailVerified) return runTeamAction(function () { return sendTeamVerification(user); });
    if (action === 'team-verify' || action === 'team-check') return runTeamAction(async function () {
      await sdk.reload(user);
      await user.getIdToken(true);
      if (Remote.user === user) checkTeamMember(user);
    });
    if (action === 'team-request' && Team.state === 'request' && user.emailVerified) return runTeamAction(function () {
      return fs.setDoc(teamRef(user.uid), { email: user.email, approved: false, requestedAt: fs.serverTimestamp() });
    });
  }
  function setSync(state, text) { S.sync = { state: state, text: text }; var el = $('#syncpill'); if (el) el.textContent = text; }
  function remoteInit() {
    if (!CFG.firebase || Remote.ready || Remote.starting) return;
    Remote.starting = true; setSync('connecting', 'Подключение к облаку…');
    var base = 'https://www.gstatic.com/firebasejs/10.12.2/';
    Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')]).then(function (m) {
      var app = m[0].initializeApp(CFG.firebase);
      Remote.authMod = m[1]; Remote.fs = m[2]; Remote.auth = m[1].getAuth(app); Remote.db = m[2].getFirestore(app);
      m[1].onAuthStateChanged(Remote.auth, function (u) {
        if (Remote.user !== u) {
          if (estimateWatch) estimateWatch.stop();
          estimateWatch = null;
          projectEstimates.clear();
          hardwareCloudReads.clear();
          Catalog = null;
        }
        Remote.user = u;
        if (teamEnabled) {
          Team.initialized = true; Team.members = null; Team.notice = '';
          return checkTeamMember(u);
        }
        Remote.ready = !!u;
        if (u) { setSync('online', 'Облако: подключено'); syncNow(); } else setSync('signedout', 'Облако: нужен вход');
        render();
      });
    }).catch(function (e) { Remote.starting = false; if (teamEnabled) { Team.state = 'error'; render(); } setSync('error', 'Облако недоступно, данные хранятся на этом устройстве'); });
  }
  function remoteSignIn() {
    if (!Remote.authMod) return;
    var p = new Remote.authMod.GoogleAuthProvider();
    // всплывающее окно: вход через редирект на GitHub Pages не завершается, потому что браузеры изолируют хранилище между доменами
    Remote.authMod.signInWithPopup(Remote.auth, p).catch(function (e) {
      var c = e && e.code || '';
      if (c === 'auth/popup-blocked') return Remote.authMod.signInWithRedirect(Remote.auth, p);
      if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return;
      toast('Вход не удался: ' + (c || 'неизвестная ошибка'));
    });
  }
  function col(name) { return Remote.fs.collection(Remote.db, 'money_' + S.mode + '_' + name); }
  // в облаке три документа настроек: state (справочник, статусы проектов), decisions (решения по выпискам, игнорируемые строки, история загрузок), log (журнал изменений)
  function syncDoc(name, build, apply) {
    var fs = Remote.fs, ref = fs.doc(col('meta'), name);
    return fs.getDoc(ref).then(function (snap) {
      if (snap.exists()) apply(snap.data());
      var json = JSON.stringify(build()), h = KC.hashStr(json);
      if (S.meta.synced[name] === h) return;
      return fs.setDoc(ref, JSON.parse(json)).then(function () { S.meta.synced[name] = h; });
    });
  }
  function syncMeta() {
    return syncDoc('state', function () {
      return { articles: S.meta.articles, deletedArticles: S.meta.deletedArticles, projects: KC.projectsToList(S.meta.projects), leads: KC.leadsToList(S.meta.leads), tasks: KC.tasksToList(S.meta.tasks) };
    }, function (r) {
      var m = KC.mergeArticles(S.meta.articles, S.meta.deletedArticles, r.articles || [], r.deletedArticles || []);
      S.meta.articles = m.articles; S.meta.deletedArticles = m.deleted; S.meta.projects = KC.mergeProjects(S.meta.projects, KC.projectsFromList(r.projects || [])); S.meta.leads = KC.mergeLeads(S.meta.leads, KC.leadsFromList(r.leads || [])); S.meta.tasks = KC.mergeTasks(S.meta.tasks, KC.tasksFromList(r.tasks || []));
    }).then(function () {
      return syncDoc('decisions', function () {
        return { decisions: S.decisions, ignoredKeys: S.meta.ignoredKeys, statements: S.meta.statements };
      }, function (r) {
        S.decisions = KC.mergeDecisions(S.decisions, r.decisions || []); S.meta.ignoredKeys = KC.mergeKeys(S.meta.ignoredKeys, r.ignoredKeys || []); S.meta.statements = KC.mergeStatements(S.meta.statements, r.statements || []);
      });
    }).then(function () {
      // ссылка скрипта выписок и список прочитанных файлов: общие для всех устройств (в облаке доступны только вам)
      return syncDoc('settings', function () { return { materialLocks:S.meta.materialLocks, salesPlans: S.meta.salesPlans, stmUrl: S.meta.stmUrl, stmUrlAt: S.meta.stmUrlAt, stmFiles: S.meta.stmFiles }; }, function (r) {
        // ссылка: побеждает более позднее действие (в том числе удаление); у старых записей без отметки времени ссылка берётся, только если своей нет
        var rAt = r.stmUrlAt || '', lAt = S.meta.stmUrlAt || '';
        if (rAt > lAt || (!rAt && !lAt && !S.meta.stmUrl && r.stmUrl)) { S.meta.stmUrl = r.stmUrl || ''; S.meta.stmUrlAt = rAt; }
        S.meta.materialLocks=KC.mergeMaterialLocks(S.meta.materialLocks,r.materialLocks);
        S.meta.salesPlans = KC.mergeSalesPlans(S.meta.salesPlans,r.salesPlans);
        S.meta.stmFiles = KC.mergeProcessed(S.meta.stmFiles, r.stmFiles || {});
      });
    }).then(function () {
      return syncDoc('log', function () { return { entries: S.log }; }, function (r) { S.log = KC.mergeLog(S.log, r.entries || [], 1000); });
    });
  }
  function scheduleSync() { if (!CFG.firebase) return; clearTimeout(Remote.timer); Remote.timer = setTimeout(syncNow, 800); }
  function syncNow() {
    if (!Remote.ready || !S.online) return Promise.resolve();
    var fs = Remote.fs, ids = Object.keys(S.meta.dirty);
    setSync('syncing', 'Синхронизация…');
    var pushes = [];
    for (var i = 0; i < ids.length; i += 400) {
      (function (chunk) {
        var batch = fs.writeBatch(Remote.db);
        chunk.forEach(function (id) { var r = byId(id); if (r) batch.set(fs.doc(col('records'), id), r); });
        pushes.push(batch.commit().then(function () { chunk.forEach(function (id) { delete S.meta.dirty[id]; }); }));
      })(ids.slice(i, i + 400));
    }
    return Promise.all(pushes).then(function () {
      var q = S.meta.lastPull ? fs.query(col('records'), fs.where('updatedAt', '>', S.meta.lastPull)) : col('records');
      return fs.getDocs(q);
    }).then(function (snap) {
      var maxAt = S.meta.lastPull || '';
      snap.forEach(function (d) {
        var r = d.data(), mine = byId(r.id);
        if (!mine) S.records.push(r); else if ((mine.updatedAt || '') < (r.updatedAt || '') && !S.meta.dirty[r.id]) Object.assign(mine, r);
        if ((r.updatedAt || '') > maxAt) maxAt = r.updatedAt;
      });
      S.meta.lastPull = maxAt;
      return syncMeta().then(function () { ensureCatalogNow(true); persist(true); setSync('online', 'Облако: всё отправлено'); render(); });
    }).catch(function () { setSync('error', 'Не отправлено: ' + Object.keys(S.meta.dirty).length); });
  }

  /* ---------- вспомогательное ---------- */
  var ICON = {
    payments:'<rect x="2" y="5" width="20" height="16" rx="3"/><path d="M7 3v4M17 3v4M2 10h20M10 19v-7h3a2 2 0 0 1 0 4H9m0 2h4"/>',
    payroll: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 7h8M8 12h2m4 0h2M8 16h2m4 0h2"/>',
    reports: '<path d="M4 3v17h17M8 16v-4m5 4V8m5 8V5"/>',
    contacts: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="12" cy="9" r="2"/><path d="M7 16a5 5 0 0 1 10 0"/>',
    robot: '<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 7V3m-2 0h4M1 12v4m22-4v4M9 12h.01m6 0h.01M9 16h6"/>',
    estimateMail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    estimateUpload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
    estimatePhoto: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m3 17 5-5 4 4 4-5 5 5"/>',
    left: '<path d="M15 18l-6-6 6-6"/>', right: '<path d="M9 18l6-6-6-6"/>', up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 5h2m3 0h2m3 0h1"/>',
    ops: '<path d="M4 6h16M4 12h16M4 18h10"/>', proj: '<path d="M3 7h6l2 2h10v10H3z"/>', lead: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>', task: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>', bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0"/>', stm: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>', cfg: '<path d="M12 3a9 9 0 1 0 9 9M12 7v5l3 2M21 3v6h-6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>', swap: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>', wifi: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/>'
  };
  ICON.pencil = '<path d="m15 5 4 4M4 20l4.8-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20z"/>';
  ICON.catalog = '<path d="M4 5h16v14H4zM4 10h16M9 10v9M4 15h16"/>';
  function svg(name, size) { size = size || 20; return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>'; }
  function editButton(action, label, attrs) {
    return '<button type="button" class="iconbtn task-add task-add-compact" data-act="' + action + '" aria-label="' +
      esc(label) + '" title="' + esc(label) + '"' + (attrs || '') + '>' + svg('pencil', 17) + '</button>';
  }
  function wname(id) { var w = KC.wallet(id); return w ? w.name : id; }
  function toast(msg, undoLabel, undoFn) {
    var old = $('#toast'); if (old) old.remove();
    var el = document.createElement('div'); el.className = 'toast'; el.id = 'toast';
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (undoFn ? '<button type="button">' + esc(undoLabel || 'Отменить') + '</button>' : '');
    if (undoFn) el.querySelector('button').onclick = function () { el.remove(); undoFn(); };
    document.body.appendChild(el); setTimeout(function () { if (el.parentNode) el.remove(); }, 7000);
  }
  function download(filename, blob) {
    var claudeUse = window.claude && window.claude.use;
    if (claudeUse) {
      return claudeUse('downloads').then(function (d) { if (!d) throw new Error('no'); return d.save({ filename: filename, data: blob }); })
        .catch(function (e) { if (e && e.code === 'declined') return; toast('Скачивание недоступно в этом окне. В рабочей версии файл скачается как обычно.'); });
    }
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); return Promise.resolve();
  }
  function exportExcel(name, sheets) {
    if (!window.XLSX) return toast('Библиотека Excel не загрузилась. Повторите позже.');
    try {
      var workbook = XLSX.utils.book_new();
      sheets.forEach(function (sheet) {
        var table = XLSX.utils.aoa_to_sheet(sheet.rows);
        table['!autofilter'] = { ref: table['!ref'] };
        table['!cols'] = sheet.rows[0].map(function (label) { return { wch: Math.max(12, label.length + 3) }; });
        XLSX.utils.book_append_sheet(workbook, table, sheet.name);
      });
      var bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      var fileName = name.replace(/[<>:"/\\|?*]/g, '_').slice(0, 120) + ' — ' + KC.today() + '.xlsx';
      return download(fileName, new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    } catch (error) {
      toast('Не удалось подготовить файл Excel.');
    }
  }
  function ruDate(iso) { return iso ? KC.shortDate(iso.slice(0, 10)) : ''; }

  /* ---------- экран: операции ---------- */
  function filterOpts() { return { month: S.project ? '' : S.month, type: S.type, query: S.query, project: S.project, unfilled: S.unfilled }; }
  function transferText(r) {
    var other = null;
    if (KC.hasPair(r)) for (var i = 0; i < S.records.length; i++) { var x = S.records[i]; if (x.pairId === r.pairId && x.id !== r.id && !x.deleted) { other = x; break; } }
    var out = r.kind === 'transfer_out' ? r : other, inn = r.kind === 'transfer_in' ? r : other;
    if (out && inn) return wname(out.wallet) + ' → ' + wname(inn.wallet);
    return r.kind === 'transfer_out' ? wname(r.wallet) + ' → ?' : '? → ' + wname(r.wallet);
  }
  function pills(r) {
    var p = [];
    if (r.planned) p.push('<span class="pill">план</span>');
    if (KC.isTransfer(r)) { p.push('<span class="pill">перевод</span>'); if (!KC.hasPair(r)) p.push('<span class="pill warn">нет пары</span>'); }
    var w = KC.wallet(r.wallet);
    if (w && w.bank) {
      var st = KC.bankStateOf(r);
      if (st === 'pending') p.push('<span class="pill warn">ожидает выписки</span>');
      else if (st === 'unconfirmed') p.push('<span class="pill warn">не подтверждено выпиской</span>');
      else if (r.bankState === 'absent') p.push('<span class="pill ' + (r.absentAck ? '' : 'bad') + '">нет в выписке</span>');
    }
    var miss = KC.missingFields(r);
    if (miss.length) p.push('<span class="pill bad">не заполнено: ' + esc(miss.join(', ')) + '</span>');
    if (KC.isSalesAdvance(r)) p.push('<span class="pill warn">Авансовый платёж</span>');
    if (KC.materialKey(r)) p.push('<span class="pill">'+KC.materialCategories[r.materialCategory]+'</span>');
    if (r.autofill === 'suggested') p.push('<span class="pill warn">статья подставлена</span>');
    return p.join('');
  }
  function opRow(r, readOnly) {
    var tr = KC.isTransfer(r), amt = tr ? money(Math.abs(r.amount)) : money(r.amount, { sign: r.amount > 0 });
    var title = tr ? 'Перевод между счетами' : (r.article || 'Статья не указана');
    var sub = tr ? transferText(r) + (r.description ? ' · ' + r.description : '') : [r.counterparty, r.description].filter(Boolean).join(', ');
    var meta = tr ? '' : [r.project, wname(r.wallet)].filter(Boolean).map(function (x) { return '<span class="pill">' + esc(x) + '</span>'; }).join('');
    var cls = tr ? '' : (r.amount < 0 ? 'neg' : 'pos');
    var d = (r.date || '').split('-'), dateTxt = d.length === 3 ? d[2] + '.' + d[1] + '.' + d[0] : '';
    // телефон: заголовок, строка под ним, метки и сумма справа. Компьютер: столбцы как в таблице Финолога
    var phone = '<div class="m-only" style="flex:1;min-width:0"><div class="t ' + (!tr && !r.article ? 'neg' : '') + '">' + esc(title) + '</div><div class="s">' + esc(sub) + '</div><div class="tags">' + meta + pills(r) + '</div></div>';
    var line1 = tr ? 'Перевод между счетами' : (r.description || title), line2 = tr ? transferText(r) : [r.description ? r.article : '', r.project].filter(Boolean).join(' · ');
    var desk = '<div class="c-date d-only">' + esc(dateTxt) + '</div><div class="c-amt d-only t num ' + cls + '">' + amt + '</div>' +
      '<div class="c-main d-only"><div class="t ' + (!tr && !r.article ? 'neg' : '') + '">' + esc(line1) + '</div><div class="s">' + esc(line2) + '</div><div class="tags">' + pills(r) + '</div></div>' +
      '<div class="c-cp d-only">' + esc(tr ? '' : r.counterparty || '') + '</div><div class="c-w d-only">' + esc(tr ? '' : wname(r.wallet)) + '</div>';
    var content = phone + '<div class="t num m-only ' + cls + '">' + amt + '</div>' + desk;
    if (readOnly) return '<div class="op row-op">' + content + '</div>';
    return '<button type="button" class="op row-op" data-act="edit" data-id="' + esc(r.id) + '">' + content + '</button>';
  }
  function listHtml() {
    var list = KC.filterRecords(S.records, filterOpts()), t = KC.today();
    if (!list.length) return '<div class="glass mu" style="padding:18px;text-align:center">' + (S.records.length ? 'Ничего не найдено' : 'Пока пусто') + '</div>';
    var head = '<div class="thead d-only"><div>Дата</div><div class="r">Сумма</div><div>Детали</div><div>Контрагент</div><div>Кошелёк</div></div>';
    return '<div class="tbl">' + head + KC.groupByDay(list).map(function (g) {
      return '<div class="dayh">' + esc(KC.dayLabel(g.date, t)) + '</div>' + g.items.map(function (r) { return opRow(r); }).join('');
    }).join('') + '</div>';
  }
  function totalCard() {
    var b = KC.balances(S.records), vis = b.wallets.filter(function (w) { return !w.hidden; });
    var posSum = 0; vis.forEach(function (w) { if (w.balance > 0) posSum += w.balance; });
    var rows = vis.map(function (w) {
      var share = posSum > 0 && w.balance > 0 ? Math.round(w.balance / posSum * 100) : 0;
      var extra = '';
      if (w.unconfirmed) extra += '<div class="row between tiny mu" style="margin-top:4px"><span>из них не подтверждено выпиской</span><span class="num">' + money(w.unconfirmed) + '</span></div>';
      var name = esc(w.name) + (w.note ? ' <span class="tiny mu">(' + esc(w.note) + ')</span>' : '');
      return '<div class="wallet"><div class="row between"><span>' + name + '</span><span class="bold num">' + money(w.balance) + '</span></div><div class="track"><div class="fill" style="width:' + share + '%"></div></div>' + extra + '</div>';
    }).join('');
    var hidden = b.wallets.filter(function (w) { return w.hidden && w.balance; }).map(function (w) { return '<div class="row between tiny mu"><span>' + esc(w.name) + ' (вне итога)</span><span class="num">' + money(w.balance) + '</span></div>'; }).join('');
    return '<div class="glass" style="padding:14px"><div class="row between"><div><div class="small mu">Всего по кошелькам</div><div class="num b7" style="font-size:30px;letter-spacing:-.5px" id="total">' + money(b.total) + '</div></div><button type="button" class="iconbtn" data-act="walletstoggle" aria-label="' + (S.walletsOpen ? 'Свернуть кошельки' : 'Показать кошельки') + '">' + svg(S.walletsOpen ? 'up' : 'down') + '</button></div>' +
      (S.walletsOpen ? '<div style="display:flex;flex-direction:column;gap:10px;margin-top:6px;font-size:14px">' + rows + hidden + '</div>' : '') + '</div>';
  }
  function donut(b) {
    var vis = b.wallets.filter(function (w) { return !w.hidden && w.balance > 0; }), sum = 0; vis.forEach(function (w) { sum += w.balance; });
    var C = 326.7, off = 0, cols = ['var(--w1)', 'var(--w2)', 'var(--w3)'], segs = '';
    if (sum > 0) vis.forEach(function (w, i) { var len = w.balance / sum * C; segs += '<circle cx="65" cy="65" r="52" stroke="' + cols[i % 3] + '" stroke-dasharray="' + len.toFixed(1) + ' ' + C + '" stroke-dashoffset="' + (-off).toFixed(1) + '"/>'; off += len; });
    return '<svg width="130" height="130" viewBox="0 0 130 130" role="img" aria-label="Доли кошельков"><g transform="rotate(-90 65 65)" fill="none" stroke-width="14"><circle cx="65" cy="65" r="52" stroke="var(--track)"/>' + segs + '</g><text x="65" y="62" text-anchor="middle" fill="currentColor" font-size="20" font-weight="700">' + vis.length + '</text><text x="65" y="80" text-anchor="middle" fill="var(--mu)" font-size="11">кошелька</text></svg>';
  }
  function dayBars() {
    var key = S.month || KC.monthKey(KC.today()), p = key.split('-'), days = new Date(+p[0], +p[1], 0).getDate(), inc = [], exp = [], max = 1, i;
    for (i = 0; i <= days; i++) { inc.push(0); exp.push(0); }
    S.records.forEach(function (r) { if (r.deleted || r.planned || KC.isOffReport(r) || KC.monthKey(r.date) !== key) return; var d = +r.date.slice(8, 10); if (r.amount > 0) inc[d] += r.amount; else exp[d] += -r.amount; });
    for (i = 1; i <= days; i++) max = Math.max(max, inc[i], exp[i]);
    var w = 600 / days, bars = '';
    for (i = 1; i <= days; i++) { var x = (i - 1) * w, hi = inc[i] / max * 120, he = exp[i] / max * 120, bw = Math.max(2, w / 2 - 2);
      if (hi) bars += '<rect x="' + (x + 1).toFixed(1) + '" y="' + (140 - hi).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hi.toFixed(1) + '" rx="2" fill="var(--pos)"/>';
      if (he) bars += '<rect x="' + (x + 1 + w / 2).toFixed(1) + '" y="' + (140 - he).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + he.toFixed(1) + '" rx="2" fill="var(--neg)"/>'; }
    return '<svg width="100%" height="160" viewBox="0 0 600 160" role="img" aria-label="Приходы и расходы по дням"><line x1="0" y1="140" x2="600" y2="140" stroke="var(--div)"/>' + bars + '<g font-size="11" fill="var(--mu)" text-anchor="middle"><text x="10" y="156">1</text><text x="300" y="156">' + Math.round(days / 2) + '</text><text x="590" y="156">' + days + '</text></g></svg>';
  }
  function viewOps() {
    var b = KC.balances(S.records), un = KC.unfilledCount(S.records), days = S.meta.lastBackupAt ? Math.floor((Date.now() - Date.parse(S.meta.lastBackupAt)) / 86400000) : null;
    var out = '';
    if (S.mode === 'test') out += '<div class="banner info">ТЕСТОВАЯ БАЗА: данные выдуманы, базу можно сбросить в разделе «Копии»</div>';
    if (!S.online) out += '<div class="banner warn">' + svg(S.online ? 'plus' : 'wifi', 14) + ' Нет связи: записи сохраняются в телефоне и отправятся позже</div>';
    if (!storageOk) out += '<div class="banner warn">Память браузера переполнена или недоступна: изменения на этом устройстве могут пропасть при закрытии страницы</div>';
    if (S.records.length && (days === null || days >= 7)) out += '<div class="banner warn">' + (days === null ? 'Копия ещё не делалась.' : 'Копия не делалась ' + days + ' дн.') + ' <a href="#" data-act="gocopies" style="color:inherit;font-weight:600">Сделать копию</a></div>';
    var monthRow = S.project
      ? '<div class="row gap8"><span class="pill">Проект: ' + esc(S.project === '__none__' ? 'без проекта' : S.project) + '</span><button type="button" class="chip" data-act="clearproject">Сбросить</button></div>'
      : '<div class="row between"><div class="row"><button type="button" class="iconbtn" data-act="month" data-n="-1" aria-label="Предыдущий месяц">' + svg('left') + '</button><div class="bold" style="font-size:17px" id="monthlabel">' + esc(KC.monthLabel(S.month)) + '</div><button type="button" class="iconbtn" data-act="month" data-n="1" aria-label="Следующий месяц">' + svg('right') + '</button></div></div>';
    out += '<div class="row between">' + monthRow + '<div class="row gap8"><span class="tiny mu" id="syncpill">' + esc(S.sync.text) + '</span><button type="button" class="iconbtn glass" data-act="theme" aria-label="' + (S.theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему') + '">' + svg(S.theme === 'dark' ? 'sun' : 'moon') + '</button></div></div>';
    out += totalCard();
    out += '<div class="desk"><div class="glass" style="padding:16px"><div class="bold" style="margin-bottom:8px">Кошельки</div><div class="row gap12 wrap">' + donut(b) + '<div class="small mu" style="flex:1;min-width:140px">Доли положительных остатков. Промос считается по нашему учёту.</div></div></div><div class="glass" style="padding:16px"><div class="row between"><div class="bold">Движение по дням</div><div class="tiny mu"><span class="pos">■</span> приход &nbsp;<span class="neg">■</span> расход</div></div>' + dayBars() + '</div></div>';
    out += '<div class="row gap8"><div class="searchbox">' + svg('search', 18) + '<input id="q" class="input" type="search" inputmode="search" enterkeyhint="search" placeholder="Поиск: контрагент, описание, сумма" value="' + esc(S.query) + '" autocomplete="off"></div></div>';
    out += '<div class="row gap8 wrap"><button type="button" class="chip ' + (S.type === 'all' ? 'on' : '') + '" data-act="type" data-v="all">Все</button><button type="button" class="chip ' + (S.type === 'expense' ? 'on' : '') + '" data-act="type" data-v="expense">Расходы</button><button type="button" class="chip ' + (S.type === 'income' ? 'on' : '') + '" data-act="type" data-v="income">Приходы</button><button type="button" class="chip ' + (S.type === 'transfer' ? 'on' : '') + '" data-act="type" data-v="transfer">Переводы</button>' +
      '<button type="button" class="chip ' + (S.unfilled ? 'on' : '') + '" data-act="unfilled" id="unfilledchip" style="margin-left:auto">Не заполнено: ' + un + '</button></div>';
    if (!S.records.length) out += '<div class="glass" style="padding:16px;display:flex;flex-direction:column;gap:10px"><div class="bold">Пока пусто</div><div class="small mu">Добавьте первую операцию кнопкой «+»' + (S.mode === 'test' ? ' или заполните тестовую базу выдуманными данными.' : '.') + '</div>' + (S.mode === 'test' ? '<button type="button" class="btn main" data-act="seed">Заполнить тестовыми данными</button>' : '') + '</div>';
    out += '<div id="list">' + listHtml() + '</div>';
    return out;
  }

  /* ---------- экран: проекты ---------- */
  // финансовый анализ: только закрытые проекты, период по дате закрытия, результат из снимка при закрытии
  var AN_PERIODS = [['month', 'Этот месяц'], ['prevmonth', 'Прошлый месяц'], ['year', 'Этот год'], ['prevyear', 'Прошлый год'], ['all', 'Всё время'], ['custom', 'Свой период']];
  function analysisHtml() {
    var open = S.anOpen;
    var head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:10px"><div class="row between"><div class="bold" style="font-size:15px">Финансовый анализ проектов</div><button type="button" class="btn" data-act="anToggle" aria-expanded="' + (open ? 'true' : 'false') + '" style="min-height:36px;padding:0 14px">' + (open ? 'Свернуть' : 'Развернуть') + '</button></div>';
    if (!open) return head + '<div class="tiny mu">Только закрытые проекты. Свёрнуто, чтобы не мешать в работе.</div></div>';
    var p = S.anPeriod, range = p.mode === 'custom' ? { from: p.from, to: p.to } : KC.periodRange(p.mode);
    var res = KC.closedProjectsAnalysis(KC.liveProjects(managedOps(),S.meta.projects), range.from, range.to), t = res.total;
    var openCount = 0; KC.projectStats(managedOps()).list.forEach(function (m) { var pm = S.meta.projects[m.project || '']; if (m.project && !KC.projectInTrash(pm) && !(pm && pm.status === 'done')) openCount++; });
    var chips = '<div class="wsel" style="flex-wrap:wrap">' + AN_PERIODS.map(function (x) { return '<button type="button" class="chip ' + (p.mode === x[0] ? 'on' : '') + '" data-act="anper" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var custom = p.mode === 'custom' ? '<div class="row" style="gap:8px"><input class="input" type="date" id="an-from" value="' + esc(p.from) + '" aria-label="С"><input class="input" type="date" id="an-to" value="' + esc(p.to) + '" aria-label="По"></div>' : '';
    var span = (range.from || range.to) ? ruDateFull(range.from) + ' — ' + ruDateFull(range.to) : 'весь период';
    var row = function (label, val, cls) { return '<div class="row between" style="align-items:baseline"><span class="mu">' + label + '</span><span class="bold num ' + cls + '" style="font-size:20px">' + val + '</span></div>'; };
    var sums = '<div style="display:flex;flex-direction:column;gap:6px">' + row('Приход', money(t.income), 'pos') + row('Расход', money(t.expense), 'neg') +
      '<div class="tiny mu" style="text-align:right">прямые ' + money(t.variable) + ', доля постоянных ' + money(t.fixed) + '</div>' + row('Прибыль', money(t.net), t.net < 0 ? 'neg' : 'pos') +
      (t.margin == null ? '' : '<div class="tiny mu" style="text-align:right">рентабельность ' + Math.round(t.margin * 100) + '%</div>') + '</div>';
    var meta = '<div class="small">Закрытых проектов за период: <b>' + t.count + '</b>. В работе (в расчёт не входят): <b>' + openCount + '</b>.</div><div class="tiny mu">Период: ' + span + ', по дате закрытия проекта. Итоги обновляются по текущим операциям.</div>';
    var rows = res.list.length ? '<div class="list">' + res.list.map(function (x) {
      return '<button type="button" class="op glass" data-act="openproject" data-p="' + esc(x.project) + '"><div style="flex:1;min-width:0"><div class="t">' + esc(x.project) + '</div><div class="s num">закрыт ' + ruDateFull(x.doneDate) + ', приход ' + money(x.income) + ', расход ' + money(x.expense) + '</div></div><div class="t num ' + (x.net < 0 ? 'neg' : 'pos') + '">' + money(x.net) + '</div></button>';
    }).join('') + '</div>' : '<div class="small mu">За этот период закрытых проектов нет.</div>';
    return head + chips + custom + meta + sums + rows + '</div>';
  }
  function ruDateFull(iso) { if (!iso) return '…'; var p = iso.split('-'); return p[2] + '.' + p[1] + '.' + p[0]; }
  var projectSelection = new Set(), projectSelecting = false, projectBlockedMove = null;

  function projectBulkHtml() {
    var count = projectSelection.size;
    return '<div class="row gap8 wrap"><span role="status">Выбрано: ' + count + '</span>' +
      '<select id="project-bulk-action" class="input" style="width:auto;max-width:100%" aria-label="Действие с выбранными проектами"' + (count ? '' : ' disabled') + '>' +
      '<option value="">Действие…</option><optgroup label="Переместить в стадию">' +
      KC.CRM.STAGES.map(function (stage) {
        return '<option value="move:' + stage.n + '">' + esc(stage.name) + '</option>';
      }).join('') + '</optgroup><option value="delete">Удалить в корзину</option><option value="copy">Копировать карточки</option></select></div>' +
      (projectBlockedMove ? '<div class="banner warn">Не перенесено из-за обязательных полей: ' + projectBlockedMove.keys.length +
        '. Стадия «' + esc(KC.crmStageInfo(projectBlockedMove.stage).name) + '». ' +
        '<button type="button" class="btn" data-act="project-bulk-force">Перенести их без проверки полей</button></div>' : '');
  }

  function projectExists(key) {
    return !!key && (Object.prototype.hasOwnProperty.call(S.meta.projects, key) ||
      S.records.some(function (r) { return r.project === key; }));
  }

  function copyProjectCard(key) {
    var name = key + ' (копия)', next = name, suffix = 2;
    while (projectExists(next)) next = name + ' ' + suffix++;
    var copy = KC.crmNewCard(KC.nowISO(), 'Скопировано из проекта «' + key + '»');
    copy.f = Object.assign({}, S.meta.projects[key] && S.meta.projects[key].f);
    S.meta.projects[next] = copy;
    addLog('project', 'Создана копия проекта «' + key + '» → «' + next + '»');
  }

  function runProjectBulk(action, force) {
    var stage = action.indexOf('move:') === 0 ? Number(action.slice(5)) : 0;
    var keys = (force ? projectBlockedMove.keys : Array.from(projectSelection)).filter(function (key) {
      return projectExists(key) && !KC.projectInTrash(S.meta.projects[key]);
    });
    if (!keys.length) return;
    if (action === 'delete' && !confirm('Переместить в корзину выбранные карточки (' + keys.length + ')? Операции и задачи сохранятся.')) return;
    var moved = 0, closeErrors = 0, blocked = [];
    keys.forEach(function (key) {
      if (stage) {
        var result = crmMoveTo(key, stage, force, true);
        if (result.missing) { blocked.push(key); return; }
        if (result.ok) moved++;
        if (result.closeError) closeErrors++;
      } else if (action === 'delete') {
        writeProjectTrash(key, true);
      } else if (action === 'copy') {
        copyProjectCard(key);
      }
    });
    if (!stage || moved) persist();
    projectSelection = new Set(blocked);
    projectBlockedMove = blocked.length ? { keys: blocked, stage: stage } : null;
    render();
    if (stage) toast('Перемещено: ' + moved + (closeErrors ? '. Итог не рассчитан для карточек: ' + closeErrors : ''));
    else toast((action === 'delete' ? 'Перемещено в корзину: ' : 'Создано копий: ') + keys.length);
  }

  function projectFocusButton(key) {
    var focus = S.meta.projects[key] && S.meta.projects[key].focus;
    var label = 'Особое внимание · ' + key;
    return '<button type="button" class="iconbtn project-focus-flag" data-act="project-focus-toggle" data-p="' + esc(key) +
      '" aria-label="' + esc(label) + '" title="Особое внимание" aria-pressed="' + !!(focus && focus.marked) + '">!</button>';
  }
  function updateProjectFocus(key, marked, note) {
    if (!projectExists(key) || KC.projectInTrash(S.meta.projects[key])) return;
    var now = KC.nowISO(), project = S.meta.projects[key] || KC.crmNewCard(now);
    S.meta.projects[key] = Object.assign({}, project, { focus: { marked: marked, note: note, at: now } });
    return true;
  }
  function projectFocusList(keys) {
    var current=KC.liveProjects(managedOps(),S.meta.projects,keys);
    var today = KC.today();
    var contracts=KC.contractMap(S.records,S.meta.projects,S.meta.leads,today);
    var finances = new Map(KC.projectStats(managedOps()).list.map(function (row) { return [row.project, row]; }));
    var cards = keys.map(function (key) {
      var project = S.meta.projects[key], closed = project.status === 'done';
      var first=contracts.get(key)?.start;
      var timing = KC.crmTiming(project, today, first), due = KC.crmScheduledDue(project, first);
      return { key: key, project: project, closed: closed, timing: timing, due: due,
        sortDate: closed || timing.mode === 'none' || timing.mode === 'shipped' ? '9999-12-31' : due };
    });
    cards.sort(function (a, b) { return a.sortDate.localeCompare(b.sortDate) || a.key.localeCompare(b.key, 'ru'); });
    return '<div class="list" id="projlist">' + (cards.map(function (card) {
      var key = card.key, timing = card.timing, note = card.project.focus.note || '';
      var deadline = timing.mode === 'shipped' ? 'Отгружено' : card.closed ? 'Завершён' : timing.mode === 'none' ? 'Срок не указан' :
        timing.mode === 'overdue' ? 'Просрочено на ' + timing.days + ' раб. дн.' :
        card.due === today ? 'Срок сегодня' : 'Осталось ' + timing.days + ' раб. дн.';
      var details = '<span class="pill project-focus-stage">' + esc(KC.crmStageInfo(KC.crmStage(card.project)).name) + '</span>' +
        '<span class="small' + (!card.closed && timing.mode === 'overdue' ? ' neg bold' : '') + '">' + deadline +
        (!card.closed && timing.mode !== 'none' && timing.mode !== 'shipped' ? ' · Сдача ' + esc(ruDateFull(card.due)) : '') + '</span>';
      var reason = note.trim() ? '<span class="small project-focus-reason">' + esc(note) + '</span>' : '';
      var finance = finances.get(key) || { income: 0, expense: 0 };
      var tile = { key: key, closed: card.closed, doneAt: card.project.doneAt,
        net: current[key].result?.net, income: finance.income, expense: finance.expense,
        sum: (contracts.get(key)?.total || 0)/100, mode: timing.mode, pct: timing.pct, next: KC.crmField(card.project, 'next') };
      return projectCardWithTask(key, crmTileButton(tile, details, reason));
    }).join('') || '<p class="mu">Отмеченных проектов не найдено.</p>') + '</div>';
  }

  // План продаж над воронкой, независимо от поиска и фильтра лидов.
  var salesPeriod = '', salesEdit = null;
  function salesView() {
    var today=KC.today(), current=today.slice(0,7), month=salesPeriod || current;
    var year=month.slice(0,4), d=KC.salesMonth(S.meta.projects,S.meta.salesPlans,month,today,S.meta.leads,S.records);
    var years=new Set([year,current.slice(0,4)]);
    Object.keys(S.meta.salesPlans).forEach(function(m){years.add(m.slice(0,4));});
    d.years.forEach(function(y){years.add(y);});
    for(var i=-5;i<=2;i++)years.add(String(Number(current.slice(0,4))+i));
    var months=Array.from({length:12},function(_,i){
      var m=String(i+1).padStart(2,'0');
      return [m,KC.monthLabel(year+'-'+m).split(' ')[0]];
    });
    var pct=d.percent===null?'—':d.percent.toLocaleString('ru-RU',{maximumFractionDigits:2})+' %';
    var delta=d.fact===d.plan?'План выполнен':
      (d.fact>d.plan?'Сверх плана · ':'Осталось · ')+money(Math.abs(d.plan-d.fact));
    var edit=salesEdit && salesEdit.month===month && salesEdit.mode===S.mode;
    function project(row) {
      return '<button type="button" class="sales-item" '+
        (row.leadId?'data-act="ld-open" data-id="'+esc(row.leadId)+'"':'data-act="sales-open" data-p="'+esc(row.name)+'"')+'><span>'+
        esc(row.name)+'<small>'+esc(row.reason || ('Предоплата '+ruDate(row.date)+' · '+row.source))+'</small></span>'+
        (row.amount?'<b>'+money(row.amount)+'</b>':'›')+'</button>';
    }
    return '<section class="sales" aria-label="План продаж">'+
      '<div class="sales-period"><button class="btn" data-act="sales-prev" aria-label="Предыдущий месяц">‹</button>'+
      '<select class="input" id="sales-month" aria-label="Месяц">'+reportOptions(months,month.slice(5))+'</select>'+
      '<select class="input" id="sales-year" aria-label="Год">'+reportOptions(Array.from(years).sort().map(function(y){return [y,y];}),year)+'</select>'+
      '<button class="btn" data-act="sales-next" aria-label="Следующий месяц">›</button></div>'+
      (month!==current?'<button class="chip" data-act="sales-current">Текущий месяц</button>':'')+
      '<div class="glass sales-box"><div class="row between wrap gap8"><b>План продаж</b><strong>'+pct+'</strong></div>'+
      '<div class="sales-track" role="img" aria-label="Выполнение плана · '+pct+'"><span style="width:'+Math.min(100,d.percent||0)+'%"></span></div>'+
      '<div class="sales-totals"><div><small>План · 100 %</small><b>'+money(d.plan)+'</b></div>'+
      '<div><small>Факт</small><b>'+money(d.fact)+'</b></div></div>'+
      '<div class="'+(d.fact>=d.plan?'pos':'mu')+'">'+delta+'</div>'+
      (edit?'<label>План на '+KC.monthLabel(month)+', ₽<input class="input" id="sales-value" inputmode="decimal" value="'+esc(salesEdit.value)+'" aria-describedby="sales-error"></label><div class="neg" id="sales-error" role="alert"></div>'+
        '<div class="row gap8 wrap"><button class="btn main" data-act="sales-save">Сохранить</button><button class="btn" data-act="sales-cancel">Отмена</button></div>':
        '<button class="btn" data-act="sales-edit">Изменить план</button>')+
      '<details class="sales-list"><summary>Продажи за месяц · '+d.rows.length+'</summary>'+
      '<small>Полная сумма договора из лида или проекта. Продажа учитывается один раз по первому поступлению без отметки «Авансовый платёж».</small>'+
      (d.rows.map(project).join('') || '<div class="mu">За этот месяц продаж нет</div>')+'</details>'+
      (d.missing.length?'<details class="sales-list"><summary>Не вошли в расчёт · '+d.missing.length+'</summary>'+d.missing.map(project).join('')+'</details>':'')+'</div></section>';
  }
  function salesAction(a,t) {
    var month=salesPeriod || KC.today().slice(0,7), old=S.meta.salesPlans[month];
    if(a==='sales-open')return openProjectCard(t.dataset.p,false);
    if(a==='sales-edit'){
      salesEdit={month:month,mode:S.mode,stamp:old?.updatedAt,value:money(KC.salesPlanAmount(S.meta.salesPlans,month)).replace(/[\s₽]/g,'')};
      render();$('#sales-value').focus();return;
    }
    if(a==='sales-save'){
      if(!salesEdit || salesEdit.month!==month || salesEdit.mode!==S.mode || salesEdit.stamp!==old?.updatedAt)
        return toast('План изменился. Отмените ввод и откройте его заново.');
      var raw=$('#sales-value').value.trim(), amount=KC.parseMoney(raw);
      if(!/^\d[\d\s]*([,.]\d{1,2})?$/.test(raw)||!Number.isSafeInteger(amount)||amount<0)
        return $('#sales-error').textContent='Введите сумму в рублях, до двух знаков после запятой';
      S.meta.salesPlans[month]={amount:amount,updatedAt:KC.nowISO()};
      addLog('project','План продаж · '+KC.monthLabel(month)+' · '+money(amount));
      persist();
    }
    if(a==='sales-next'||a==='sales-prev')salesPeriod=KC.shiftMonth(month,a==='sales-next'?1:-1);
    if(a==='sales-current')salesPeriod='';
    salesEdit=null;
    render();
  }

  function viewProjects() {
    var q = S.projQuery.toLowerCase();
    var focusKeys = Object.keys(S.meta.projects).filter(function (key) {
      var pm = S.meta.projects[key];
      return pm.focus && pm.focus.marked && !KC.projectInTrash(pm);
    });
    var out = '<div class="row between"><div class="row gap8"><div class="h2" style="margin:0">Проекты</div>' +
      '<button type="button" class="iconbtn task-add" data-act="project-new" aria-label="Новый проект" title="Новый проект" aria-controls="project-new-form" aria-expanded="false">' + svg('plus', 22) +
      '</button></div><button type="button" class="iconbtn glass" data-act="theme" aria-label="Сменить тему">' + svg(S.theme === 'dark' ? 'sun' : 'moon') + '</button></div>';
    out += '<form id="project-new-form" class="glass" style="padding:12px 14px" hidden>' +
      '<label for="project-new-name" class="small">Название проекта</label>' +
      '<input id="project-new-name" class="input" type="text" required autocomplete="off" style="margin:8px 0">' +
      '<div class="row gap8 wrap"><button type="submit" class="btn main">Создать</button>' +
      '<button type="button" class="btn" data-act="project-new-cancel">Отмена</button></div></form>';
    out += '<div class="searchbox">' + svg('search', 18) + '<input id="pq" class="input" type="search" enterkeyhint="search" placeholder="Поиск по названию" value="' + esc(S.projQuery) + '" autocomplete="off"></div>';
    out += '<div class="wsel" role="group" aria-label="Вид проектов">' + [['board', 'Доска'], ['list', 'Список'], ['focus', 'Фокус · ' + focusKeys.length]].map(function (x) { return '<button type="button" class="chip ' + (S.projMode === x[0] ? 'on' : '') + '" data-act="projmode" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    if (S.projMode === 'focus') return out + projectFocusList(focusKeys.filter(function (key) {
      return !q || key.toLowerCase().includes(q);
    })) + projectTrashHtml();
    out += '<div><button type="button" class="btn" data-act="project-bulk-toggle" aria-expanded="' + projectSelecting + '" aria-controls="project-bulk-tools">' +
      (projectSelecting ? 'Завершить выбор' : 'Выбрать карточки') + '</button></div>' +
      '<div id="project-bulk-tools"' + (projectSelecting ? '' : ' hidden') + '>' + (projectSelecting ? projectBulkHtml() : '') + '</div>';
    out += analysisHtml();
    if (S.projMode === 'board') return out + '<div id="projlist">' + crmBoardHtml() + '</div>' + projectTrashHtml();
    var rows = KC.projectStats(managedOps()).list;
    var withOperations = new Set(rows.map(function (row) { return row.project; }));
    Object.keys(S.meta.projects).forEach(function (key) {
      if (key && !withOperations.has(key)) rows.push({ project: key, income: 0, expense: 0, profit: 0, margin: null });
    });
    var list = rows.filter(function (m) {
      return !KC.projectInTrash(S.meta.projects[m.project]) && (!q || (m.project || 'без проекта').toLowerCase().indexOf(q) >= 0);
    });
    out += '<div class="list" id="projlist">' + (list.length ? list.map(function (m) {
      var name = m.project || 'Без проекта', pct = m.margin == null ? null : Math.round(m.margin * 100), noIncome = m.income === 0 && m.expense > 0;
      var doneMeta = S.meta.projects[m.project || ''], isDone = doneMeta && doneMeta.status === 'done';
      return projectCardWithTask(m.project, '<button type="button" class="op glass" data-act="openproject" data-p="' + esc(m.project || '__none__') + '" style="' + (noIncome ? 'border-color:var(--neg)' : '') + '"><div style="flex:1;min-width:0"><div class="t">' + esc(name) + (isDone ? ' <span class="pill">завершён</span>' : '') + (doneMeta && doneMeta.shippingMark && doneMeta.shippingMark.shipped ? ' <span class="pill">Отгружено</span>' : '') + '</div><div class="s num">приход ' + money(m.income) + ', расход ' + money(m.expense) + (noIncome ? ' · приход не внесён?' : '') + '</div>' + (pct != null && pct > 0 ? '<div class="track"><div class="fill" style="width:' + Math.min(100, pct) + '%"></div></div>' : '') + '</div><div style="text-align:right"><div class="t num ' + (m.profit < 0 ? 'neg' : '') + '">' + money(m.profit) + '</div><div class="s">' + (pct == null ? 'нет данных' : pct + '%') + '</div></div></button>');
    }).join('') : '<div class="glass mu" style="padding:18px;text-align:center">Проектов пока нет</div>') + '</div>';
    return out + projectTrashHtml();
  }
  function projectTrashHtml() {
    var projects = S.meta.projects, open = S.projectTrashOpen;
    var keys = Object.keys(projects).filter(function (key) { return KC.projectInTrash(projects[key]); });
    keys.sort(function (a, b) { return projects[b].trash.at.localeCompare(projects[a].trash.at) || a.localeCompare(b, 'ru'); });
    var body = '';
    if (open) body = keys.length ? keys.map(function (key) {
      return '<div class="row between gap8 wrap"><button type="button" class="btn" style="flex:1;min-width:0;overflow-wrap:anywhere;text-align:left" data-act="project-trash-open" data-p="' + esc(key) + '">' + esc(key) + '</button><button type="button" class="btn" data-act="project-restore" data-p="' + esc(key) + '">Восстановить</button></div>';
    }).join('') : '<div class="small mu">Корзина пуста</div>';
    return '<section class="dec glass"><button type="button" class="btn wide" data-act="project-trash-toggle" aria-expanded="' + open + '" aria-controls="project-trash">Корзина (' + keys.length + ')</button><div id="project-trash"' + (open ? '' : ' hidden') + '>' + (open ? '<div class="list">' + body + '</div>' : '') + '</div></section>';
  }
  function writeProjectTrash(key, deleted) {
    var pm = S.meta.projects[key], now = KC.nowISO();
    if (!key || KC.projectInTrash(pm) === deleted) return;
    S.meta.projects[key] = Object.assign({}, pm || KC.crmNewCard(now), { trash: { at: now, deleted: deleted } });
    addLog('project', 'Проект «' + key + '» ' + (deleted ? 'перемещён в корзину' : 'восстановлен из корзины'));
    return true;
  }
  function setProjectTrash(key, deleted) {
    if (!writeProjectTrash(key, deleted)) return;
    persist();
    render();
    toast(deleted ? 'Проект перемещён в корзину' : 'Проект восстановлен');
  }

  /* ---------- экран: выписки ---------- */
  function decisionHtml(d) {
    var row = d.row, rowTxt = row ? ruDate(row.date) + ', ' + money(row.amount, { sign: true }) + (row.counterparty ? ', ' + esc(row.counterparty) : '') : '';
    if (d.type === 'choose') {
      var btns = d.candidates.map(function (id) { var r = byId(id); if (!r || r.bankKey) return ''; return '<button type="button" class="btn" data-act="resolve" data-id="' + d.id + '" data-c="' + esc(id) + '">Привязать к записи от ' + esc(ruDate(r.date)) + (r.description ? ' (' + esc(r.description) + ')' : '') + '</button>'; }).join('');
      return '<div class="dec glass"><div class="bold">' + esc(wname(d.wallet)) + ': строка выписки подходит к нескольким записям</div><div class="small mu">Строка: ' + rowTxt + '. К какой записи привязать?</div><div class="opts">' + btns + '<button type="button" class="btn" data-act="resolve" data-id="' + d.id + '" data-c="new">Добавить как новую запись</button></div></div>';
    }
    if (d.type === 'only_in_bank') return '<div class="dec glass"><div class="bold">Есть у ' + esc(wname(d.wallet)) + ', нет у нас: ' + money(row.amount, { sign: true }) + '</div><div class="small mu">Строка выписки: ' + rowTxt + (row.purpose ? '. ' + esc(row.purpose) : '') + '. В вашем учёте такой записи нет.</div><div class="opts"><button type="button" class="btn main" data-act="resolve" data-id="' + d.id + '" data-c="add">Добавить в учёт</button><button type="button" class="btn" data-act="resolve" data-id="' + d.id + '" data-c="ignore">Это ошибка Промоса</button></div></div>';
    var r = byId(d.recId); if (!r) return '';
    return '<div class="dec glass"><div class="bold">Нет в выписке ' + esc(wname(d.wallet)) + ': ' + money(r.amount, { sign: true }) + '</div><div class="small mu">Ваша запись от ' + esc(ruDate(r.date)) + (r.description ? ' («' + esc(r.description) + '»)' : '') + ' попадает в период выписки, но в ней не найдена.</div><div class="opts"><button type="button" class="btn" data-act="resolve" data-id="' + d.id + '" data-c="keep">Оставить как есть</button><button type="button" class="btn" data-act="edit" data-id="' + esc(r.id) + '">Открыть запись</button><button type="button" class="btn danger" data-act="resolve" data-id="' + d.id + '" data-c="delete">Удалить запись</button></div></div>';
  }
  function syncCard() {
    var last = S.meta.stmCheckedAt ? 'Последняя проверка: ' + esc(ruDate(S.meta.stmCheckedAt)) + ', ' + esc(S.meta.stmCheckedAt.slice(11, 16)) + ' UTC. ' : 'Папка ещё не проверялась. ';
    var cfg = !S.admin ? (S.meta.stmUrl ? '' : '<div class="small mu">Ссылка скрипта выписок не задана. Её вставляют в режиме администратора (Настройки, внизу).</div>') : S.meta.stmUrl ? '<div class="small mu">Ссылка скрипта сохранена. <button type="button" class="linkbtn" data-act="stmurlclear">Удалить</button></div>' :
      '<div class="field"><label>Ссылка скрипта выписок (как пароль, никому не показывайте)</label><input class="input" id="stm-url" placeholder="https://script.google.com/macros/s/…/exec?key=…" autocomplete="off"></div><button type="button" class="btn" data-act="stmurlsave">Сохранить ссылку</button>';
    return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold" style="font-size:15px">Автозагрузка из папки на Диске</div><div class="small mu">' + last + 'Новые файлы из папки читаются и сверяются, уже прочитанные пропускаются.</div>' +
      '<button type="button" class="btn main" data-act="stmsync"' + (S.stmBusy ? ' disabled' : '') + '>' + (S.stmBusy ? 'Проверяю…' : 'Синхронизировать выписки') + '</button><div class="small" id="stmstatus" style="white-space:pre-wrap">' + esc(S.stmMsg || '') + '</div>' + (S.meta.stmUrl && S.admin ? '<button type="button" class="btn" data-act="stmdiag"' + (S.stmBusy ? ' disabled' : '') + '>Проверить связь со скриптом</button>' : '') + cfg + '</div>';
  }
  function stmCard(id, desc) {
    var last = null; S.meta.statements.forEach(function (s) { if (s.wallet === id) last = s; });
    return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="row between"><div class="bold" style="font-size:15px">' + esc(wname(id)) + '</div><span class="pill warn">' + esc(desc) + '</span></div><div class="small mu">' + (last ? 'Последняя загрузка: ' + esc(ruDate(last.at)) + ', период ' + esc(ruDate(last.from)) + ' — ' + esc(ruDate(last.to)) + ', строк ' + last.rows + '.' : 'Выписок ещё не загружали.') + '</div>' +
      '<label class="btn" style="display:flex;align-items:center;justify-content:center;cursor:pointer;border-color:var(--chiponb);color:var(--acclink);font-weight:600">Загрузить выписку (xlsx)<input type="file" accept=".xlsx,.xls,.csv" data-stm="' + id + '" hidden></label>' +
      (S.mode === 'test' && S.admin ? '<button type="button" class="btn" data-act="teststm" data-w="' + id + '">Прогнать тестовую выписку</button>' : '') + '</div>';
  }
  function openDecisionsCount() { return S.decisions.filter(function (x) { return !x.resolvedAt; }).length; }
  function settingsStatements() {
    var out = '';
    out += syncCard() + stmCard('alfa', 'или вручную из файла') + stmCard('promos', 'или вручную из файла');
    var decs = S.decisions.filter(function (x) { return !x.resolvedAt; }).map(decisionHtml).filter(Boolean);
    out += '<div class="dayh">Нужно ваше решение: ' + decs.length + '</div>' + (decs.length ? decs.join('') : '<div class="glass mu small" style="padding:14px">Всё сверено, решений нет</div>');
    var un = KC.unpairedTransfers(S.records);
    if (un.length) out += '<div class="dayh">Переводы без пары: ' + un.length + '</div><div class="list">' + un.map(function (r) { return opRow(r); }).join('') + '</div>';
    return out;
  }

  /* ---------- экран: настройки (статьи, данные и копии, выписки) ---------- */
  function artUsageCount(a, use) { return use[a.name.toLowerCase()] || 0; }
  function artRow(a, use) {
    var pills = '<span class="pill">' + (a.kind === 'income' ? 'приход' : 'расход') + '</span>' + (a.system ? '<span class="pill">системная</span>' : '') + (a.archived ? '<span class="pill">в архиве</span>' : '');
    return '<button type="button" class="op glass" data-act="art-open" data-id="' + esc(a.id) + '"><div style="flex:1;min-width:0"><div class="t">' + esc(a.name) + '</div><div class="tags">' + pills + '</div></div><div class="s num" style="align-self:center">' + artUsageCount(a, use) + ' оп.</div></button>';
  }
  function settingsArticles() {
    var cat = S.meta.articles, use = KC.articleUsage(S.records), out = '';
    out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Справочник статей</div><div class="small mu">Единый список статей для всех записей и для финансовой модели. В формах статьи только выбираются, названия и виды деятельности меняются только здесь.</div><button type="button" class="btn main wide" data-act="art-open" data-id="">Добавить статью</button>' +
      (S.mode === 'test' && !cat.filter(function (x) { return !x.system; }).length ? '<button type="button" class="btn wide" data-act="seedcat">Добавить тестовый список статей</button>' : '') + '</div>';
    var pending = cat.filter(function (x) { return !x.system && !x.archived && x.activity === 'none'; }).length;
    if (pending) out += '<div class="banner warn">Не указан вид деятельности: ' + pending + ' ' + (pending === 1 ? 'статья' : 'статей') + '. Откройте статью и укажите вид деятельности.</div>';
    var counts = KC.ACTIVITIES.map(function (act) { return act.name + ' ' + cat.filter(function (x) { return !x.archived && x.activity === act.id; }).length; }).join(', '), archN = cat.filter(function (x) { return x.archived; }).length;
    if (cat.length) out += '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="row between"><div class="bold" style="font-size:15px">Список статей: ' + cat.length + '</div><button type="button" class="btn" data-act="artListToggle" aria-expanded="' + (S.artListOpen ? 'true' : 'false') + '" style="min-height:36px;padding:0 14px">' + (S.artListOpen ? 'Свернуть' : 'Показать') + '</button></div><div class="tiny mu">' + esc(counts) + (archN ? ', архив ' + archN : '') + '. Список скрыт, чтобы не мешать.</div></div>';
    if (S.artListOpen) {
      KC.ACTIVITIES.forEach(function (act) {
        var list = cat.filter(function (x) { return !x.archived && x.activity === act.id; }).sort(function (p, q) { return p.system !== q.system ? (p.system ? 1 : -1) : p.kind !== q.kind ? (p.kind === 'expense' ? -1 : 1) : (p.name < q.name ? -1 : 1); });
        if (list.length) out += '<div class="dayh">' + esc(act.name) + ': ' + list.length + '</div><div class="list">' + list.map(function (x) { return artRow(x, use); }).join('') + '</div>';
      });
      var arch = cat.filter(function (x) { return x.archived; });
      if (arch.length) out += '<div class="dayh">Архив: ' + arch.length + '</div><div class="list">' + arch.map(function (x) { return artRow(x, use); }).join('') + '</div>';
    }
    if (!cat.length) out += '<div class="glass mu small" style="padding:14px">Справочник пуст. Добавьте статьи вручную или загрузите сводную таблицу: статьи из неё добавятся сами, а вид деятельности вы укажете здесь.</div>';
    return out;
  }
    function settingsData() {
    var out = '';
    var live = S.records.filter(function (r) { return !r.deleted; }).length;
    out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">База: ' + (S.mode === 'test' ? 'тестовая' : 'рабочая') + '</div><div class="small mu">Записей: ' + live + '. ' + (CFG.firebase ? esc(S.sync.text || 'Облако не подключено') : 'Данные хранятся только в этом браузере или телефоне. Облако Firebase не подключено.') + '</div><div class="tiny mu">Права: у всех, кто имеет доступ к инструменту, полные права, включая настройки статей. Список доступа задаётся в правилах Firebase (файл firestore.rules).</div>' +
      (CFG.firebase && Remote.authMod && !Remote.user ? '<button type="button" class="btn main" data-act="signin">Войти через Google</button>' : '') +
      (CFG.allowProd && S.admin ? '<button type="button" class="btn" data-act="switchmode">' + (S.mode === 'test' ? 'Перейти на рабочую базу' : 'Перейти на тестовую базу') + '</button>' : '') + '</div>';
    out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Резервная копия</div><div class="small mu">' + (S.meta.lastBackupAt ? 'Последняя копия: ' + esc(ruDate(S.meta.lastBackupAt)) + '.' : 'Копия ещё не делалась.') + ' JSON нужен для восстановления, xlsx только для просмотра. На iPhone JSON откроется в меню «Поделиться»: выберите «Сохранить в Файлы». Раз в неделю копию нужно сохранять на Google Диск: автоматически этот шаг пока не работает, нужен серверный планировщик.</div><button type="button" class="btn main" data-act="backup">Скачать копию для восстановления (JSON)</button><button type="button" class="btn" data-act="backupxlsx">Скачать таблицу для просмотра (xlsx)</button>' +
      (S.admin ? '<label class="btn" style="display:flex;align-items:center;justify-content:center;cursor:pointer">Восстановить из копии (JSON)<input type="file" accept=".json,application/json" id="restorefile" hidden></label>' : '') + '</div>';
    if (S.admin) out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Импорт сводной таблицы</div><div class="small mu">Таблица с колонками Финолога (xlsx). Ниже можно указать, сколько первых строк загрузить: для проверки хватит 5.</div><input id="importlimit" class="input" type="text" inputmode="numeric" placeholder="Сколько строк загрузить (пусто = все)"><label class="btn" style="display:flex;align-items:center;justify-content:center;cursor:pointer">Выбрать файл xlsx<input type="file" accept=".xlsx,.xls" id="summaryfile" hidden></label></div>';
    if (S.admin) out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Перенос из дашборда заказов</div><div class="small mu">Файл выгрузки дашборда (JSON). Сначала откроется окно с цифрами: что склеено с вашими карточками, что новое. Данные вносятся только после подтверждения. Повторный перенос не создаёт дублей. Перед внесением сделайте копию JSON.</div><label class="btn" style="display:flex;align-items:center;justify-content:center;cursor:pointer">Выбрать файл дашборда (JSON)<input type="file" accept=".json,application/json" id="dashfile" hidden></label></div>';
    if (S.admin) out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Исправление дат импорта</div><div class="small mu">Если сводная таблица была загружена до 02.11.2026, её даты могли сдвинуться на день назад (например, 30 октября записано как 29 октября). Кнопка покажет, сколько записей затронуто, и спросит подтверждение. Остатки не меняются. Сначала сделайте копию.</div><button type="button" class="btn" data-act="datefix">Исправить даты импорта</button></div>';
    if (S.mode === 'test' && S.admin) out += '<div class="glass" style="padding:14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Тестовая база</div><div class="small mu">Выдуманные данные для проверки. Сброс удаляет всю тестовую базу целиком, рабочая база не затрагивается.</div><button type="button" class="btn" data-act="seed">Добавить тестовые данные</button><button type="button" class="btn danger" data-act="resetTest">Сбросить тестовую базу</button></div>';
    var log = S.log.slice(-30).reverse();
    out += '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="row between"><div class="bold" style="font-size:15px">Журнал изменений: ' + S.log.length + '</div><button type="button" class="btn" data-act="logToggle" aria-expanded="' + (S.logOpen ? 'true' : 'false') + '" style="min-height:36px;padding:0 14px">' + (S.logOpen ? 'Свернуть' : 'Показать') + '</button></div>' + (S.logOpen ? '' : '<div class="tiny mu">Свёрнут. Показывает последние 30 записей.</div>') + '</div>';
    if (S.logOpen) out += '<div class="glass" style="padding:4px 14px">' + (log.length ? '<table class="tb"><tbody>' + log.map(function (l) { return '<tr><td class="mu small" style="white-space:nowrap">' + esc(ruDate(l.at)) + '</td><td>' + esc(l.summary) + '</td></tr>'; }).join('') + '</tbody></table>' : '<div class="small mu" style="padding:12px 0">Пока пусто</div>') + '</div>';
    return out;
  }
  // режим администратора: показывает служебные настройки; хранится только в памяти, при перезапуске приложения выключается
  function setAdmin(v) { S.admin = !!v; render(); }
  function viewSettings() {
    var sw = '<button type="button" class="admsw' + (S.admin ? ' on' : '') + '" data-act="adminToggle" role="switch" aria-checked="' + (S.admin ? 'true' : 'false') + '" aria-label="Режим администратора" title="Режим администратора: показывает служебные функции"><span class="admtrack"><i></i></span><span>Админ</span></button>';
    var out = '<div class="row between"><div class="h2" style="margin:0">Настройки</div><div class="row gap8">' + sw + '<button type="button" class="iconbtn glass" data-act="theme" aria-label="Сменить тему">' + svg(S.theme === 'dark' ? 'sun' : 'moon') + '</button></div></div>';
    if (S.admin) out += '<div class="banner info">Режим администратора включён: видны служебные функции (импорт сводной, исправление дат, восстановление из копии, сброс тестовой базы, переключатель базы, ссылка скрипта выписок). Выключите, когда закончите; при перезапуске он выключается сам.</div>';
    var nd = openDecisionsCount(), tab = function (v, label) { return '<button type="button" class="' + (S.settingsTab === v ? 'on' : '') + '" data-act="stab" data-v="' + v + '">' + label + '</button>'; };
    if (teamEnabled) out += '<div class="glass team-session row between wrap gap8"><span>' + esc(Remote.user.email || '') + '</span><button type="button" class="btn" data-act="team-signout">Выйти</button></div>';
    out += '<div class="seg glass">' + tab('articles', 'Статьи') + tab('data', 'Данные и копии') + tab('statements', 'Выписки' + (nd ? ' · ' + nd : '')) + (teamOwner() ? tab('team', 'Сотрудники') : '') + '</div>';
    if (S.settingsTab === 'team' && teamOwner()) return out + teamManage();
    return out + (S.settingsTab === 'data' ? settingsData() : S.settingsTab === 'statements' ? settingsStatements() : settingsArticles());
  }
  function openArtSheet(id) {
    var a = id ? S.meta.articles.filter(function (x) { return x.id === id; })[0] : null;
    S.artSheet = a ? { id: a.id, name: a.name, kind: a.kind, activity: a.activity, archived: a.archived, system: a.system, errors: [] } : { id: '', name: '', kind: 'expense', activity: 'operating', archived: false, system: false, errors: [] };
    renderArtSheet();
  }
  function renderArtSheet() {
    var d = S.artSheet, host = $('#asheet');
    if (!d) { if (host) host.remove(); return; }
    if (!host) { host = document.createElement('div'); host.id = 'asheet'; document.body.appendChild(host); }
    var used = d.id ? artUsageCount(d, KC.articleUsage(S.records)) : 0, lock = d.system ? ' disabled' : '';
    var h = '<div class="sheet" style="z-index:55"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="art-close" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px">' + (d.id ? 'Статья' : 'Новая статья') + '</div><span></span></div><div class="glass" style="overflow:hidden">';
    h += '<div class="field"><label for="a-name">Название</label><input id="a-name" class="input" type="text" autocomplete="off" value="' + esc(d.name) + '"' + lock + '></div>';
    h += '<div class="field"><label>Вид статьи</label><div class="seg"><button type="button" class="' + (d.kind === 'expense' ? 'on' : '') + '" data-act="art-kind" data-v="expense"' + (used || d.system ? ' disabled' : '') + '>Расход</button><button type="button" class="' + (d.kind === 'income' ? 'on' : '') + '" data-act="art-kind" data-v="income"' + (used || d.system ? ' disabled' : '') + '>Приход</button></div>' + (used ? '<div class="tiny mu">Вид нельзя менять: по статье есть операции (' + used + ').</div>' : '') + '</div>';
    h += '<div class="field"><label>Вид деятельности</label><div class="wsel">' + KC.ACTIVITIES.map(function (x) { return '<button type="button" class="chip ' + (d.activity === x.id ? 'on' : '') + '" data-act="art-act" data-v="' + x.id + '"' + lock + '>' + esc(x.name) + '</button>'; }).join('') + '</div></div>';
    if (d.kind === 'expense') h += '<p class="small mu">Расход с проектом относится к нему напрямую. Расход без проекта распределяется по долям поступлений независимо от статьи.</p>';

    h += '</div>';
    if (d.system) h += '<div class="tiny mu">Системная статья: используется для операций из выписок, пока им не назначена нужная статья. Менять её нельзя.</div>';
    h += '<div class="errs" id="aerrs">' + esc(d.errors.join('. ')) + '</div>';
    if (!d.system) h += '<button type="button" class="btn main wide" data-act="art-save">Сохранить</button>';
    if (d.id && !d.system) {
      if (d.archived) h += '<button type="button" class="btn wide" data-act="art-unarchive">Вернуть из архива</button>';
      else if (used) h += '<button type="button" class="btn wide" data-act="art-archive">В архив (скрыть из выбора)</button>';
      else h += '<button type="button" class="btn danger wide" data-act="art-delete">Удалить статью</button>';
    }
    h += '</div></div>';
    host.innerHTML = h;
  }
  function saveArticle() {
    var d = S.artSheet, cat = S.meta.articles;
    var errs = KC.validateArticleDraft(cat, d, d.id); if (errs.length) { d.errors = errs; return renderArtSheet(); }
    var clean = d.name.trim().replace(/\s+/g, ' ');
    if (d.id) {
      var art = cat.filter(function (x) { return x.id === d.id; })[0], oldName = art.name, patches = oldName !== clean ? KC.renameArticlePatches(S.records, oldName, clean) : [];
      var used = artUsageCount(art, KC.articleUsage(S.records));
      art.name = clean; art.activity = d.activity; if (!used) art.kind = d.kind; art.updatedAt = KC.nowISO();
      commit({ patches: patches }, 'catalog', 'Статья «' + clean + '» изменена' + (oldName !== clean ? ' (было «' + oldName + '», обновлено операций: ' + patches.length + ')' : ''));
    } else {
      cat.push(KC.newArticle({ name: clean, kind: d.kind, activity: d.activity }));
      addLog('catalog', 'Добавлена статья «' + clean + '»'); persist();
    }
    S.artSheet = null; renderArtSheet(); render(); toast('Статья сохранена');
  }
  function artAction(a, t) {
    var d = S.artSheet;
    if (a === 'art-close') { S.artSheet = null; return renderArtSheet(); }
    if (a === 'art-save') return saveArticle();
    if (a === 'art-kind') { d.kind = t.getAttribute('data-v'); return renderArtSheet(); }
    if (a === 'art-act') { d.activity = t.getAttribute('data-v'); return renderArtSheet(); }
    var art = S.meta.articles.filter(function (x) { return x.id === d.id; })[0]; if (!art) return;
    if (a === 'art-archive' || a === 'art-unarchive') { art.archived = a === 'art-archive'; art.updatedAt = KC.nowISO(); addLog('catalog', 'Статья «' + art.name + '» ' + (art.archived ? 'отправлена в архив' : 'возвращена из архива')); persist(); S.artSheet = null; renderArtSheet(); render(); return; }
    if (a === 'art-delete') { S.meta.articles = S.meta.articles.filter(function (x) { return x.id !== d.id; }); S.meta.deletedArticles.push({ id: d.id, at: KC.nowISO() }); addLog('catalog', 'Удалена статья «' + art.name + '»'); persist(); S.artSheet = null; renderArtSheet(); render(); return toast('Статья удалена'); }
  }

  /* ---------- форма ввода ---------- */
  var ORDER = ['f-amount', 'f-cp', 'f-art', 'f-proj', 'f-desc'];
  function newForm() { return { type: 'expense', amount: '', wallet: 'cash', counterparty: '', article: '', project: '', description: '', date: KC.today(), planned: false, artSuggested: false, from: 'cash', to: 'alfa', editId: null, locked: false, errors: [] }; }
  function openForm(rec) {
    var f = newForm();
    if (rec) {
      f.editId = rec.id; f.type = KC.isTransfer(rec) ? 'transfer' : (rec.amount < 0 ? 'expense' : 'income');
      f.amount = String(Math.abs(rec.amount) / 100).replace('.', ','); f.wallet = rec.wallet; f.counterparty = rec.counterparty; f.contactId = rec.contactId || ''; f.article = rec.article; f.materialCategory=KC.materialKey(rec); f.salesAdvance = KC.isSalesAdvance(rec); f.project = rec.project;
      f.description = rec.description; f.date = rec.date; f.planned = rec.planned; f.artSuggested = rec.autofill === 'suggested'; f.locked = rec.source === 'bank' || !!rec.bankKey;
    }
    S.form = f; renderForm();
    if (contactPage.mode!==S.mode && !contactPage.loading) loadContacts();
  }
  function walletBtns(sel, key) {
    return '<div class="wsel">' + KC.WALLETS.filter(function (w) { return !w.hidden || sel === w.id; }).map(function (w) { return '<button type="button" class="chip ' + (sel === w.id ? 'on' : '') + '" data-act="wallet" data-k="' + key + '" data-v="' + w.id + '"' + (S.form.locked && key === 'wallet' ? ' disabled' : '') + '>' + esc(w.name) + '</button>'; }).join('') + '</div>';
  }
  function renderForm() {
    var f = S.form, host = $('#sheet'); if (!host) { host = document.createElement('div'); host.id = 'sheet'; document.body.appendChild(host); }
    if (!f) { host.remove(); return; }
    var title = (f.editId ? 'Операция' : 'Новая операция'), isTr = f.type === 'transfer', lock = f.locked ? ' disabled' : '';
    var ro = isTr && f.editId;
    var h = '<div class="sheet"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="closeform" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px">' + title + '</div>' + (f.editId ? '<button type="button" class="iconbtn" style="color:var(--neg)" data-act="deleterec" aria-label="' + (ro ? 'Удалить перевод (обе записи)' : 'Удалить операцию') + '">' + svg('trash', 22) + '</button>' : '<span style="width:44px"></span>') + '</div>';
    if(f.calendar){
      h+='<div class="seg glass"><button type="button" data-act="calendar-mode" data-v="once" class="'+(!f.recurring?'on':'')+'">Разовая</button><button type="button" data-act="calendar-mode" data-v="repeat" class="'+(f.recurring?'on':'')+'">Постоянная</button></div>';
      if(f.recurring)h+='<div class="tiny mu">Плановый расход без проекта. После сохранения график можно изменить в «Правилах».</div>';
    }
    if (!S.online&&!f.recurring) h += '<div class="banner warn">Нет связи: запись сохранится в телефоне и отправится позже</div>';
    if (!f.editId&&!f.recurring) h += '<div class="seg glass"><button type="button" class="' + (f.type === 'income' ? 'on' : '') + '" data-act="ftype" data-v="income">Приход</button><button type="button" class="' + (f.type === 'expense' ? 'on' : '') + '" data-act="ftype" data-v="expense">Расход</button><button type="button" class="' + (f.type === 'transfer' ? 'on' : '') + '" data-act="ftype" data-v="transfer">Перевод</button></div>';
    h += '<div class="glass" style="overflow:hidden">';
    if (ro) {
      var rec = byId(f.editId); h += '<div class="field"><label>Перевод</label><div class="bold">' + esc(transferText(rec)) + '</div></div><div class="field"><label>Сумма</label><div class="bold num">' + money(Math.abs(rec.amount)) + '</div></div><div class="field"><label>Дата</label><div>' + esc(KC.dayLabel(rec.date, KC.today())) + '</div></div>';
    } else if (isTr) {
      h += '<div class="field"><label for="f-amount">Сумма</label><input id="f-amount" class="input big" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="0" value="' + esc(f.amount) + '"></div>' +
        '<div class="field"><label>Откуда</label>' + walletBtns(f.from, 'from') + '</div><div class="field"><label>Куда</label>' + walletBtns(f.to, 'to') + '</div>' +
        '<div class="field"><label for="f-desc">Описание</label><input id="f-desc" class="input" type="text" enterkeyhint="next" autocomplete="off" value="' + esc(f.description) + '"></div>' +
        '<div class="field"><label for="f-date">Когда</label><input id="f-date" class="input" type="date" value="' + esc(f.date) + '"></div>';
    } else {
      h += '<div class="field"><label for="f-amount">Сумма</label><input id="f-amount" class="input big ' + (f.type === 'expense' ? 'neg' : 'pos') + '" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="0" value="' + esc(f.amount) + '"' + lock + '></div>' +
        (f.recurring?'':'<div class="field"><label>Со счёта</label>' + walletBtns(f.wallet, 'wallet') + '</div>') +
        '<div class="field"><label for="f-cp">Контрагент</label><input id="f-cp" class="input" type="text" enterkeyhint="next" autocomplete="off" value="' + esc(f.counterparty) + '"><div class="sug" id="sug-f-cp"></div>' + contactPickButton('operation',null,f.contactId || operationContact(f.counterparty)?.id) + '</div>' +
        '<div class="field"><label for="f-art">Статья</label><input id="f-art" class="input ' + (f.artSuggested ? 'suggested' : '') + '" type="text" enterkeyhint="next" autocomplete="off" placeholder="Выберите из списка" value="' + esc(f.article) + '"><div class="sug" id="sug-f-art"></div><div class="tiny" id="arthint" style="color:var(--warntx)">' + (!S.meta.articles.filter(function (x) { return !x.system && !x.archived; }).length ? 'Справочник статей пуст: добавьте статьи в Настройках. ' : '') + (f.artSuggested ? 'Предложена по контрагенту. Нажмите на поле, чтобы изменить, или <a href="#" data-act="confirmart" style="color:inherit;font-weight:600">подтвердить</a>' : '') + '</div></div>' +
        (f.type==='expense'&&!f.recurring?'<div id="material-field" class="field"><label for="f-material">Категория материала</label><div class="row gap8">'+
          '<select class="input" style="min-width:0" id="f-material">'+reportOptions(Object.entries(KC.materialCategories),'otherMaterials')+'</select>'+
          '<button type="button" class="btn" id="material-lock" data-act="material-lock"></button></div><div class="tiny mu" id="material-hint"></div></div>':'')+
        '<div id="advance-field" hidden><label class="row gap8"><input type="checkbox" id="f-advance"'+(f.salesAdvance?' checked':'')+'>Авансовый платёж</label>'+
        '<div class="tiny mu">Уменьшает остаток к оплате. Срок и продажа начнутся с первого поступления без этой отметки.</div></div>'+
        (f.recurring?'<div class="field"><label for="f-every">Повторять</label><select class="input" id="f-every">'+reportOptions([['1','Каждый месяц'],['3','Каждый квартал'],['6','Раз в полгода'],['12','Ежегодно']],f.every||'1')+'</select></div>':
        '<div class="field"><label for="f-proj">Проект</label><input id="f-proj" class="input" type="text" enterkeyhint="next" autocomplete="off" placeholder="Поиск по буквам" value="' + esc(f.project) + '"><div class="sug" id="sug-f-proj"></div></div>' +
        '<div class="field"><label for="f-desc">Описание</label><input id="f-desc" class="input" type="text" enterkeyhint="done" autocomplete="off" placeholder="Что оплатили" value="' + esc(f.description) + '"></div>') +
        '<div class="field"><label for="f-date">'+(f.recurring?'Первый платёж':'Когда')+'</label><input id="f-date" class="input" type="date" value="' + esc(f.date) + '"' + lock + '></div>';
    }
    if(f.recurring)h+='<div class="field"><label for="f-until">Последний день · необязательно</label><input class="input" type="date" id="f-until" value="'+esc(f.until||'')+'"></div>';
    if (!ro) h += '<div class="field" style="flex-direction:row;align-items:center;justify-content:space-between"><label>Плановая</label><button type="button" class="switch ' + (f.planned ? 'on' : '') + '" data-act="planned" '+(f.recurring?'disabled':'')+' aria-label="Плановая"  aria-pressed="' + (f.planned ? 'true' : 'false') + '"></button></div>';
    h += '</div>';
    if (f.locked) h += '<div class="tiny mu">Запись из выписки: сумму, счёт и дату менять нельзя.</div>';
    h += '<div class="errs" id="errs">' + esc(f.errors.join('. ')) + '</div>';
    if (!ro) h += '<button type="button" class="btn main wide" data-act="saveform">Сохранить</button>';
    if (!f.editId&&!f.calendar) h += '<div class="tiny mu">Кнопка «Далее» в поле «Описание» сохраняет запись и закрывает окно: дата по умолчанию сегодня, план выключен. Сохранить можно и с одной суммой и кошельком, незаполненное попадёт в счётчик «не заполнено».</div>';
    h += '</div></div>';
    host.innerHTML = h;
    refreshAdvance();
    if (!f.editId&&!f.calendar) { var a = $('#f-amount', host); if (a) a.focus(); }
  }
  function formKind() { return S.form.type === 'expense' ? -1 : 1; }
  function suggestionsFor(id, text) {
    if (id === 'f-cp') {
      var names=contactPage.mode===S.mode?KCContacts.nearby(contactPage.rows,contactPage.aliases||{},text).map(c=>c.name):[];
      return Array.from(new Set(names.concat(KC.suggestCounterparties(S.records,text,6)))).slice(0,8);
    }
    if (id === 'f-art') return KC.suggestCatalog(S.meta.articles, S.records, text, formKind(), 8);
    if (id === 'f-proj') return KC.suggestProjectNames(S.records, S.meta.projects, text, 8);
    return [];
  }
  function showSug(id) {
    var inp = $('#' + id), box = $('#sug-' + id); if (!inp || !box) return;
    var list = suggestionsFor(id, inp.value).filter(function (s) { return s.toLowerCase() !== inp.value.trim().toLowerCase(); });
    box.innerHTML = list.map(function (s, i) { return '<button type="button" class="' + (i === 0 && inp.value ? 'first' : '') + '" data-act="pick" data-f="' + id + '" data-v="' + esc(s) + '">' + esc(s) + '</button>'; }).join('');
    box.classList.toggle('open', list.length > 0);
  }
  function hideSug(id) { var box = $('#sug-' + id); if (box) box.classList.remove('open'); }
  function setField(id, val) {
    var f = S.form, inp = $('#' + id); if (inp) inp.value = val;
    if (id === 'f-cp') { setOperationCounterparty(val); autoArticle(); }
    if (id === 'f-art') { f.article = val; f.artSuggested = false; refreshArt(); }
    if (id === 'f-proj') f.project = val;
    if (id === 'f-desc') f.description = val;
  }
  function autoArticle() {
    var f = S.form; if (f.type === 'transfer') return;
    if (!KCReports.unclassified(f.article) && !f.artSuggested) return;
    var locked=KCReports.articleFor({counterparty:f.counterparty,amount:formKind()},reportSettings,S.meta.articles);
    var a = locked?.name || KC.suggestArticleFor(S.records,f.counterparty,formKind()), ca = a ? KC.findArticle(S.meta.articles,a) : null;
    a = ca && !ca.archived && !ca.system && (ca.kind === 'expense') === (formKind() < 0) ? ca.name : null;
    if (a) { f.article = a; f.artSuggested = true; var inp = $('#f-art'); if (inp) inp.value = a; refreshArt(); }
    else if (f.artSuggested) { f.article = ''; f.artSuggested = false; var i2 = $('#f-art'); if (i2) i2.value = ''; refreshArt(); }
  }
  function supplierName(value){
    return KCContacts.nameKey(KCReports.nameAfter(value||'',reportSettings.names));
  }
  function supplierRule(r){
    const name=supplierName(r.counterparty);
    if(!name)return '';
    const id=r.contactId||operationContact(name)?.id;
    let found;
    for(const entry of Object.values(S.meta.materialLocks||{})){
      const matches=id&&entry.contactId?entry.contactId===id:supplierName(entry.name)===name;
      if(matches&&(!found||entry.updatedAt>found.updatedAt))found=entry;
    }
    return found?.category||'';
  }
  function materialValue(f){
    if(f.type!=='expense'||!KC.materialArticle(f.article))return '';
    if(f.materialCategory)return f.materialCategory;
    const original=f.editId&&byId(f.editId);
    if(original&&KC.materialArticle(original.article)&&supplierName(original.counterparty)===supplierName(f.counterparty))return '';
    return supplierRule(f);
  }
  function refreshMaterial(){
    const f=S.form,box=$('#material-field');
    if(!box||!f)return;
    const visible=f.type==='expense'&&KC.materialArticle(f.article);
    box.style.display=visible?'':'none';
    if(!visible)return;
    const select=$('#f-material'),button=$('#material-lock');
    const saved=supplierRule(f),pending=f.materialLock,rule=pending??saved;
    select.value=materialValue(f)||'otherMaterials';
    button.disabled=!supplierName(f.counterparty);
    button.setAttribute('aria-pressed',String(!!rule));
    button.textContent=rule?'🔒':'🔓';
    button.title=rule?'Снять закрепление':'Закрепить за поставщиком';
    button.setAttribute('aria-label',button.title);
    $('#material-hint').textContent=button.disabled?'Укажите поставщика для закрепления.':
      pending!=null?(rule?'После сохранения закрепится «'+KC.materialCategories[rule]+'».':'После сохранения закрепление снимется.'):
      rule?'У поставщика закреплено «'+KC.materialCategories[rule]+'». Изменить правило можно через замок.':
      'Замок закрепит категорию за поставщиком для новых покупок.';
  }
  function toggleMaterialLock(){
    const f=S.form;
    if(!f||!supplierName(f.counterparty)||!KC.materialArticle(f.article))return;
    const current=supplierRule(f);
    const next=(f.materialLock??current)?'':$('#f-material').value;
    f.materialLock=next===current?undefined:next;
    if(next)f.materialCategory=next;
    refreshMaterial();
  }
  function refreshAdvance() {
    refreshMaterial();
    var field = $('#advance-field'), f = S.form;
    if (!field || !f) return;
    field.hidden = f.type !== 'income' || !KC.furnitureSale(f.article);
    if (field.hidden) f.salesAdvance = false;
    $('#f-advance').checked = !!f.salesAdvance;
  }
  function refreshArt() {
    refreshAdvance();
    var f = S.form, inp = $('#f-art'), hint = $('#arthint'); if (!inp) return;
    inp.classList.toggle('suggested', f.artSuggested);
    if (hint) hint.innerHTML = f.artSuggested ? 'Предложена по контрагенту. Нажмите на поле, чтобы изменить, или <a href="#" data-act="confirmart" style="color:inherit;font-weight:600">подтвердить</a>' : '';
  }
  function nextFocus(id) {
    var f = S.form, order = f.type === 'transfer' ? ['f-amount', 'f-desc'] : ORDER, i = order.indexOf(id);
    if (i >= 0 && i < order.length - 1) { var n = $('#' + order[i + 1]); if (n) { n.focus(); if (n.select) try { n.select(); } catch (e) {} showSug(order[i + 1]); } }
    else saveForm();
  }
  function onFormKey(e) {
    if (e.key === 'Enter' && !e.isComposing && e.target.hasAttribute('data-estimate-supplier')) {
      var supplierInput = e.target;
      setTimeout(function () { if (document.activeElement === supplierInput) supplierInput.blur(); }, 0);
      return;
    }
    if (e.key !== 'Enter') return;
    var id = e.target.id; if (!id || id.indexOf('f-') !== 0) return;
    e.preventDefault();
    if (id === 'f-art') {
      var vv = e.target.value.trim(), ff = S.form;
      if (!vv) { ff.article = ''; ff.artSuggested = false; refreshArt(); }
      else {
        var ex = KC.findArticle(S.meta.articles, vv), sg = KC.suggestCatalog(S.meta.articles, S.records, vv, formKind(), 1);
        var pick = ex && !ex.archived && !ex.system && (ex.kind === 'expense') === (formKind() < 0) ? ex.name : (sg[0] || '');
        if (!pick) { toast('Такой статьи нет в списке. Добавьте её в Настройках.'); return; }
        if (!(ff.artSuggested && pick === ff.article)) setField('f-art', pick);
      }
      hideSug(id); return nextFocus(id);
    }
    if (id === 'f-cp' || id === 'f-proj') {
      var inp = e.target, v = inp.value.trim(), box = $('#sug-' + id), first = box && box.classList.contains('open') ? box.querySelector('button') : null;
      if (v.length >= 1 && first && (id!=='f-cp'||!operationContact(v)&&KC.suggestCounterparties(S.records,v,6).includes(first.dataset.v)) && first.getAttribute('data-v').toLowerCase().indexOf(v.toLowerCase()) === 0) setField(id, first.getAttribute('data-v'));
      else if (id === 'f-cp') { setOperationCounterparty(v); autoArticle(); }
      hideSug(id);
    }
    nextFocus(id);
  }
  function onFormInput(e) {
    var id = e.target.id, f = S.form; if (!f || !id) return;
    var v = e.target.value;
    if (id === 'f-amount') f.amount = v;
    else if (id === 'f-cp') { setOperationCounterparty(v); showSug(id); }
    else if (id === 'f-material') {f.materialCategory=v;if(f.materialLock)f.materialLock=v;refreshMaterial();}
    else if (id === 'f-advance') f.salesAdvance = e.target.checked;
    else if (id === 'f-art') {
      var match = (KC.furnitureSale(v)||KC.materialArticle(v)) && KC.findArticle(S.meta.articles,v.trim());
      if (match && !match.archived && !match.system && match.kind===f.type) setField(id,match.name);
      else if(f.type==='expense'&&$('#material-field'))$('#material-field').style.display='none';
      showSug(id);
    }
    else if (id === 'f-proj') { f.project = v; showSug(id); }
    else if (id === 'f-desc') f.description = v;
    else if (id === 'f-date') f.date = v;
    else if (id === 'f-every') f.every = v;
    else if (id === 'f-until') f.until = v;
  }
  async function saveForm() {
    var f = S.form; if (!f) return;
    var amt = KC.parseMoney(f.amount), errs, t = f.date;
    if (f.type === 'transfer') {
      errs = KC.validateTransfer({ from: f.from, to: f.to, amount: isNaN(amt) ? 0 : amt, date: f.date });
      if (errs.length) { f.errors = errs; return renderErrs(); }
      var pair = KC.makeTransfer({ from: f.from, to: f.to, amount: amt, date: f.date, description: f.description, planned: f.planned });
      commit({ newRecords: pair }, 'create', 'Перевод ' + money(amt) + ': ' + wname(f.from) + ' → ' + wname(f.to), pair[0].id);
      closeForm(); toast('Перевод сохранён: две парные записи'); return render();
    }
    var artInp = $('#f-art');
    if (artInp && artInp.value.trim() !== f.article) {
      var fa = KC.findArticle(S.meta.articles, artInp.value.trim());
      if (fa && !fa.archived && !fa.system && (fa.kind === 'expense') === (f.type === 'expense')) { f.article = fa.name; f.artSuggested = false; }
      else { f.errors = ['Выберите статью из списка: свободный ввод не допускается']; return renderErrs(); }
    }
    var signed = (isNaN(amt) ? 0 : Math.abs(amt)) * (f.type === 'expense' ? -1 : 1);
    errs = KC.validate({ wallet: f.wallet, amount: signed, date: f.date });
    if (errs.length) { f.errors = errs; return renderErrs(); }
    if (f.artSuggested && KCReports.articleFor({counterparty:f.counterparty,amount:signed},reportSettings,S.meta.articles)?.name===f.article) {
      if (!confirm('Применить закреплённую статью «'+f.article+'»?')) return;
      f.artSuggested=false;
    }
    if(f.calendar&&f.recurring){
      if(!cashArticles().includes(f.article)){f.errors=['Выберите расходную статью. Зарплата планируется в ведомости.'];return renderErrs();}
      return saveCashRule({article:f.article,amount:f.amount,date:f.date,every:f.every||'1',until:f.until,party:f.counterparty,contactId:f.contactId||operationContact(f.counterparty)?.id},f);
    }
    var pj = f.project.trim(), canon = pj ? KC.findProjectName(S.records, S.meta.projects, pj) : null, canonNote = canon && canon !== pj ? canon : '';
    if (canonNote) pj = canonNote;
    var contactId=f.contactId||'',raw=f.counterparty;
    if (!contactId && raw.trim()) {
      if (f.linking) return;
      f.linking=true;
      var snapshot=JSON.stringify(f);
      try {
        var contact=await autoContact({name:KCReports.nameAfter(raw.trim(),reportSettings.names),type:signed>0?'client':'supplier'},
          ()=>S.form===f && JSON.stringify(f)===snapshot);
        contactId=contact?.id||'';
      } catch (error) {if (S.form===f) {f.errors=[error.message];renderErrs();}return;}
      finally {delete f.linking;}
    }
    if(f.type==='expense'&&KC.materialArticle(f.article)&&supplierName(raw)&&f.materialLock!=null){
      const name=supplierName(raw);
      S.meta.materialLocks['supplier:'+name]={name,contactId,category:f.materialLock,updatedAt:KC.nowISO()};
    }
    var fields = { materialCategory:materialValue(f), salesAdvance:!!f.salesAdvance && KC.furnitureSale(f.article) && signed>0, contactId:contactId, wallet: f.wallet, amount: signed, date: f.date, planned: f.planned, counterparty: KCReports.nameAfter(f.counterparty.trim(),reportSettings.names), article: f.article.trim(), project: pj, description: f.description.trim(), autofill: f.artSuggested && f.article ? 'suggested' : '' };
    if (f.editId) {
      var rec = byId(f.editId), patch = { contactId:contactId, counterparty: fields.counterparty, article: fields.article, project: fields.project, description: fields.description, planned: fields.planned, autofill: fields.autofill };
      if(fields.materialCategory||rec.materialCategory)patch.materialCategory=fields.materialCategory;
      if (fields.salesAdvance || rec.salesAdvance) patch.salesAdvance = fields.salesAdvance;
      if (!f.locked) { patch.amount = signed; patch.wallet = f.wallet; patch.date = f.date; if (rec.wallet !== f.wallet) patch.bankState = KC.defaultBankState(f.wallet, rec.source); }
      commit({ patches: [{ id: rec.id, patch: patch }] }, 'update', 'Изменена операция ' + money(signed) + (fields.article ? ' (' + fields.article + ')' : ''), rec.id);
      closeForm(); toast(saveNote('Изменения сохранены', canonNote)); return render();
    }
    var r = KC.newRecord(fields);
    commit({ newRecords: [r] }, 'create', 'Новая операция ' + money(signed) + (fields.article ? ' (' + fields.article + ')' : ''), r.id);
    if (!S.project && KC.monthKey(r.date) !== S.month) S.month = KC.monthKey(r.date);
    closeForm(); toast(saveNote('Сохранено', canonNote)); render();
  }
  function saveNote(base, canonNote) { var t = base; if (canonNote) t += '. Проект записан как в карточке: «' + canonNote + '»'; if (madeCards.length) t += '. Создана карточка проекта «' + madeCards[0] + '» (стадия «' + KC.CRM.STAGES[0].name + '»)'; return t; }
  function renderErrs() { var el = $('#errs'); if (el) el.textContent = S.form.errors.join('. '); }
  function closeForm() { S.form = null; var h = $('#sheet'); if (h) h.remove(); }
  function deleteRec(id) {
    var rec = byId(id); if (!rec) return;
    var ids = [id];
    if (KC.hasPair(rec)) S.records.forEach(function (x) { if (x.pairId === rec.pairId && x.id !== id && !x.deleted) ids.push(x.id); });
    commit({ patches: ids.map(function (i) { return { id: i, patch: { deleted: true } }; }) }, 'delete', 'Удалена операция ' + money(rec.amount) + (ids.length > 1 ? ' (перевод, обе записи)' : ''), id);
    closeForm(); render();
    toast('Удалено', 'Отменить', function () { commit({ patches: ids.map(function (i) { return { id: i, patch: { deleted: false } }; }) }, 'restore', 'Восстановлена операция', id); render(); });
  }


  /* ---------- карточка проекта и завершение проекта ---------- */
  function pct(x) { return x == null ? '—' : (x * 100).toFixed(1).replace('.', ',') + '%'; }
  function pkey() { return S.pcard.project === '__none__' ? '' : S.pcard.project; }

  /* ---------- CRM: канбан проектов ---------- */
  var DESK = !!(window.matchMedia && matchMedia('(hover:hover) and (pointer:fine)').matches); // перетаскивание только мышью; на телефоне стадии меняются кнопками в карточке
  var cfTimer = null, dragKey = null, dragLead = null, dragTask = null;
  function cfFlush() { if (cfTimer) { clearTimeout(cfTimer); cfTimer = null; persist(); } }
  function scheduleProjectSave() {
    if (cfTimer) clearTimeout(cfTimer);
    cfTimer = setTimeout(function () { cfTimer = null; persist(); }, 500);
  }
  function workDaysHint(pm) {
    return String(pm?.f?.workDays ?? '').trim() ? 'Указано вручную' : 'Стандартный срок · можно изменить';
  }
  function cfInput(k, el) {
    var key = pkey(); if (!key || KC.projectInTrash(S.meta.projects[key])) return;
    var before=S.meta.projects[key];
    var affectsDue=['prepay','start','workDays','due'].includes(k);
    var first=affectsDue ? projectPaymentData(key).start : '';
    var next=KC.crmSetField(before,k,el.value,KC.nowISO(),first);
    if (['client','phone'].includes(k) && el.value!==KC.crmField(before,k)) {next.f.contactId=''; S.pcard.contactDirty=true;}
    S.meta.projects[key]=next;
    var ms = S.pcard.missing || [], i = ms.indexOf(k);
    if (i >= 0 && el.value.trim()) { ms.splice(i, 1); el.classList.remove('bad'); }
    if (affectsDue) {
      var dd=$('#cf-due');
      if (dd && k!=='due') {
        dd.value=KC.crmScheduledDue(next,first);
        dd.disabled=KC.crmDueAuto(next,first);
      }
      if ($('#due-source')) $('#due-source').textContent=dueSource(next,first);
      if ($('#crm-time')) $('#crm-time').innerHTML=crmTimeNote(next,first);
    }
    if (k==='workDays' && $('#work-days-source')) $('#work-days-source').textContent=workDaysHint(next);
    if (k==='prepay') {
      var hint=$('#prepay-source');
      if (hint) hint.textContent=prepayHint(el.value,first);
    }
    if (k==='sum') {
      var payments = $('#project-payments');
      var payment=projectPaymentData(key);
      if (payments) payments.innerHTML = paymentHtml(payment);
      if ($('#contract-source')) $('#contract-source').textContent=contractHint(payment);
    }
    if (['start','due','workDays'].includes(k)) {
      var period = $('#project-operation-period');
      if (period) period.innerHTML = projectPeriodHtml(key);
    }
    scheduleProjectSave();
  }

  // итог проекта и закрытие (вручную из карточки или автоматически при переходе в «Сдано»)
  function saveProjectResult(key, res, customPeriod) {
    var old = S.meta.projects[key] || { status: 'work' }, now = KC.nowISO();
    var n = Object.assign({}, old, { status: 'done', stage: KC.CRM.DONE, doneAt: now, updatedAt: now, result: { from: res.alloc.from, to: res.alloc.to, customPeriod: !!customPeriod, allocationRule: "monthly-v1", incomeCount: res.alloc.incomeCount, income: res.income, variable: res.variable, ownIncome: res.alloc.ownIncome, allIncome: res.alloc.allIncome, share: res.alloc.share, fixedTotal: res.alloc.fixedTotal, fixedAllocated: res.alloc.fixedAllocated, net: res.net, netMargin: res.netMargin } });
    n.hist = [{ at: now, t: 'Проект закрыт: чистая прибыль ' + money(res.net) }].concat(old.hist || []).slice(0, 60);
    S.meta.projects[key] = n;
    addLog('project', 'Проект «' + key + '» завершён: чистая прибыль ' + money(res.net) + ', постоянные расходы на заказ ' + money(res.alloc.fixedAllocated), '');
  }
  // автоматический расчёт, как при ручном закрытии с «Использовать эти сроки»: учитываем календарные месяцы по сроку проекта
  function autoCloseProject(key) {
    var dates=projectCostPeriod(key), from=dates.from, to=dates.to;
    if (!dates.valid) return {error:'не указан корректный период расчёта'};
    var opts = { from: from, to: to, cards:S.meta.projects }, res = KC.projectResult(managedOps(), key, opts);
    if (!res.alloc.allIncome) return { error: 'не удалось рассчитать долю постоянных расходов' };
    return { res: res };
  }
  // перенос проекта на стадию; вперёд только если заполнены обязательные поля всех пройденных стадий (force: без проверки, для прежних проектов).
  // Переход в «Сдано» закрывает проект в «Деньгах» (итог считается автоматически); выход из «Сдано» возвращает проект в работу.
  function crmMoveTo(key, to, force, deferSave) {
    var C = KC.CRM, pm = S.meta.projects[key], from = KC.crmStage(pm), wasDone = !!(pm && pm.status === 'done');
    if (!key || KC.projectInTrash(pm) || to === from || to < C.FIRST || to > C.LAST) return { ok: false };
    var miss = to > from ? KC.crmMissing(pm, from, to) : [];
    if (miss.includes('sum') || miss.includes('prepay')) {
      var payment=projectPaymentData(key);
      miss=miss.filter(k=>!(k==='sum' && payment.total) && !(k==='prepay' && payment.start));
    }
    if (miss.length && !force) return { ok: false, missing: miss };
    var prev = pm ? JSON.parse(JSON.stringify(pm)) : KC.crmNewCard(KC.nowISO()), now = KC.nowISO(), out = { ok: true, reopened: wasDone };
    var base = pm ? Object.assign({}, pm) : null;
    if (wasDone) { delete base.doneAt; delete base.result; base.status = 'work'; }
    S.meta.projects[key] = KC.crmMove(base, to, now, miss.length ? 'без проверки полей' : wasDone ? 'проект возвращён в работу' : '');
    addLog('project', 'Проект «' + key + '»: стадия «' + KC.crmStageInfo(from).name + '» → «' + KC.crmStageInfo(to).name + '»' + (miss.length ? ' (без проверки полей)' : '') + (wasDone ? ', возвращён в работу' : ''), '');
    if (to === C.DONE) {
      var ac = autoCloseProject(key);
      if (ac.res) { saveProjectResult(key, ac.res); out.closed = { net: ac.res.net }; } else out.closeError = ac.error;
    }
    if (deferSave) return out;
    persist();
    out.undo = function () {
      var current = S.meta.projects[key];
      if (!current || KC.projectInTrash(current)) return;
      var restored = Object.assign({}, prev, { updatedAt: KC.nowISO() });
      if (current.trash) restored.trash = current.trash;
      S.meta.projects[key] = restored;
      addLog('project', 'Проект «' + key + '»: перенос отменён', '');
      persist(); render();
    };
    return out;
  }
  function crmMoveToast(key, to, r) {
    var nm = KC.crmStageInfo(to).name;
    if (r.closed) return toast('«' + key + '» в «Сдано»: проект закрыт, чистая прибыль ' + money(r.closed.net), 'Отменить', r.undo);
    if (r.closeError) return toast('«' + key + '» в «Сдано», но итог не посчитан: ' + r.closeError + '. Закройте проект вручную в карточке.', 'Отменить', r.undo);
    if (r.reopened) return toast('«' + key + '» возвращён в работу: ' + nm + '. Итог пересчитается при следующем закрытии.', 'Отменить', r.undo);
    return toast('Стадия: ' + nm);
  }
  function crmDrop(key, to) {
    var r = crmMoveTo(key, to, false);
    if (r.missing) {
      openProjectCard(key); S.pcard.missing = r.missing; renderPCard();
      return toast('Чтобы перенести в «' + KC.crmStageInfo(to).name + '», заполните: ' + r.missing.map(KC.crmFieldLabel).join(', '));
    }
    if (r.ok) { render(); crmMoveToast(key, to, r); }
  }
  function onDragStart(e) {
    var tk = e.target.closest ? e.target.closest('.kcard[data-task]') : null, tl = e.target.closest ? e.target.closest('.kcard[data-lead]') : null, t = tk || tl || (e.target.closest ? e.target.closest('.kcard[data-key]') : null); if (!t) return;
    dragTask = null; dragLead = null; dragKey = null;
    if (tk) dragTask = tk.getAttribute('data-task'); else if (tl) dragLead = tl.getAttribute('data-lead'); else dragKey = t.getAttribute('data-key');
    try { e.dataTransfer.setData('text/plain', dragTask || dragLead || dragKey); e.dataTransfer.effectAllowed = 'move'; } catch (x) {}
    t.classList.add('drag');
  }
  function onDragEnd() { dragKey = null; dragLead = null; dragTask = null; document.querySelectorAll('.kcard.drag,.kst.over').forEach(function (n) { n.classList.remove('drag'); n.classList.remove('over'); }); }
  function dropZone(e) { var z = e.target.closest ? e.target.closest('.kst') : null; if (!z) return null; if (dragTask ? !z.hasAttribute('data-tzone') : dragLead ? !z.hasAttribute('data-lstage') : !z.hasAttribute('data-stage')) return null; return z; }
  function onDragOver(e) { if (!dragKey && !dragLead && !dragTask) return; var z = dropZone(e); if (!z) return; e.preventDefault(); z.classList.add('over'); }
  function onDragLeave(e) { var z = e.target.closest ? e.target.closest('.kst') : null; if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); }
  function onDrop(e) {
    if (!dragKey && !dragLead && !dragTask) return; var z = dropZone(e); if (!z) return;
    e.preventDefault(); var key = dragKey, lead = dragLead, task = dragTask;
    var target = task && e.target.closest('[data-task]');
    var rectangle = target && target.getBoundingClientRect();
    onDragEnd();
    if (target && z.getAttribute('data-tzone') === KC.taskZone(S.meta.tasks[task]?.zone).id) {
      return tkReorder(task, target.getAttribute('data-task'), e.clientY >= rectangle.top + rectangle.height / 2);
    }
    if (task) tkDrop(task, z.getAttribute('data-tzone')); else if (lead) ldDrop(lead, +z.getAttribute('data-lstage')); else crmDrop(key, +z.getAttribute('data-stage'));
  }
  function crmTile(c) {
    return projectCardWithTask(c.key, crmTileButton(c));
  }
  function projectCardWithTask(key, card) {
    if (!key) return card;
    if (projectSelecting && S.projMode !== 'focus') {
      var select = '<label class="project-bulk-check glass"><input type="checkbox" data-project-select="' + esc(key) +
        '" aria-label="Выбрать проект «' + esc(key) + '»"' + (projectSelection.has(key) ? ' checked' : '') + '></label>';
      return '<div class="project-bulk-card">' + select + card + '</div>';
    }
    var label = 'Добавить задачу в проект «' + key + '»';
    var add = '<button type="button" class="iconbtn task-add task-add-compact" data-act="tk-new" data-ot="project" data-ok="' + esc(key) + '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' + svg('plus', 18) + '</button>';
    return '<div class="project-card-actions">' + card + projectFocusButton(key) + add + '</div>';
  }
  function crmTileButton(c, details, reason) {
    if (c.closed) {
      return '<button type="button" class="kcard glass" data-act="openproject" data-p="' + esc(c.key) + '" data-key="' + esc(c.key) + '"' + (DESK ? ' draggable="true"' : '') + '><span class="kt">' + esc(c.key) + '</span>' + (reason || '') + (c.mode === 'shipped' && !details ? '<span class="pill">Отгружено</span>' : '') + '<span class="tiny mu num">закрыт ' + esc(ruDate(c.doneAt)) + '</span>' +
        (c.net == null ? '<span class="tiny mu">итог не сохранён</span>' : '<span class="tiny num bold ' + (c.net < 0 ? 'neg' : 'pos') + '">чистая прибыль ' + money(c.net) + '</span>') + (details || '') + '</button>';
    }
    var late = c.next && c.next < KC.today();
    var note = c.mode === 'shipped' ? '<span class="pill">Отгружено</span>' : c.mode === 'none' ? 'Сроки не указаны' : c.mode === 'overdue' ? '<span class="neg bold">Просрочен на ' + c.days + ' раб. дн.</span>' : 'Осталось ' + c.days + ' раб. дн.' + (c.pct == null ? '' : ' · ' + c.pct + '%');
    var bar = c.mode === 'none' || c.pct == null ? '' : '<span class="track" role="progressbar" aria-label="Доля прошедшего срока" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + c.pct + '"><span class="fill" style="width:' + c.pct + '%' + (c.mode === 'overdue' ? ';background:var(--neg)' : '') + '"></span></span>';
    return '<button type="button" class="kcard glass" data-act="openproject" data-p="' + esc(c.key) + '" data-key="' + esc(c.key) + '"' + (DESK ? ' draggable="true"' : '') + '>' +
      '<span class="kt">' + esc(c.key) + '</span>' + (reason || '') + bar + (details || '<span class="tiny mu">' + note + '</span>') +
      '<span class="tiny num">приход ' + money(c.income) + ' · расход ' + money(c.expense) + '</span>' +
      (c.sum ? '<span class="tiny mu num">договор ' + money(KC.parseMoney(c.sum)) + '</span>' : '') +
      (c.next ? '<span class="tiny ' + (late ? 'neg bold' : 'mu') + '">Контакт ' + esc(ruDate(c.next)) + (late ? ' (просрочен)' : '') + '</span>' : '') + '</button>';
  }
  function crmBoardHtml() {
    var b = KC.crmBoard(managedOps(), KC.liveProjects(managedOps(),S.meta.projects), { query: S.projQuery, today: KC.today(), receipts:S.records, leads:S.meta.leads });
    var cols = b.groups.map(function (g) {
      return '<section class="kcol" aria-label="' + esc(g.name) + '"><div class="kch"><b>' + esc(g.name) + '</b><span class="pill">' + g.count + '</span></div>' + g.stages.map(function (s) {
        var closedAll = s.cards.filter(function (c) { return c.closed; }), hide = !S.doneAll && closedAll.length > 8, shown = hide ? s.cards.filter(function (c) { return !c.closed; }).concat(closedAll.slice(0, 8)) : s.cards;
        var more = closedAll.length > 8 ? '<button type="button" class="btn" data-act="doneall">' + (S.doneAll ? 'Свернуть закрытые' : 'Показать все закрытые (' + closedAll.length + ')') + '</button>' : '';
        return '<div class="kst" data-stage="' + s.n + '"><div class="ksh"><span>' + esc(s.name) + '</span><span>' + s.cards.length + '</span></div>' + (shown.length ? shown.map(crmTile).join('') : '<div class="kempty">пусто' + (DESK ? ', перетащите сюда' : '') + '</div>') + more + '</div>';
      }).join('') + '</section>';
    }).join('');
    return '<div class="kb" id="kb">' + cols + '</div><div class="tiny mu">' + (b.total ? 'В работе: ' + b.total + '. ' : 'Проектов в работе нет. ') + 'Закрытые проекты (' + b.done + ') лежат в колонке «Сдано»; перенос закрытого проекта на другую стадию возвращает его в работу. ' + (DESK ? 'Карточку можно перетащить на другую стадию. ' : 'Стадия меняется кнопками в карточке. ') + 'Проекты без стадии стоят на первой.</div>';
  }
  function dueSource(pm,first) {
    if (KC.crmManualDue(pm)) return 'Дата из карточки';
    if (!KC.crmScheduledDue(pm,first)) return 'Для расчёта нужны дата начала и срок';
    return KC.crmField(pm,'start').trim() ? 'От начала изготовления' : 'Окончание договора · от даты предоплаты';
  }
  function crmTimeNote(pm,first) {
    var tm = KC.crmTiming(pm, KC.today(),first);
    return tm.mode === 'shipped' ? 'Отгружено' : pm.status==='done' ? 'Завершён' : tm.mode === 'none' ? 'Дата сдачи не указана' : tm.mode === 'overdue' ? '<span class="neg bold">Просрочен на ' + tm.days + ' раб. дн.</span>' : 'До сдачи ' + tm.days + ' раб. дн.' + (tm.pct == null ? '' : ' · ' + tm.pct + '%');
  }
  function crmCardHtml(key, pm, readOnly) {
    if (!key) return '';
    pm = pm || { status: 'work' };
    var C = KC.CRM, st = KC.crmStage(pm), info = KC.crmStageInfo(st), done = pm.status === 'done', miss = (S.pcard && S.pcard.missing) || [], req = C.REQUIRED[st] || [];
    var seg = '<div class="seg" aria-hidden="true">' + C.STAGES.map(function (s) { return '<i class="' + (s.n < st ? 'on' : s.n === st ? 'cur' : '') + '"></i>'; }).join('') + '</div>';
    var payment=projectPaymentData(key), tm=KC.crmTiming(pm,KC.today(),payment.start);
    var tnote=crmTimeNote(pm,payment.start);
    var prev = st > C.FIRST ? '<button type="button" class="btn" data-act="pc-crm-prev">← ' + esc(KC.crmStageInfo(st - 1).name) + '</button>' : '';
    var next = st < C.LAST ? '<button type="button" class="btn main" data-act="pc-crm-next">' + esc(KC.crmStageInfo(st + 1).name) + ' →</button>' : '';
    var warn = miss.length ? '<div class="banner warn" role="alert">Чтобы перейти дальше, заполните: <b>' + miss.map(function (k) { return esc(KC.crmFieldLabel(k)); }).join(', ') + '</b>.<br><button type="button" class="linkbtn" data-act="pc-crm-force">Перенести без проверки полей (для старых проектов)</button></div>' : '';
    var shipping = '<button type="button" class="btn" data-act="pc-shipping-toggle">' +
      (tm.mode === 'shipped' ? 'Снять отметку «Отгружено»' : 'Отгружено') + '</button>';
    var head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:10px"><div class="row between wrap gap8"><div class="bold" style="font-size:16px">Стадия: ' + esc(info.name) + '</div><span class="tiny mu" id="crm-time">' + tnote + '</span></div>' + seg + (done ? '<div class="small mu">Проект завершён. Итог обновляется при изменении операций.</div>' : '') + (readOnly ? '' : '<div class="row gap8 wrap">' + prev + next + shipping + '</div>' + warn) + '</div>';
    var confirmedYears=Object.keys(reportSettings.years).filter(function (year) {
      return /^(19|20)\d{2}$/.test(year) && Array.isArray(reportSettings.years[year]) && reportSettings.years[year].includes(key);
    });
    ['start','due'].forEach(function (field) {
      var date=KC.crmField(pm,field);
      if (KC.validDate(date) && !confirmedYears.includes(date.slice(0,4))) confirmedYears.push(date.slice(0,4));
    });
    confirmedYears.sort();
    var secs = C.FIELDS.map(function (sec) {
      return '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:8px">' + esc(sec.title) + '</div><div class="cfgrid">' + sec.fields.map(function (fd) {
        var k = fd[0], bad = miss.indexOf(k) >= 0, need = req.indexOf(k) >= 0;
        var picker=k==='phone' && !readOnly, value=k==='source'?Channels.source(pm):KC.crmField(pm,k);
        if (k==='due') value=KC.crmScheduledDue(pm,payment.start);
        if (k==='sum') value=contractText(payment,value);
        if (k==='prepay' && !value.trim()) value=payment.start;
        var yearHint=(k==='start'||k==='due') && !value && confirmedYears.length;
        var hint=yearHint ? '<small class="project-year" id="cf-'+k+'-year">'+
          esc(confirmedYears.join(', '))+' · год проекта</small>' : '';
        if (k==='workDays') hint='<small id="work-days-source" class="mu">'+workDaysHint(pm)+'</small>';
        if (k==='due' && !yearHint) hint='<small id="due-source" class="mu">'+dueSource(pm,payment.start)+'</small>';
        if (k==='prepay') hint='<small id="prepay-source" class="mu">'+prepayHint(KC.crmField(pm,k),payment.start)+'</small>';
        if (k==='sum') hint='<small id="contract-source" class="mu">'+esc(contractHint(payment))+'</small>';
        return (picker?'<div class="contact-field">':'')+'<label class="cflabel"><span>' + esc(k==='due'&&KC.crmField(pm,'dueFromOperations')==='yes'?'Дата сдачи':fd[1]) + (need ? ' <span class="' + (bad ? 'neg bold' : '') + '">· нужно для перехода</span>' : '') + '</span><input class="input' + (bad ? ' bad' : '') + '" id="cf-' + k + '"'+(k==='source'?' list="project-channels"':'')+' type="' + fd[2] + '" value="' + esc(value) + '"' + (k === 'due' && KC.crmDueAuto(pm,payment.start) ? ' disabled' : '') + (readOnly ? ' readonly' : '') + (yearHint?' aria-describedby="cf-'+k+'-year"':'') + ' autocomplete="off">'+hint+'</label>' + (picker?contactPickButton('project',null,pm.f?.contactId)+'</div>':'');
      }).join('') + '</div></div>';
    }).join('');
    var hist = (pm.hist || []).slice(0, 8).map(function (x) { return '<div class="small"><span class="mu">' + esc(ruDate(x.at)) + '</span> ' + esc(x.t) + '</div>'; }).join('');
    var focusNote = pm.focus && pm.focus.note || '';
    var focusEditor = readOnly ? '' : '<div class="glass project-focus-editor">' +
      '<label class="cflabel"><span>Причина особого внимания</span><input class="input" type="text" id="project-focus-note" maxlength="240" value="' +
      esc(focusNote) + '"></label></div>';
    head += '<section id="project-payments" class="glass report-panel">'+paymentHtml(payment)+'</section>';
    head += '<section id="project-operation-period" class="glass report-panel">'+projectPeriodHtml(key)+'</section>';
    return head + channelList('project-channels') + '<div class="project-field-groups">' + focusEditor + tasksBlock('project', key, readOnly) + secs + (hist ? '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:4px"><div class="bold">История стадий</div>' + hist + '</div>' : '') + '</div>';
  }

  /* ---------- CRM: лиды ---------- */
  var ldTimer = null;
  function ldFlush() { if (ldTimer) { clearTimeout(ldTimer); ldTimer = null; persist(); } }
  function ldCur() { return S.lcard && S.lcard.id ? S.meta.leads[S.lcard.id] || null : null; }
  function ldInput(k, el) {
    var l = ldCur(); if (!l) return;
    var now = KC.nowISO(), updated = KC.leadSetField(l,k,el.value,now);
    if (['client','phone'].includes(k) && el.value!==KC.leadField(l,k)) {updated.f.contactId=''; S.lcard.contactDirty=true;}
    S.meta.leads[l.id] = updated;
    if ((k === 'next' || (k === 'name' && S.meta.tasks['lead-contact:' + l.id])) &&
        KC.scheduleLeadContact(S.meta.tasks,updated,now)) {
      var block = $('#lcard #tkblock');
      if (block) block.outerHTML = tasksBlock('lead',l.id);
    }
    var ms = S.lcard.missing || [], i = ms.indexOf(k); if (i >= 0 && el.value.trim()) { ms.splice(i, 1); el.classList.remove('bad'); }
    if (ldTimer) clearTimeout(ldTimer);
    ldTimer = setTimeout(function () { ldTimer = null; persist(); }, 500);
  }
  function ldMoveTo(id, to) {
    var l = S.meta.leads[id]; if (!l || l.status !== 'lead') return { ok: false };
    var from = KC.leadStage(l); if (to === from || to < 1 || to > 4) return { ok: false };
    var miss = to > from ? KC.leadMissing(l, from, to) : [];
    if (miss.length) return { ok: false, missing: miss };
    S.meta.leads[id] = KC.leadMove(l, to, KC.nowISO());
    addLog('lead', 'Лид «' + l.name + '»: стадия «' + KC.LEADS.STAGES[from - 1].name + '» → «' + KC.LEADS.STAGES[to - 1].name + '»', '');
    persist(); return { ok: true };
  }
  function ldDrop(id, to) {
    var r = ldMoveTo(id, to);
    if (r.missing) { S.lcard = { id: id, missing: r.missing, panel: '' }; renderLCard(); return toast('Чтобы перенести в «' + KC.LEADS.STAGES[to - 1].name + '», заполните: ' + r.missing.map(KC.leadFieldLabel).join(', ')); }
    if (r.ok) { render(); toast('Стадия: ' + KC.LEADS.STAGES[to - 1].name); }
  }
  function ldTile(c) {
    var price = c.priceFrom || c.priceTo ? 'цена ' + (c.priceFrom ? 'от ' + money(KC.parseMoney(c.priceFrom)) : '') + (c.priceTo ? ' до ' + money(KC.parseMoney(c.priceTo)) : '') : '';
    var who = [c.client, c.phone].filter(Boolean).map(esc).join(' · ');
    return '<button type="button" class="kcard glass" data-act="ld-open" data-id="' + esc(c.id) + '" data-lead="' + esc(c.id) + '"' + (DESK ? ' draggable="true"' : '') + '>' +
      '<span class="kt">' + esc(c.name) + '</span>' + (who ? '<span class="tiny mu">' + who + '</span>' : '') + (c.source ? '<span class="tiny mu">Источник: ' + esc(c.source) + '</span>' : '') + (price ? '<span class="tiny num">' + price + '</span>' : '') +
      (c.next ? '<span class="tiny ' + (c.late ? 'neg bold' : 'mu') + '">Контакт ' + esc(ruDate(c.next)) + (c.late ? ' (просрочен)' : '') + '</span>' : '<span class="tiny" style="color:var(--warntx);font-weight:600">Нет даты контакта</span>') + '</button>';
  }
  function ldRow(c, extra) {
    return '<button type="button" class="op glass" data-act="ld-open" data-id="' + esc(c.id) + '"><div style="flex:1;min-width:0"><div class="t">' + esc(c.name) + '</div><div class="s">' + extra + '</div></div>' + (c.next ? '<div class="s num ' + (c.late ? 'neg bold' : '') + '">' + esc(ruDate(c.next)) + '</div>' : '') + '</button>';
  }
  function viewLeads() {
    var b = KC.leadsBoard(S.meta.leads, { query: S.leadQuery, today: KC.today() }), L = KC.LEADS;
    var out = '<div class="row between"><div class="h2" style="margin:0">Лиды</div><button type="button" class="iconbtn glass" data-act="theme" aria-label="Сменить тему">' + svg(S.theme === 'dark' ? 'sun' : 'moon') + '</button></div>';
    out += salesView();
    out += '<div class="searchbox">' + svg('search', 18) + '<input id="lq" class="input" type="search" enterkeyhint="search" placeholder="Поиск по названию, клиенту, телефону" value="' + esc(S.leadQuery) + '" autocomplete="off"></div>';
    out += '<div class="wsel" role="group" aria-label="Вид лидов">' + [['funnel', 'Воронка', b.total], ['later', 'Долгострой', b.later.length], ['lost', 'Не прошли', b.lost.length]].map(function (x) { return '<button type="button" class="chip ' + (S.leadMode === x[0] ? 'on' : '') + '" data-act="ld-mode" data-v="' + x[0] + '">' + x[1] + ' · ' + x[2] + '</button>'; }).join('') + '</div>';
    out += '<button type="button" class="btn main" data-act="ld-new">+ Новая заявка</button>';
    var body;
    if (S.leadMode === 'later') {
      body = b.later.length ? '<div class="list">' + b.later.map(function (c) { return ldRow(c, esc(L.LATER[c.later] || L.LATER[0]) + (c.client ? ' · ' + esc(c.client) : '')); }).join('') + '</div>' : '<div class="glass mu" style="padding:18px;text-align:center">В долгострое никого нет</div>';
      body += '<div class="tiny mu">Клиенты с отложенным решением. Сначала те, кому пора позвонить.</div>';
    } else if (S.leadMode === 'lost') {
      body = b.lost.length ? '<div class="list">' + b.lost.map(function (c) { return ldRow(c, '<span class="pill bad">' + esc(c.reason) + '</span>' + (c.client ? ' ' + esc(c.client) : '')); }).join('') + '</div>' : '<div class="glass mu" style="padding:18px;text-align:center">Нет заявок, не прошедших квалификацию</div>';
      body += '<div class="tiny mu">Причина обязательна: так накапливается справочник потерь.</div>';
    } else {
      body = '<div class="kb" id="kb">' + b.stages.map(function (s) {
        return '<section class="kcol" aria-label="' + esc(s.name) + '"><div class="kch"><b>' + esc(s.name) + '</b><span class="pill">' + s.cards.length + '</span></div><div class="kst" data-lstage="' + s.n + '">' + (s.cards.length ? s.cards.map(ldTile).join('') : '<div class="kempty">пусто' + (DESK ? ', перетащите сюда' : '') + '</div>') + '</div></section>';
      }).join('') + '</div><div class="tiny mu">' + (DESK ? 'Карточку можно перетащить на другую стадию. ' : 'Стадия меняется кнопками в карточке. ') + 'Заявок, ставших проектами: ' + b.won + '.</div>';
    }
    return out + '<div id="leadlist">' + body + '</div>';
  }
  function ldFieldHtml(l, miss, req) {
    return KC.LEADS.FIELDS.map(function (sec) {
      return '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:8px">' + esc(sec.title) + '</div><div class="cfgrid">' + sec.fields.map(function (fd) {
        var k = fd[0], bad = miss.indexOf(k) >= 0, need = req.indexOf(k) >= 0;
        var picker=k==='phone';
        return (picker?'<div class="contact-field">':'')+'<label class="cflabel"><span>' + esc(fd[1]) + (need ? ' <span class="' + (bad ? 'neg bold' : '') + '">· нужно для перехода</span>' : '') + '</span><input class="input' + (bad ? ' bad' : '') + '" id="lf-' + k + '"'+(k==='source'?' list="lead-channels"':'')+' type="' + fd[2] + '" value="' + esc(KC.leadField(l, k)) + '" autocomplete="off"></label>' + (picker?contactPickButton('lead',null,l.f?.contactId)+'</div>':'');
      }).join('') + '</div></div>';
    }).join('');
  }
  function ldPanel(l, c) {
    var L = KC.LEADS, err = c.err ? '<div class="banner warn" role="alert">' + esc(c.err) + '</div>' : '', cancel = '<button type="button" class="btn" data-act="ld-panel-cancel">Отмена</button>';
    if (c.panel === 'win') return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Создать проект из этой заявки</div><div class="small mu">Проект появится на стадии «' + esc(KC.CRM.STAGES[0].name) + '», клиент, телефон, адрес и история перейдут в его карточку.</div><label class="cflabel"><span>Название проекта</span><input class="input" id="lp-pname" value="' + esc(l.name || '') + '" autocomplete="off"></label>' + err + '<div class="row gap8 wrap"><button type="button" class="btn main" data-act="ld-win-do">Создать проект</button>' + cancel + '</div></div>';
    if (c.panel === 'later') return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold">В долгострой</div><label class="cflabel"><span>Этап</span><select class="input" id="lp-later">' + L.LATER.map(function (n, i) { return '<option value="' + i + '">' + esc(n) + '</option>'; }).join('') + '</select></label><label class="cflabel"><span>Когда связаться</span><input class="input" type="date" id="lp-ndate" value="' + esc(KC.leadField(l, 'next')) + '"></label><div class="row gap8 wrap"><button type="button" class="btn main" data-act="ld-later-do">В долгострой</button>' + cancel + '</div></div>';
    if (c.panel === 'lost') return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold">Заявка не прошла</div><label class="cflabel"><span>Причина</span><select class="input" id="lp-reason">' + L.REASONS.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') + '</select></label><div class="row gap8 wrap"><button type="button" class="btn danger" data-act="ld-lost-do">Не прошла</button>' + cancel + '</div></div>';
    return '';
  }
  function ldView(l) {
    var c = S.lcard, L = KC.LEADS, st = KC.leadStage(l), miss = c.missing || [], req = L.REQUIRED[st] || [], head = '';
    var hist = (l.hist || []).slice(0, 8).map(function (x) { return '<div class="small"><span class="mu">' + esc(ruDate(x.at)) + '</span> ' + esc(x.t) + '</div>'; }).join('');
    var warn = miss.length ? '<div class="banner warn" role="alert">Чтобы перейти дальше, заполните: <b>' + miss.map(function (k) { return esc(KC.leadFieldLabel(k)); }).join(', ') + '</b>.</div>' : '';
    if (l.status === 'lead') {
      var seg = '<div class="seg" aria-hidden="true">' + L.STAGES.map(function (s) { return '<i class="' + (s.n < st ? 'on' : s.n === st ? 'cur' : '') + '"></i>'; }).join('') + '</div>';
      var prev = st > 1 ? '<button type="button" class="btn" data-act="ld-prev">← ' + esc(L.STAGES[st - 2].name) + '</button>' : '';
      var next = st < 4 ? '<button type="button" class="btn main" data-act="ld-next">' + esc(L.STAGES[st].name) + ' →</button>' : '';
      head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:10px"><div class="bold" style="font-size:16px">Стадия: ' + esc(L.STAGES[st - 1].name) + '</div>' + seg + '<div class="row gap8 wrap">' + prev + next + '</div>' + (c.panel ? '' : warn) +
        '<div class="row gap8 wrap"><button type="button" class="btn main" data-act="ld-panel" data-v="win">Договор заключён: создать проект</button><button type="button" class="btn" data-act="ld-panel" data-v="later">В долгострой</button><button type="button" class="btn danger" data-act="ld-panel" data-v="lost">Не прошла</button></div></div>' + ldPanel(l, c);
    } else if (l.status === 'later') {
      head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold" style="font-size:16px">Долгострой: ' + esc(L.LATER[l.later] || L.LATER[0]) + '</div><div class="small mu">Связаться: ' + (KC.leadField(l, 'next') ? esc(ruDate(KC.leadField(l, 'next'))) : 'дата не указана') + '</div><button type="button" class="btn main" data-act="ld-back">Вернуть в воронку</button></div>';
    } else if (l.status === 'lost') {
      head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold" style="font-size:16px">Не прошла: ' + esc(l.reason || '') + '</div><button type="button" class="btn main" data-act="ld-back">Вернуть в воронку</button></div>';
    } else {
      head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="bold" style="font-size:16px">Стала проектом «' + esc(l.projectKey || '') + '»</div><button type="button" class="btn main" data-act="ld-openproject">Открыть проект</button></div>';
    }
    return head + tasksBlock('lead', l.id) + ldFieldHtml(l, miss, l.status === 'lead' ? req : []) + (hist ? '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:4px"><div class="bold">История</div>' + hist + '</div>' : '');
  }
  function ldNewForm() {
    return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:10px"><label class="cflabel"><span>Название заявки</span><input class="input" id="lp-name" placeholder="Например: Кухня Иванова" autocomplete="off"></label><label class="cflabel"><span>Клиент</span><input class="input" id="lp-client" placeholder="Имя или организация" autocomplete="off"></label><label class="cflabel"><span>Телефон</span><input class="input" id="lp-phone" autocomplete="off"></label>' + contactPickButton('leadNew',null,S.lcard?.contact?.id) + '<label class="cflabel"><span>Источник обращения</span><input class="input" id="lp-source" list="lead-channels" placeholder="Сайт, Авито, звонок…" autocomplete="off"></label><button type="button" class="btn main" data-act="ld-new-save">Создать заявку</button></div>';
  }
  function renderLCard() {
    var c = S.lcard, host = $('#lcard');
    if (!c) { if (host) host.remove(); return; }
    if (!host) { host = document.createElement('div'); host.id = 'lcard'; document.body.appendChild(host); }
    var l = ldCur(), title = c.isNew ? 'Новая заявка' : l ? (l.name || 'Без названия') : '', body = c.isNew ? ldNewForm() : l ? ldView(l) : '';
    var labels = { lead: 'лид', later: 'долгострой', lost: 'не прошла', won: 'проект' }, pill = l ? '<span class="pill ' + (l.status === 'lost' ? 'bad' : l.status === 'won' ? '' : 'warn') + '">' + labels[l.status] + '</span>' : '<span></span>';
    var prev = host.querySelector('.sheet'), top = prev ? prev.scrollTop : 0;
    host.innerHTML = '<div class="sheet" style="z-index:40"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="ld-close" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px;text-align:center">' + esc(title) + '</div>' + pill + '</div>' + channelList('lead-channels') + body + '</div></div>';
    if (prev) host.querySelector('.sheet').scrollTop = top;
  }
  async function ldAction(a, t) {
    var c = S.lcard, now = KC.nowISO(), val = function (sel) { return (($(sel) || {}).value || '').trim(); };
    if (c?.contactDirty && ['ld-close','ld-win-do','ld-openproject','ld-next','ld-prev'].includes(a) && !await finishPerson(c,true)) {
      if (a!=='ld-close'||c.linking||c!==S.lcard||!confirm('Контакт не привязан. Закрыть заявку без привязки?')) return;
    }
    if (a === 'ld-mode') { S.leadMode = t.getAttribute('data-v'); return render(); }
    if (a === 'ld-new') { S.lcard = { id: null, isNew: true, missing: [], panel: '' }; return renderLCard(); }
    if (a === 'ld-open') { S.lcard = { id: t.getAttribute('data-id'), missing: [], panel: '' }; return renderLCard(); }
    if (a === 'ld-close') { ldFlush(); S.lcard = null; renderLCard(); if (S.view === 'leads') render(); return; }
    if (a === 'ld-new-save') {
      var nm = val('#lp-name'); if (!nm) return toast('Введите название заявки');
      var f = {}; if (val('#lp-phone')) f.phone = val('#lp-phone'); if (val('#lp-source')) f.source = val('#lp-source');
      var client=val('#lp-client');
      if (client) f.client=client;
      if (c.contact) f.contactId=c.contact.id;
      else if (client||f.phone) {
        if (c.linking) return;
        c.linking=true;
        try {
          var found=await autoContact({name:client,phone:f.phone,type:'lead'},()=>S.lcard===c&&!c.contact&&val('#lp-client')===client&&val('#lp-phone')===(f.phone||'')&&val('#lp-name')===nm&&val('#lp-source')===(f.source||''));
          if (found) {
            f.contactId=found.id;
            if (!client && found.name!==found.phone) f.client=found.name;
            if (!f.phone && found.phone) f.phone=found.phone;
          }
        } catch (error) {return toast(error.message);}
        finally {c.linking=false;}
      }
      var nl = KC.newLead(nm, f, now); S.meta.leads[nl.id] = nl; addLog('lead', 'Новая заявка «' + nm + '»', ''); persist();
      S.lcard = { id: nl.id, missing: [], panel: '' }; render(); return toast('Заявка создана');
    }
    var l = ldCur(); if (!l || !c) return;
    if (a === 'ld-prev' || a === 'ld-next') {
      var to = KC.leadStage(l) + (a === 'ld-next' ? 1 : -1), r = ldMoveTo(l.id, to);
      if (r.missing) { c.missing = r.missing; return renderLCard(); }
      if (r.ok) { c.missing = []; render(); toast('Стадия: ' + KC.LEADS.STAGES[to - 1].name); } return;
    }
    if (a === 'ld-panel') { c.panel = t.getAttribute('data-v'); c.err = ''; c.missing = []; return renderLCard(); }
    if (a === 'ld-panel-cancel') { c.panel = ''; c.err = ''; c.missing = []; return renderLCard(); }
    if (a === 'ld-later-do') {
      var idx = +val('#lp-later') || 0, nd = val('#lp-ndate');
      S.meta.leads[l.id] = KC.leadToLater(l, idx, nd, now);
      KC.scheduleLeadContact(S.meta.tasks,S.meta.leads[l.id],now);
      addLog('lead', 'Лид «' + l.name + '» в долгострое: ' + KC.LEADS.LATER[idx], ''); persist();
      c.panel = ''; render(); return toast('В долгострое');
    }
    if (a === 'ld-lost-do') {
      var rs = val('#lp-reason') || KC.LEADS.REASONS[5];
      S.meta.leads[l.id] = KC.leadToLost(l, rs, now); addLog('lead', 'Лид «' + l.name + '» не прошёл: ' + rs, ''); persist();
      c.panel = ''; render(); return toast('Отмечено: не прошла (' + rs + ')');
    }
    if (a === 'ld-win-do') {
      var key = val('#lp-pname'), res = KC.leadConvert(l, key, S.meta.projects, now);
      if (res.error) { c.err = res.error; c.missing = res.missing || []; return renderLCard(); }
      S.meta.projects[key] = res.project; S.meta.leads[l.id] = res.lead;
      addLog('lead', 'Лид «' + l.name + '» стал проектом «' + key + '»', ''); persist();
      c.panel = ''; c.err = ''; c.missing = []; render(); return toast('Создан проект «' + key + '»');
    }
    if (a === 'ld-back') { S.meta.leads[l.id] = KC.leadBack(l, now); addLog('lead', 'Лид «' + l.name + '» возвращён в воронку', ''); persist(); c.panel = ''; render(); return toast('Возвращено в воронку'); }
    if (a === 'ld-openproject') { var pk = l.projectKey; ldFlush(); S.lcard = null; renderLCard(); S.view = 'projects'; render(); return openProjectCard(pk); }
  }
  function toggleProjectForm(open) {
    var form = $('#project-new-form'), button = $('[data-act="project-new"]');
    form.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) $('#project-new-name').focus();
    else { form.reset(); button.focus(); }
  }
  function onProjectSubmit(e) {
    if (e.target.id !== 'project-new-form') return;
    e.preventDefault();
    var input = $('#project-new-name'), key = input.value.trim();
    if (!key || key === '__none__' || key in S.meta.projects || S.records.some(function (r) { return r.project === key; })) {
      toast(!key ? 'Укажите название проекта' : 'Выберите другое название проекта');
      input.focus();
      return;
    }
    S.meta.projects[key] = KC.crmNewCard(KC.nowISO());
    addLog('project', 'Создан проект «' + key + '»');
    persist();
    S.projQuery = '';
    render();
    openProjectCard(key);
  }
  function openProjectCard(name, fromTrash) {
    if (!fromTrash && KC.projectInTrash(S.meta.projects[name])) return toast('Проект находится в корзине');
    S.pcard = { project: name, fromTrash: fromTrash, step: 'view', custom: false, from: '', to: '', inc: {}, missing: [] };
    renderPCard();
  }
  function calcOpts() { var p = S.pcard; return { from: p.from, to: p.to, cards:S.meta.projects }; }
  function frow(label, val, cls, bold) { return '<div class="row between" style="padding:6px 0;border-top:1px solid var(--div);gap:12px"><span class="' + (bold ? 'bold' : '') + '">' + label + '</span><span class="num ' + (bold ? 'bold ' : '') + (cls || '') + '">' + val + '</span></div>'; }
  function pcView(key, readOnly) {
    var f = KC.projectFinance(managedOps(), key), pm = KC.liveProjects(managedOps(),S.meta.projects,[key])[key], done = pm && pm.status === 'done', ops = KC.projectOps(S.records, key);
    var h = '<div class="project-card-body"><div class="project-card-summary' + (key ? '' : ' project-card-no-details') + '">';
    if (key) h += '<div class="project-card-details" data-project-scroll>' + crmCardHtml(key, pm, readOnly) + '</div>';
    h += '<div class="project-card-finance" data-project-scroll>';
    h += '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:2px">Финансовый результат без постоянных расходов</div>' +
      frow('Поступления (факт)', money(f.income), 'pos') + frow('Прямые расходы (себестоимость)', money(-f.variable), 'neg') +
      frow('Прибыль до постоянных расходов', money(f.gross), f.gross < 0 ? 'neg' : '', true) + frow('Рентабельность до постоянных расходов', pct(f.margin)) +
      '<div class="tiny mu" style="margin-top:6px">Операционные расходы с проектом относятся к нему напрямую. Операционные расходы без проекта распределяются по доле поступлений за период.</div></div>';
    if (f.byArticle.length) h += '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:6px">Расходы по статьям</div>' + f.byArticle.map(function (x) {
      var w = f.variable ? Math.round(x.sum / f.variable * 100) : 0;
      return '<div style="padding:5px 0"><div class="row between small"><span>' + esc(x.article) + '</span><span class="num bold">' + money(x.sum) + '</span></div><div class="track"><div class="fill" style="width:' + w + '%"></div></div></div>';
    }).join('') + '</div>';
    if (done && pm.result) {
      var r = pm.result;
      if (r.allocationRule !== 'live') h += '<div class="banner warn">Нет дат и операций для пересчёта. Показан итог на момент закрытия.</div>';

      h += '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:2px">Итог завершённого проекта</div><div class="tiny mu">Закрыт ' + esc(ruDate(pm.doneAt)) + '. Период расчёта: ' + esc(ruDate(r.from)) + ' — ' + esc(ruDate(r.to)) + '.</div>' + monthlyProjectHtml(r) +
        frow('Поступления', money(r.income), 'pos') + frow('Прямые расходы', money(-r.variable), 'neg') + frow('Постоянные расходы на заказ', money(-r.fixedAllocated), 'neg') +
        frow('Чистая прибыль', money(r.net), r.net < 0 ? 'neg' : 'pos', true) + frow('Рентабельность', pct(r.netMargin)) +
        (readOnly ? '' : '<div class="row gap8 wrap" style="margin-top:10px"><button type="button" class="btn" data-act="pc-done">Пересчитать</button><button type="button" class="btn" data-act="pc-reopen">Вернуть в работу</button></div>') + '</div>';
    } else if (key && !readOnly) h += '<button type="button" class="btn main wide" data-act="pc-done">Проект завершён</button>';
    if (!readOnly) h += '<button type="button" class="btn wide" data-act="pc-ops">Показать в операциях</button>';
    h += '</div></div><section class="project-card-operations"><div class="dayh" id="project-operations-label">Операции проекта: ' + ops.length + '</div><div class="list" data-project-scroll tabindex="0" role="region" aria-labelledby="project-operations-label">' + (ops.length ? ops.map(function (r) { return KC.isTransfer(r) ? '' : opRow(r, readOnly); }).join('') : '<div class="glass mu small" style="padding:14px">Операций пока нет</div>') + '</div></section>';
    if (readOnly) h += '<button type="button" class="btn main wide" data-act="pc-restore">Восстановить карточку</button>';
    else if (key) h += '<button type="button" class="btn danger wide" data-act="pc-trash">Удалить карточку</button>';
    return h + '</div>';
  }
  function projectPaymentData(key) {
    return KC.projectPayments(S.records,key,S.meta.projects[key],S.meta.leads,KC.today());
  }
  function prepayHint(manual,first) {
    return manual.trim() ? 'Указано вручную' : first ? 'По первому поступлению без отметки «Авансовый платёж»' : 'Ожидается предоплата';
  }
  function contractText(p,raw) {
    return p.total ? money(p.total).replace(/[\s₽]/g,'') : raw;
  }
  function contractHint(p) {
    if (!p.total) return 'Можно указать сумму вручную';
    return p.source+(p.paid>p.entered && p.entered ? ' · ранее указано '+money(p.entered) : '');
  }
  function paymentHtml(p) {
    var percent=p.percent===null?'—':p.percent.toLocaleString('ru-RU',{maximumFractionDigits:2})+' %';
    if (p.remaining && p.percent>=99.995) percent='< 100 %';
    function date(value,empty){return value?esc(ruDateFull(value)):empty;}
    return '<div class="row between wrap gap8"><b>Оплата договора</b><strong class="num">'+esc(percent)+'</strong></div>'+
      (p.total?'<div class="sales-track" aria-hidden="true"><span style="width:'+Math.min(100,p.percent)+'%"></span></div>':'')+
      '<div>'+frow('Сумма договора',p.total?money(p.total):'Не указана')+
      frow('Оплачено',money(p.paid),'pos',true)+
      frow('Осталось оплатить',p.total?money(p.remaining):'—','',true)+
      '</div>'+
      '<div class="report-form"><div>Начало проекта<br><b>'+date(p.start,p.paid?'Только аванс':'Нет поступлений')+'</b></div>'+
      '<div>Конец проекта<br><b>'+date(p.end,p.start && p.total?'Ожидается оплата':'—')+'</b></div></div>'+
      '<small class="mu">'+(p.paid && !p.start?'Договор не запущен. Ждём предоплату.':p.total && p.paid>(p.entered||0)?'Сумма и дата окончания рассчитаны по поступлениям.':p.total?'По предоплате и полной оплате договора.':'Укажите сумму договора для расчёта остатка и даты полной оплаты.')+'</small>';
  }
  function projectCostPeriod(key) {
    return KC.projectPeriod(S.meta.projects[key], KC.projectOperationBounds(S.records,key).get(key));
  }
  function projectPeriodHtml(key) {
    var dates=projectCostPeriod(key), saved=S.meta.projects[key]?.result;
    var months=saved?.customPeriod && KC.costMonths(saved.from,saved.to) ? saved : dates;
    function display(date) {return date?esc(ruDateFull(date)):'—';}
    return '<div class="report-form"><div>Первая операция<br><b>'+display(dates.first)+'</b></div>'+
      '<div>Последняя операция<br><b>'+display(dates.last)+'</b></div></div>'+
      (dates.valid ? '<div class="small">Период для расчёта расходов · '+(dates.fromCard?'по карточке':'по операциям')+
       '<br><b>'+display(dates.from)+' — '+display(dates.to)+' · '+dates.days+' кал. дн.</b></div>'+costRangeHtml(months.from,months.to)
       : '<div class="small mu">Срок пока не определён</div>');
  }
  function pcPeriod(key) {
    var dates=projectCostPeriod(key), p=S.pcard, h='<div class="glass report-panel"><div class="bold">Завершение проекта</div>';
    if (dates.valid) {
      h+='<div class="small">'+(dates.fromCard?'Даты из карточки проекта':'Период по операциям проекта')+': <b>'+
        esc(ruDateFull(dates.from))+' — '+esc(ruDateFull(dates.to))+'</b></div>';
      if (!p.custom) h+='<div class="row gap8 wrap"><button type="button" class="btn main" data-act="pc-useperiod">Использовать эти сроки</button><button type="button" class="btn" data-act="pc-custom">Указать другие</button></div>';
    } else h+='<div class="small neg">Укажите начало и конец периода расчёта.</div>';
    if (p.custom || !dates.valid) {
      h+='<div class="report-form"><label>С даты<input id="pc-from" class="input" type="date" value="'+esc(p.from||dates.from)+'"></label>'+
        '<label>По дату<input id="pc-to" class="input" type="date" value="'+esc(p.to||dates.to)+'"></label></div>'+
        '<button type="button" class="btn main wide" data-act="pc-calc">Далее</button>';
    }
    return h+'<button type="button" class="btn wide" data-act="pc-back">Назад</button></div>';
  }
  function costRangeHtml(from,to) {
    var range=KC.costMonths(from,to);
    if (!range) return '';
    return '<div class="small">Месяцы для постоянных расходов<br><b>'+esc(KC.monthLabel(range.first))+
      (range.first===range.last?'':' — '+esc(KC.monthLabel(range.last)))+'</b>'+
      (range.excluded?'<div class="tiny mu">'+esc(KC.monthLabel(range.excluded))+' исключён · '+Number(to.slice(8))+' кал. дн. из необходимых 15</div>':'')+'</div>';
  }
  function monthlyProjectHtml(a) {
    if (!a.months) return '';
    return costRangeHtml(a.from,a.to)+a.months.map(function (m) {
      return '<div class="report-article"><b>'+esc(KC.monthLabel(m.month))+'</b>'+
        frow('Поступления проекта',money(m.ownIncome))+frow('По всем участникам',money(m.allIncome))+
        frow('Постоянные расходы',money(m.fixedTotal))+
        frow('Доля этого заказа · '+pct(m.share),money(m.fixedAllocated),'neg',true)+
        (m.unallocated?'<small>Нет поступлений для распределения в этом месяце</small>':'')+'</div>';
    }).join('');
  }
  function allocationHtml(period) {
    var h = '<div class="small mu">Расходы без проекта делятся отдельно за каждый месяц по поступлениям участвующих проектов. Первый месяц учитывается полностью, последний — с 15 календарных дней.</div>';
    h += frow('Постоянные расходы за период', money(period.fixedTotal), 'neg', true);
    h += frow('Поступления по проектам', money(period.allIncome), 'pos', true);
    if (period.generalIncome) h += frow('Приход без проекта · в общем учёте', money(period.generalIncome), 'pos');
    if (period.excludedIncome) h += frow('Поступления вне месяцев проекта',money(period.excludedIncome));
    if (period.unallocated) h += '<div class="banner warn">Не распределено '+money(period.unallocated)+' · нет поступлений участвующих проектов в соответствующих месяцах.</div>';
    if (!period.allIncome) h += '<div class="small mu">Нет поступлений для распределения</div>';
    h += '<details><summary>Расходы по статьям · '+period.articles.length+'</summary>';
    period.articles.forEach(function (line) {
      h += '<div class="report-article"><b>'+esc(line.name)+'</b>'+
        frow('Прямые',money(line.direct))+frow('Без проекта',money(line.fixed))+'</div>';
    });
    h += '</details><details><summary>Доли проектов по месяцам</summary>';
    period.months.forEach(function (m) {
      h+='<div class="report-article"><b>'+esc(KC.monthLabel(m.month))+'</b>'+frow('Постоянные расходы',money(m.fixedTotal));
      m.projects.forEach(function (item) {
        h+=frow(esc(item.name)+' · '+pct(item.share),money(item.allocated));
      });
      if (m.unallocated) h+=frow('Не распределено',money(m.unallocated));
      h+='</div>';
    });
    return h+'</details>';
  }
  function pcSelect(key) {
    var p=S.pcard, period=KC.allocationPeriod(managedOps(),p.from,p.to,S.meta.projects,key);
    return '<div class="glass report-panel"><b>Период: '+esc(ruDateFull(p.from))+' — '+esc(ruDateFull(p.to))+'</b>'+
      '<button type="button" class="chip" data-act="pc-period">Изменить период</button>'+
      costRangeHtml(p.from,p.to)+allocationHtml(period)+'<button type="button" class="btn wide" data-act="pc-settings">Справочник статей</button></div>'+
      '<button type="button" class="btn main wide" data-act="pc-calc2"'+(period.allIncome?'':' disabled')+'>Рассчитать</button>'+
      '<button type="button" class="btn wide" data-act="pc-back">Назад</button>';
  }
  function pcCalc(key) {
    var res = KC.projectResult(managedOps(), key, calcOpts()), a = res.alloc, h = '';
    h += '<div class="glass" style="padding:14px"><div class="bold">Период расчёта: ' + esc(ruDate(a.from)) + ' — ' + esc(ruDate(a.to)) + '</div><button type="button" class="chip" style="margin-top:8px" data-act="pc-back2">Назад к составу расчёта</button></div>';
    h += '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:2px">Расчёт по шагам</div>' +
      monthlyProjectHtml(a)+frow('Постоянные расходы на этот заказ',money(a.fixedAllocated),'neg',true)+'</div>';
    if (!a.allIncome) h += '<div class="banner warn">Поступлений по проектам за период нет, доля не определяется. Вернитесь к составу расчёта.</div>';
    h += '<div class="glass" style="padding:12px 14px"><div class="bold" style="margin-bottom:2px">Финансовый итог проекта</div>' +
      frow('Поступления', money(res.income), 'pos') + frow('Прямые расходы (себестоимость)', money(-res.variable), 'neg') + frow('Постоянные расходы на заказ', money(-a.fixedAllocated), 'neg') +
      frow('Чистая прибыль', money(res.net), res.net < 0 ? 'neg' : 'pos', true) + frow('Рентабельность', pct(res.netMargin)) + '</div>';
    var done = S.meta.projects[key] && S.meta.projects[key].status === 'done';
    h += '<button type="button" class="btn main wide" data-act="pc-save"' + (!a.allIncome ? ' disabled' : '') + '>' + (done ? 'Сохранить пересчёт' : 'Завершить проект и сохранить итог') + '</button>';
    return h;
  }
  // Отдельный документ сметы в существующей коллекции meta. Изменения применяются к актуальной версии в транзакции.
  var projectEstimates = new Map(), estimateWrites = new Map(), estimateWatch = null;
  function estimateLocalKey(key) {
    var parts = JSON.parse(key);
    return 'kc.' + parts[0] + '.estimate.' + parts[1];
  }
  function estimateRef(key) {
    var parts = JSON.parse(key);
    return Remote.fs.doc(Remote.fs.collection(Remote.db, 'money_' + parts[0] + '_meta'), 'estimate_' + encodeURIComponent(parts[1]));
  }
  function estimateData(estimate) {
    return { type: 'project-estimate', revision: estimate.revision, name: estimate.name,
      items: estimate.items, shipment: estimate.shipment, invoices: Array.from(estimate.invoices.values()) };
  }
  function estimateFromData(data) {
    return { revision: data.revision, name: data.name, items: data.items, shipment: data.shipment || [],
      invoices: new Map((data.invoices || []).map(function (invoice) { return [invoice.id, invoice]; })) };
  }
  function receivedEstimate(key, data) {
    var current = projectEstimates.get(key);
    if (!data) { projectEstimates.delete(key); return; }
    var next = estimateFromData(data);
    if (current && current.revision === next.revision) {
      // Черновик загрузки счёта содержит локальный File и не попадает в базу.
      Object.assign(current, next);
    } else projectEstimates.set(key, next);
  }
  function syncEstimateWatch(key) {
    if (estimateWatch && (estimateWatch.key !== key || estimateWatch.user !== Remote.user)) {
      estimateWatch.stop(); estimateWatch = null;
    }
    if (!key || estimateWatch) return;
    if (!CFG.firebase) {
      receivedEstimate(key, jparse(lsGet(estimateLocalKey(key)), null));
      estimateWatch = { key: key, user: Remote.user, stop: function () {} };
      return;
    }
    if (!Remote.ready || !Remote.fs.onSnapshot) return;
    var watch = { key: key, user: Remote.user, loaded: false, error: false, stop: function () {} };
    estimateWatch = watch;
    watch.stop = Remote.fs.onSnapshot(estimateRef(key), { includeMetadataChanges: true }, function (snap) {
      if (estimateWatch !== watch || snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
      receivedEstimate(key, snap.exists() ? snap.data() : null);
      watch.loaded = true; watch.error = false;
      refreshEstimateCard(key);
    }, function () {
      if (estimateWatch !== watch) return;
      watch.error = true;
      refreshEstimateCard(key);
    });
  }
  function refreshEstimateCard(key) {
    if (!S.pcard || projectEstimateKey() !== key) return;
    // Обновление от другого пользователя не должно прерывать ввод.
    if ($('#pcard input[type="text"]:focus:not([readonly])')) {
      S.pcard.estimateRefresh = true;
      return;
    }
    S.pcard.estimateRefresh = false;
    renderPCard();
  }
  function updateEstimate(key, revision, change) {
    var user = Remote.user;
    var previous = estimateWrites.get(key) || Promise.resolve();
    function nextData(data) {
      if (revision !== null && (data ? data.revision : '') !== revision) throw new Error('Смета заменена на другом устройстве. Повторите действие в новой версии.');
      return estimateData(change(data ? estimateFromData(data) : null));
    }
    var write = previous.catch(function () {}).then(function () {
      if (!CFG.firebase) {
        var local = nextData(jparse(lsGet(estimateLocalKey(key)), null));
        if (!lsSet(estimateLocalKey(key), JSON.stringify(local))) throw new Error('Не удалось сохранить смету на устройстве.');
        receivedEstimate(key, local);
        return;
      }
      if (!Remote.ready || !S.online || user !== Remote.user) throw new Error('Для сохранения сметы нужен вход в облако и интернет.');
      var ref = estimateRef(key), fs = Remote.fs;
      return fs.runTransaction(Remote.db, function (tx) {
        return tx.get(ref).then(function (snap) { tx.set(ref, nextData(snap.exists() ? snap.data() : null)); });
      });
    });
    estimateWrites.set(key, write);
    return write.finally(function () { if (estimateWrites.get(key) === write) estimateWrites.delete(key); });
  }
  function estimateWriteError(error, key) {
    toast(error && error.message || 'Не удалось сохранить изменения сметы.');
    refreshEstimateCard(key);
  }
  var estimateStages = ['Запрошен счёт', 'Счёт получен', 'На оплате', 'Оплачено', 'Готово к отгрузке', 'Доставлено', 'Укомплектовано'];
  var estimateInvoiceStage = estimateStages.indexOf('Счёт получен');
  var estimateAssembly = estimateStages.length - 1;
  var estimateTime = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'medium' });
  function projectEstimateKey() { return JSON.stringify([S.mode, pkey()]); }
  var hardwarePhotosDb;
  function hardwarePhotoKey(row) {
    return [row.article, row.name].map(function (value) {
      return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');
    });
  }
  function openHardwarePhotos() {
    if (!hardwarePhotosDb) {
      hardwarePhotosDb = new Promise(function (resolve, reject) {
        var request = indexedDB.open('kubcrafter-hardware', 1);
        request.onupgradeneeded = function () { request.result.createObjectStore('photos', { keyPath: 'key' }); };
        request.onsuccess = function () {
          var db = request.result;
          db.onversionchange = function () { db.close(); hardwarePhotosDb = null; };
          resolve(db);
        };
        request.onerror = function () { reject(request.error); };
      }).catch(function (error) { hardwarePhotosDb = null; throw error; });
    }
    return hardwarePhotosDb;
  }
  function estimatePhotoHtml(row, index, readOnly) {
    var control = readOnly ? svg('estimatePhoto', 24) : '<label class="estimate-photo-upload" title="Загрузить фото">' + svg('estimateUpload', 24) +
      '<input type="file" accept="image/*" aria-label="Загрузить фото: ' + esc(row.name) + '" data-estimate-photo-file="' + index + '"></label>';
    return '<span class="estimate-photo" data-estimate-photo="' + index + '">' + control + '</span>';
  }
  function openHardwarePhoto(photo, opener) {
    var viewer = document.createElement('dialog'), image = new Image();
    var url = URL.createObjectURL(photo.image);
    viewer.className = 'hardware-photo-viewer';
    viewer.setAttribute('aria-label', photo.name);
    viewer.innerHTML = '<button type="button" class="iconbtn glass" aria-label="Закрыть фото">' + svg('close', 24) + '</button>';
    var close = $('button', viewer);
    close.addEventListener('click', function () { viewer.close(); });
    viewer.addEventListener('click', function (event) { if (event.target === viewer) viewer.close(); });
    viewer.addEventListener('close', function () {
      URL.revokeObjectURL(url);
      viewer.remove();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    }, { once: true });
    image.alt = photo.name;
    image.src = url;
    viewer.appendChild(image);
    document.body.appendChild(viewer);
    viewer.showModal();
  }
  function displayHardwarePhoto(slot, photo, keepUpload) {
    var img = new Image(), url = URL.createObjectURL(photo.image);
    img.alt = '';
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!slot.isConnected) return;
      var label = keepUpload && $('.estimate-photo-upload', slot);
      var preview = document.createElement('button');
      preview.type = 'button';
      preview.className = 'estimate-photo-preview';
      preview.setAttribute('aria-label', 'Открыть фото: ' + photo.name);
      preview.appendChild(img);
      preview.addEventListener('click', function () { openHardwarePhoto(photo, preview); });
      slot.replaceChildren(preview);
      if (label) {
        label.classList.add('estimate-photo-replace');
        label.title = 'Загрузить фото в общий справочник';
        slot.appendChild(label);
      }
    };
    img.onerror = function () { URL.revokeObjectURL(url); };
    img.src = url;
  }
  var hardwareCloudReads = new Map(), hardwarePhotoLimit = 5 * 1024 * 1024;
  function hardwareCloudRef(row, mode) {
    var identity = new TextEncoder().encode(JSON.stringify(hardwarePhotoKey(row)));
    return crypto.subtle.digest('SHA-256', identity).then(function (digest) {
      var hex = Array.from(new Uint8Array(digest), function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
      var fs = Remote.fs;
      return fs.doc(fs.collection(Remote.db, 'money_' + mode + '_meta'), 'hardware_photo_' + hex);
    });
  }
  function readHardwareCloud(row, mode) {
    var key = JSON.stringify([mode, hardwarePhotoKey(row)]);
    if (!hardwareCloudReads.has(key)) {
      var request = hardwareCloudRef(row, mode).then(function (ref) {
        return Remote.fs.getDoc(ref);
      }).then(function (snap) {
        if (!snap.exists()) return null;
        return new Blob([snap.data().image.toUint8Array()], { type: 'image/jpeg' });
      }).finally(function () {
        if (hardwareCloudReads.get(key) === request) hardwareCloudReads.delete(key);
      });
      hardwareCloudReads.set(key, request);
    }
    return hardwareCloudReads.get(key);
  }
  function hardwareThumbnail(img) {
    var scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    var context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob || blob.size > 512 * 1024) return reject(new Error('Не удалось подготовить миниатюру.'));
        resolve(blob);
      }, 'image/jpeg', 0.82);
    });
  }
  function fillCloudEstimatePhotos(host, estimate) {
    var mode = S.mode, user = Remote.user;
    host.querySelectorAll('[data-estimate-photo]').forEach(function (slot) {
      var row = estimate.items[+slot.getAttribute('data-estimate-photo')];
      if (!row || slot.querySelector(':scope > .estimate-photo-preview:only-child')) return;
      readHardwareCloud(row, mode).catch(function () {
        if (slot.isConnected) slot.title = 'Не удалось прочитать фото из общего справочника';
        return null;
      }).then(function (image) {
        if (!slot.isConnected || user !== Remote.user) return;
        if (image) { displayHardwarePhoto(slot, { name: row.name, image: image }); return; }
        return openHardwarePhotos().then(function (db) {
          var request = db.transaction('photos').objectStore('photos').get(hardwarePhotoKey(row));
          request.onsuccess = function () {
            if (request.result && slot.isConnected && user === Remote.user) {
              var input = $('input[type="file"]', slot);
              if (input) input.setAttribute('aria-label', 'Загрузить фото в общий справочник: ' + row.name);
              displayHardwarePhoto(slot, request.result, true);
            }
          };
        });
      }).catch(function () {});
    });
  }
  function fillEstimatePhotos(host, estimate) {
    if (CFG.firebase && Remote.ready) return fillCloudEstimatePhotos(host, estimate);
    openHardwarePhotos().then(function (db) {
      var store = db.transaction('photos').objectStore('photos');
      host.querySelectorAll('[data-estimate-photo]').forEach(function (slot) {
        var row = estimate.items[+slot.getAttribute('data-estimate-photo')];
        if (!row) return;
        var request = store.get(hardwarePhotoKey(row));
        request.onsuccess = function () { if (request.result && slot.isConnected) displayHardwarePhoto(slot, request.result); };
      });
    }).catch(function () {}); // ручная кнопка остаётся доступной
  }
  function saveEstimatePhoto(file, index) {
    if (!S.pcard || S.pcard.step !== 'estimate' || KC.projectInTrash(S.meta.projects[pkey()])) return;
    var estimate = projectEstimates.get(projectEstimateKey()), row = estimate && estimate.items[index];
    if (!row || !/^image\/(jpeg|png|webp|gif|avif|bmp|heic|heif)$/i.test(file.type)) return toast('Выберите файл изображения');
    if (file.size > hardwarePhotoLimit) return toast('Размер фото не должен превышать 5 МБ.');
    var shared = !!CFG.firebase, mode = S.mode, user = Remote.user;
    if (shared && (!Remote.ready || !S.online)) return toast('Для загрузки в общий справочник нужен вход в Google и интернет.');
    var url = URL.createObjectURL(file), img = new Image();
    img.src = url;
    img.decode().catch(function () {
      throw new Error('Браузер не смог открыть изображение. Попробуйте JPG, PNG или WebP.');
    }).then(function () {
      if (shared) return Promise.all([hardwareCloudRef(row, mode), hardwareThumbnail(img)]).then(async function (parts) {
        var fs = Remote.fs, ref = parts[0], thumbnail = parts[1];
        var bytes = fs.Bytes.fromUint8Array(new Uint8Array(await thumbnail.arrayBuffer()));
        return fs.runTransaction(Remote.db, async function (transaction) {
          if (user !== Remote.user) throw new Error('Вход в Google изменился.');
          var previous = await transaction.get(ref);
          if (!previous.exists()) transaction.set(ref, {
            type: 'hardware-photo', article: row.article, name: row.name, image: bytes
          });
        });
      });
      return openHardwarePhotos().then(function (db) {
        return new Promise(function (resolve, reject) {
          var transaction = db.transaction('photos', 'readwrite');
          transaction.oncomplete = resolve;
          transaction.onabort = function () { reject(new Error('Не удалось сохранить фото в справочнике.')); };
          transaction.objectStore('photos').put({ key: hardwarePhotoKey(row), article: row.article, name: row.name, image: file });
        });
      });
    }).then(function () {
      if (shared) hardwareCloudReads.delete(JSON.stringify([mode, hardwarePhotoKey(row)]));
      if (S.pcard && S.pcard.step === 'estimate' && projectEstimates.get(projectEstimateKey()) === estimate) fillEstimatePhotos($('#pcard'), estimate);
      toast(shared ? 'Фото доступно в общем справочнике «Фурнитура»' : 'Фото сохранено на этом устройстве');
    }).catch(function (error) {
      toast(error instanceof Error ? error.message : 'Не удалось сохранить фото в справочнике.');
    }).finally(function () { URL.revokeObjectURL(url); });
  }
  /* COST_PLAN */
  function estimateToolbar(estimate, readOnly) {
    var syncMessage = CFG.firebase && (!Remote.ready ? 'Войдите в Google в настройках, чтобы открыть общую смету.' :
      estimateWatch && estimateWatch.error ? 'Не удалось открыть общую смету. Проверьте доступ к базе.' :
      !estimateWatch || !estimateWatch.loaded ? 'Загрузка сметы из облака…' :
      !S.online ? 'Нет связи. Изменения сметы можно сохранить после подключения.' : '');
    function tab(step, label) {
      var active = S.pcard.step === step;
      return '<button type="button" class="chip' + (active ? ' on' : '') + '" aria-pressed="' + active + '" data-act="pc-estimate-tab" data-v="' + step + '">' + label + '</button>';
    }
    var tabs = '<div class="row gap8 wrap" role="group" aria-label="Разделы карточки">' + tab('view', 'Карточка') +
      (canUseReports()?tab('cost','Плановый расчёт'):'')+
      (!readOnly || (estimate && estimate.items.length) ? tab('estimate', estimate && estimate.items.length ? 'Смета · ' + estimate.items.length : 'Смета') : '') +
      tab('shipment', 'Отгрузка') + '</div>';
    if(S.pcard.step==='cost')return tabs;
    var upload = readOnly || syncMessage || S.pcard.step === 'shipment' || (estimate && estimate.invoiceDraft && estimate.invoiceDraft.busy) ? '' : '<label class="estimate-upload"><span>' + (estimate && estimate.name ? 'Заменить смету Excel' : 'Загрузить смету Excel') + '</span><input id="project-estimate-file" type="file" accept=".xlsx,.xls"></label>';
    return tabs || upload || syncMessage ? '<div class="project-estimate-toolbar row between wrap gap8">' + tabs + upload +
      (syncMessage ? '<span class="small mu" role="status">' + esc(syncMessage) + '</span>' : '') + '</div>' : '';
  }
  function estimateCounts(estimate) {
    var counts = estimateStages.map(function (_, i) { return estimate.items.filter(function (row) { return row.status[i]; }).length; });
    return estimateStages.map(function (label, i) { var applicable = i === estimateAssembly ? estimate.items.length : estimate.items.filter(function (row) { return !row.inStock; }).length;
      return '<span class="pill">' + label + ' ' + counts[i] + '/' + applicable + '</span>'; }).join('');
  }
  function estimateHistory(row) {
    return '<summary>История отмен (' + row.cancellations.length + ')</summary><ul>' + row.cancellations.slice().reverse().map(function (entry) {
      return '<li><time datetime="' + esc(entry.at) + '">' + esc(estimateTime.format(new Date(entry.at))) + ' МСК</time> · ' + esc(estimateStages[entry.stage]) + (entry.inStock ? ' · есть в цехе' : '') + '</li>';
    }).join('') + '</ul>';
  }
  var estimateQuickMarks = [['Запрошено', 0], ['Оплачено', 3], ['Доставлено', 5]];
  function setEstimateMark(item, stage, checked, at, inStock) {
    if (!checked && item.status[stage]) item.cancellations.push({stage:stage,at:at,inStock:inStock});
    item.status[stage] = checked;
  }
  function estimateSupplierItems(estimate, supplier) {
    return estimate.items.filter(function (row) {
      return !row.inStock && !row.status[estimateAssembly] && estimateSupplierKey(row.supplier) === supplier;
    });
  }
  function changeSupplierMarks(button) {
    var supplier = button.getAttribute('data-supplier'), stage = Number(button.getAttribute('data-stage'));
    if (!supplier || !estimateQuickMarks.some(function (mark) { return mark[1] === stage; })) return;
    var key = projectEstimateKey(), revision = button.closest('.project-estimate').getAttribute('data-estimate-revision');
    var at = KC.nowISO(), checked = button.getAttribute('aria-pressed') !== 'true';
    return updateEstimate(key, revision, function (latest) {
      estimateSupplierItems(latest, supplier).forEach(function (item) { setEstimateMark(item,stage,checked,at,false); });
      return latest;
    }).then(function () { if (!CFG.firebase) refreshEstimateCard(key); }, function (error) { estimateWriteError(error, key); });
  }
  function changeEstimateStatus(input) {
    var key = projectEstimateKey(), estimate = projectEstimates.get(key);
    var index = +input.getAttribute('data-estimate-row'), row = estimate && estimate.items[index];
    if (!row) return;
    var revision = input.closest('.project-estimate').getAttribute('data-estimate-revision');
    var at = KC.nowISO(), stock = input.hasAttribute('data-estimate-stock');
    var stage = +input.getAttribute('data-estimate-stage'), checked = input.checked;
    return updateEstimate(key, revision, function (latest) {
      var item = latest.items[index];
      if (item.status[estimateAssembly]) throw new Error('Позиция уже в отгрузке. Верните её в смету для изменений.');
      if (stock) {
        item.inStock = checked;
        if (checked) estimateStages.forEach(function (_, i) { if (i !== estimateAssembly) setEstimateMark(item,i,false,at,true); });
      } else {
        if (item.inStock && stage !== estimateAssembly) throw new Error('Позиция уже отмечена как «Не закупать».');
        setEstimateMark(item,stage,checked,at,false);
      }
      return latest;
    }).then(function () { if (!CFG.firebase) refreshEstimateCard(key); }, function (error) { estimateWriteError(error, key); });
  }
  function estimateSupplierKey(name) { return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru'); }
  var invoiceIdentity;
  var invoiceDriveScope = 'https://www.googleapis.com/auth/drive.file';
  var invoiceDriveFiles = 'https://www.googleapis.com/drive/v3/files';
  function loadInvoiceIdentity() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (!invoiceIdentity) invoiceIdentity = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = resolve;
      script.onerror = function () { script.remove(); reject(new Error('Не удалось загрузить вход Google.')); };
      document.head.appendChild(script);
    }).catch(function (error) { invoiceIdentity = null; throw error; });
    return invoiceIdentity;
  }
  function invoiceDriveToken() {
    return new Promise(function (resolve, reject) {
      var error = function () { reject(new Error('Доступ к Google Диску не предоставлен.')); };
      google.accounts.oauth2.initTokenClient({
        client_id: CFG.invoiceDriveClientId, scope: invoiceDriveScope,
        callback: function (response) { if (response.access_token) resolve(response.access_token); else error(); },
        error_callback: error
      }).requestAccessToken();
    });
  }
  function invoiceDriveError(status, payload) {
    var details = payload && payload.error || {};
    var reasons = (Array.isArray(details.errors) ? details.errors : []).concat(Array.isArray(details.details) ? details.details : [])
      .map(function (item) { return item && item.reason; }).filter(Boolean);
    var message = 'Google Диск вернул ошибку ' + status + '.';
    if (reasons.includes('accessNotConfigured') || reasons.includes('SERVICE_DISABLED')) {
      message += ' Включите Google Drive API в проекте Google Cloud, которому принадлежит OAuth Client ID.';
    } else if (reasons.includes('insufficientPermissions') || reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) {
      message += ' При повторном входе разрешите Kubcrafter создавать файлы на Google Диске.';
    } else if (reasons.includes('insufficientFilePermissions') || reasons.includes('appNotAuthorizedToFile')) {
      message += ' Выбранному аккаунту не хватает прав на папку счетов.';
    } else if (reasons.includes('domainPolicy')) {
      message += ' Политика организации запрещает доступ приложения к Диску. Обратитесь к администратору Google Workspace.';
    } else if (reasons.includes('storageQuotaExceeded')) {
      message += ' В выбранном аккаунте закончилось место на Диске.';
    } else if (reasons.some(function (reason) { return /^(rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|quotaExceeded)$/.test(reason); })) {
      message += ' Превышен лимит запросов Google Drive API.';
    } else if (status === 403 && reasons.length) {
      // Показываем только машинный код, без текста ответа, адресов и идентификаторов Google.
      var code = reasons.find(function (reason) { return typeof reason === 'string' && /^[a-z0-9_]{1,60}$/i.test(reason); });
      if (code) message += ' Причина: ' + code + '.';
    }
    var error = new Error(message);
    error.status = status;
    return error;
  }
  function invoiceDriveRequest(token, url, method, body, type) {
    var headers = { Authorization: 'Bearer ' + token };
    if (type) headers['Content-Type'] = type;
    return fetch(url, { method: method, body: body, headers: headers, cache: 'no-store' }).then(function (response) {
      if (!response.ok) {
        return response.json().catch(function () { return null; }).then(function (payload) {
          throw invoiceDriveError(response.status, payload);
        });
      }
      return response.json();
    });
  }
  async function storeInvoiceOnDrive(token, draft) {
    var marker = "mimeType = 'application/vnd.google-apps.folder' and trashed = false and appProperties has { key='kubcrafter' and value='invoices' }";
    var result = await invoiceDriveRequest(token, invoiceDriveFiles + '?' + new URLSearchParams({ q: marker, fields: 'files(id)', orderBy: 'createdTime', pageSize: '1' }), 'GET');
    var folder = result.files[0] || await invoiceDriveRequest(token, invoiceDriveFiles + '?fields=id', 'POST',
      JSON.stringify({ name: 'Kubcrafter — счета поставщиков', mimeType: 'application/vnd.google-apps.folder', appProperties: { kubcrafter: 'invoices' } }), 'application/json');
    if (!draft.driveId) {
      var ids = await invoiceDriveRequest(token, invoiceDriveFiles + '/generateIds?count=1&space=drive', 'GET');
      draft.driveId = ids.ids[0];
    }
    var boundary = 'kc_' + KC.uid();
    var type = draft.file.type || 'application/octet-stream';
    var body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify({ id: draft.driveId, name: draft.project + ' — ' + draft.supplierLabel + ' — ' + draft.file.name, parents: [folder.id] }),
      '\r\n--' + boundary + '\r\nContent-Type: ' + type + '\r\n\r\n', draft.file, '\r\n--' + boundary + '--\r\n'
    ]);
    var saved;
    try {
      saved = await invoiceDriveRequest(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', 'POST', body, 'multipart/related; boundary=' + boundary);
    } catch (error) {
      if (error.status !== 409) throw error;
      saved = await invoiceDriveRequest(token, invoiceDriveFiles + '/' + encodeURIComponent(draft.driveId) + '?fields=id,trashed', 'GET');
      if (saved.trashed) { draft.driveId = ''; throw new Error('Файл в корзине Диска. Повторите сохранение.'); }
    }
    if (saved.id !== draft.driveId) throw new Error('Google Диск не подтвердил сохранение счёта.');
    return saved.id;
  }
  function refreshInvoiceView(estimate) {
    if (S.pcard && S.pcard.step === 'estimate' && projectEstimates.get(projectEstimateKey()) === estimate) renderPCard();
  }
  function pickEstimateInvoice(input, file) {
    if (!S.pcard || KC.projectInTrash(S.meta.projects[pkey()])) return;
    if (!CFG.invoiceDriveClientId) return toast('Для сохранения счёта подключите Google Диск в конфигурации.');
    if (!file.size) return toast('Выбран пустой файл.');
    var estimate = projectEstimates.get(projectEstimateKey()), supplier = input.getAttribute('data-invoice-supplier');
    if (!estimate || estimate.invoiceDraft && estimate.invoiceDraft.busy) return;
    var draft = { file: file, project: pkey(), supplier: supplier, supplierLabel: input.closest('.estimate-supplier-group').querySelector('h3').textContent, ready: false, busy: false };
    estimate.invoiceDraft = draft;
    refreshInvoiceView(estimate);
    loadInvoiceIdentity().then(function () {
      draft.ready = true;
      if (estimate.invoiceDraft === draft) refreshInvoiceView(estimate);
    }).catch(function (error) {
      if (estimate.invoiceDraft === draft) { estimate.invoiceDraft = null; refreshInvoiceView(estimate); toast(error.message); }
    });
  }
  function saveEstimateInvoice(supplier) {
    var estimate = projectEstimates.get(projectEstimateKey()), draft = estimate && estimate.invoiceDraft;
    if (!draft || draft.supplier !== supplier || !draft.ready || draft.busy) return;
    if (!estimate.items.some(function (row) { return !row.inStock && !row.status[estimateAssembly] && estimateSupplierKey(row.supplier) === supplier; })) return toast('У поставщика нет позиций для закупки');
    if (CFG.firebase && (!Remote.ready || !S.online)) return toast('Для сохранения счёта в смете нужен вход в облако и интернет.');
    var key = projectEstimateKey(), revision = estimate.revision, user = Remote.user;
    draft.busy = true;
    draft.error = '';
    var token = draft.savedId ? Promise.resolve('') : invoiceDriveToken();
    refreshInvoiceView(estimate);
    return token.then(function (access) {
      return draft.savedId || storeInvoiceOnDrive(access, draft);
    }).then(function (id) {
      draft.savedId = id;
      if (CFG.firebase && user !== Remote.user) throw new Error('Вход в облако изменился.');
      return updateEstimate(key, revision, function (latest) {
        latest.invoices.set(id, { supplier: supplier, id: id, name: draft.file.name });
        latest.items.forEach(function (row) {
          if (!row.inStock && !row.status[estimateAssembly] && estimateSupplierKey(row.supplier) === supplier) row.status[estimateInvoiceStage] = true;
        });
        return latest;
      });
    }).then(function () {
      estimate.invoiceDraft = null;
      toast('Счёт сохранён на Google Диске');
    }).catch(function (error) {
      draft.error = draft.savedId ? 'Файл на Google Диске, но смета не обновилась. Повторите сохранение.' :
        error instanceof Error ? error.message : 'Не удалось сохранить счёт на Google Диске.';
      toast(draft.error);
    }).finally(function () { draft.busy = false; refreshInvoiceView(estimate); });
  }
  function estimateSupplierGroup(key, label, content, estimate, readOnly) {
    var action = key ? '<button type="button" class="iconbtn task-add task-add-compact" data-act="pc-estimate-copy" data-supplier="' + esc(key) + '" aria-label="Скопировать заявку для ' + esc(label) + '" title="Скопировать заявку">' + svg('estimateMail', 18) + '</button>' : '';
    var draft = estimate.invoiceDraft;
    if (key && !readOnly) action += '<label class="btn invoice-pick">Счёт<input type="file" aria-label="Загрузить счёт от ' + esc(label) + '" data-invoice-supplier="' + esc(key) + '"' + (draft && draft.busy ? ' disabled' : '') + '></label>';
    if (draft && draft.supplier === key && !readOnly) action += '<span class="small mu">' + esc(draft.file.name) + '</span><button type="button" class="btn" data-act="pc-invoice-save" data-supplier="' + esc(key) + '"' + (!draft.ready || draft.busy ? ' disabled' : '') + '>' + (draft.busy ? 'Сохраняется…' : 'Сохранить на Google Диск') + '</button>';
    if (draft && draft.supplier === key && draft.error && !readOnly) action += '<span class="small neg" role="alert">' + esc(draft.error) + '</span>';
    estimate.invoices.forEach(function (saved) {
      if (saved.supplier === key) action += '<a class="small" href="https://drive.google.com/open?id=' + encodeURIComponent(saved.id) + '" target="_blank" rel="noopener noreferrer">' + esc(saved.name) + '</a>';
    });
    var rows = key && !readOnly ? estimateSupplierItems(estimate,key) : [];
    var marks = rows.length ? '<div class="estimate-quick-marks" role="group" aria-label="Отметки всех позиций поставщика '+esc(label)+'"><span class="small mu">Все позиции поставщика</span>' +
      estimateQuickMarks.map(function (mark) {
        var count = rows.filter(function (row) { return row.status[mark[1]]; }).length;
        var pressed = count === rows.length ? 'true' : count ? 'mixed' : 'false';
        return '<button type="button" class="chip" data-act="pc-estimate-supplier-mark" data-supplier="'+esc(key)+'" data-stage="'+mark[1]+
          '" aria-pressed="'+pressed+'">'+mark[0]+' '+count+'/'+rows.length+'</button>';
      }).join('')+'</div>' : '';
    return '<section class="estimate-supplier-group"' + (key === null ? ' data-estimate-workshop' : ' data-supplier-group="' + esc(key) + '"') + '><div class="row gap8 wrap"><h3>' + esc(label) + '</h3>' + action + '</div>' + marks + '<ol class="estimate-items">' + content + '</ol></section>';
  }
  function recentEstimateSuppliers(key) {
    var values = jparse(lsGet(key), []);
    return Array.isArray(values) ? values.filter(function (name) { return typeof name === 'string' && name.trim(); }) : [];
  }
  function estimateSupplierHistoryKey() {
    return pref() + 'recent-estimate-suppliers.' + (Remote.user ? Remote.user.uid : 'local');
  }
  function estimateSupplierOptions(estimate,query) {
    var seen = new Set(), options = [];
    var matches=contactPage.mode===S.mode?KCContacts.nearby(contactPage.rows.filter(c=>c.type==='supplier'),contactPage.aliases||{},query).map(c=>c.name):[];
    matches.concat(recentEstimateSuppliers(estimateSupplierHistoryKey()),estimate.items.map(function (row) { return row.supplier; })).forEach(function (name) {
      var key = estimateSupplierKey(name);
      if (!key || seen.has(key) || options.length >= 12) return;
      seen.add(key);
      options.push('<option value="' + esc(name) + '"></option>');
    });
    return options.join('');
  }
  async function changeEstimateSupplier(input) {
    var key = projectEstimateKey(), estimate = projectEstimates.get(key), index = +input.getAttribute('data-estimate-supplier');
    if (!estimate) return;
    var supplier = input.value.trim().replace(/\s+/g, ' '), historyKey = estimateSupplierHistoryKey();
    var revision = input.closest('.project-estimate').getAttribute('data-estimate-revision');
    var project=pkey(), original=estimate.items[index], contactId=original.supplier===supplier?original.supplierContactId:'';
    if (supplier&&!contactId) {
      try {
        contactId=(await autoContact({type:'supplierOnly',name:supplier},()=>S.pcard&&projectEstimateKey()===key&&input.value.trim().replace(/\s+/g,' ')===supplier)).id;
      } catch (error) {input.value=original.supplier;return toast(error.message);}
    }
    return updateEstimate(key, revision, function (latest) {
      var item = latest.items[index];
      if (item.supplier!==original.supplier) throw new Error('Контрагент уже изменён. Откройте смету заново.');
      if (item.status[estimateAssembly] || item.inStock) throw new Error('Контрагент этой позиции сейчас недоступен для изменения.');
      item.supplierContactId=contactId||'';
      item.supplier = supplier;
      return latest;
    }).then(function () {
      if (supplier) {
        if (contactId) contactRepo().mention(contactId,project).catch(()=>toast('Не удалось обновить историю контакта.'));
        var supplierKey = estimateSupplierKey(supplier);
        var recent = recentEstimateSuppliers(historyKey).filter(function (name) { return estimateSupplierKey(name) !== supplierKey; });
        lsSet(historyKey, JSON.stringify([supplier].concat(recent).slice(0, 12)));
      }
      if (!CFG.firebase) refreshEstimateCard(key);
      if (S.pcard && projectEstimateKey() === key) {
        var options = $('#estimate-supplier-suggestions');
        if (options) options.innerHTML = estimateSupplierOptions(projectEstimates.get(key) || estimate);
      }
    }, function (error) { estimateWriteError(error, key); });
  }
  function copyEstimateOrder(supplier) {
    var estimate = projectEstimates.get(projectEstimateKey());
    var rows = estimate.items.filter(function (row) { return !row.inStock && !row.status[estimateAssembly] && estimateSupplierKey(row.supplier) === supplier; });
    if (!rows.length) return toast('У поставщика нет позиций для закупки');
    var lines = rows.map(function (row, i) {
      var unit = /^шт$/i.test(row.unit) ? 'шт.' : row.unit;
      var quantity = [row.quantity, unit].filter(Boolean).join(' ');
      var position = [row.article, row.name].filter(Boolean).join(' ').replace(/\s+/g, ' ');
      return (i + 1) + '. ' + position + ' = ' + quantity;
    });
    var message = [
      'Есть новый заказ на ООО "ПРОМОС"',
      pkey(),
      lines.join('\n\n'),
      'Просьба подтвердить наличие и выставить счет на ООО Промос\nС доставкой в цех на Сормовской 10/6'
    ].join('\n\n');
    function manualCopy() { window.prompt('Скопируйте текст заявки', message); }
    if (!navigator.clipboard || !navigator.clipboard.writeText) return manualCopy();
    return navigator.clipboard.writeText(message).then(function () { toast('Заявка скопирована'); }, manualCopy);
  }
  function estimateSearchTerms(value) { return value.toLocaleLowerCase('ru').replace(/ё/g, 'е').trim(); }
  function filterEstimate(query) {
    var panel = $('.project-estimate');
    if (!panel) return;
    var terms = estimateSearchTerms(query).split(/\s+/).filter(Boolean), count = 0;
    panel.querySelectorAll('.estimate-supplier-group').forEach(function (group) {
      var visible = 0;
      group.querySelectorAll('.estimate-item').forEach(function (item) {
        var haystack = item.getAttribute('data-estimate-search');
        item.hidden = !terms.every(function (term) { return haystack.includes(term); });
        if (!item.hidden) visible++;
      });
      group.hidden = !visible;
      count += visible;
    });
    $('.estimate-no-results', panel).hidden = count !== 0;
  }
  function emptyEstimate() {
    return { revision: '', name: '', items: [], invoices: new Map(), shipment: [] };
  }
  function renderEstimateCatalogSuggestions() {
    var draft = S.pcard && S.pcard.estimateDraft, host = $('#estimate-catalog-suggestions');
    if (!draft || !host) return;
    var state = catalogState(), query = KC.catalogKey(draft.catalogQuery || '');
    var content = '';
    if (query && state.loading) content = '<p class="small mu" role="status">Загружаем каталог…</p>';
    else if (query && state.error) content = '<p class="small mu" role="status">' + esc(state.error) + '</p>';
    else if (query && state.items) {
      var terms = query.split(/\s+/);
      var matches = [];
      state.items.forEach(function (item, id) {
        var article = KC.catalogKey(item.article), name = KC.catalogKey(item.name);
        if (!terms.every(function (term) { return name.includes(term) || article.includes(term); })) return;
        var rank = article === query ? 0 : article.startsWith(query) || name.startsWith(query) ? 1 : 2;
        matches.push({ id: id, item: item, rank: rank });
      });
      matches.sort(function (a, b) { return a.rank - b.rank || a.item.name.localeCompare(b.item.name, 'ru'); });
      content = matches.map(function (match) {
        var item = match.item;
        return '<div class="estimate-catalog-match"><button type="button" class="btn estimate-catalog-option" data-act="pc-estimate-catalog" data-id="' + esc(match.id) + '">' +
          '<b>' + esc(item.name) + '</b><span class="small mu">' + [item.article, item.supplier, item.size, item.structure].filter(Boolean).map(esc).join(' · ') + '</span></button>' + catalogFavoriteHtml(item, match.id) + '</div>';
      }).join('') || '<p class="small mu" role="status">В каталоге совпадений нет.</p>';
    }
    host.innerHTML = content;
    host.hidden = !content;
  }
  function selectEstimateCatalogItem(id) {
    var draft = S.pcard.estimateDraft, state = catalogState(), item = state.items && state.items.get(id);
    if (!draft || draft.busy || !item) return;
    ['name', 'article', 'unit', 'supplier'].forEach(function (field) {
      draft[field] = item[field] || '';
      $('[data-estimate-field="' + field + '"]').value = draft[field];
    });
    draft.catalogItem = item;
    draft.catalogQuery = '';
    renderEstimateCatalogSuggestions();
    $('[data-estimate-field="quantity"]').focus();
  }
  function estimateCatalogNotes(item) {
    if (!item) return [];
    var price = Number.isFinite(item.price) && item.currency ?
      new Intl.NumberFormat('ru-RU', { style: 'currency', currency: item.currency }).format(item.price / 100) : '';
    return [
      { label: 'Раздел каталога', text: catalogKinds[item.kind] },
      { label: 'Размер / вариант', text: item.size },
      { label: 'Структура', text: item.structure },
      { label: 'Цена по каталогу', text: price },
      { label: 'Дата прайса', text: item.date }
    ].filter(function (note) { return note.text; });
  }
  var estimateEditFields = ['name', 'article', 'quantity', 'unit', 'supplier'];
  function estimateItemForm(draft, readOnly) {
    if (!draft || readOnly) return '';
    var fields = [['name', 'Наименование', 160], ['article', 'Артикул', 80], ['quantity', 'Количество', 50], ['unit', 'Ед. изм.', 30], ['supplier', 'Контрагент', 100]];
    return '<div class="glass shipment-form row gap8 wrap">' + fields.map(function (field) {
      var searchField = field[0] === 'name' || field[0] === 'article';
      return '<label class="cflabel"><span>' + field[1] + '</span><input class="input" type="text" data-estimate-field="' + field[0] + '"' +
        (searchField ? ' placeholder="Введите для поиска в каталоге" autocomplete="off"' : '') +
        ' maxlength="' + field[2] + '" value="' + esc(draft[field[0]]) + '"' + (field[0] === 'supplier' ? ' list="estimate-supplier-suggestions"' : '') + '></label>';
    }).join('') + contactPickButton('supplierDraft',null,draft.supplierContactId) + '<button type="button" class="btn main" data-act="pc-estimate-save"' + (draft.busy ? ' disabled' : '') + '>' + (draft.original ? 'Сохранить' : 'Добавить') + '</button>' +
      '<button type="button" class="btn" data-act="pc-estimate-cancel"' + (draft.busy ? ' disabled' : '') + '>Отмена</button><div id="estimate-catalog-suggestions" class="estimate-catalog-suggestions" aria-label="Подсказки из каталога" hidden></div></div>';
  }
  async function saveEstimateItem() {
    var card = S.pcard, draft = card.estimateDraft, key = projectEstimateKey();
    if (!draft || draft.busy) return;
    var name = draft.name.trim(), quantity = draft.quantity.trim();
    if (!name || !quantity) return toast('Введите наименование и количество.');
    if (draft.supplier.trim()&&!draft.supplierContactId) {
      var value=draft.supplier;
      draft.busy=true;
      try {
        draft.supplierContactId=(await autoContact({name:value,type:'supplierOnly'},()=>S.pcard===card&&card.estimateDraft===draft&&draft.supplier===value&&!draft.supplierContactId)).id;
      } catch (error) {return toast(error.message);}
      finally {draft.busy=false;}
    }
    var item = { name: name, quantity: quantity, article: draft.article.trim(), unit: draft.unit.trim(), supplier: draft.supplier.trim(), supplierContactId:draft.supplierContactId||'',
      manual: true, inStock: false, loaded: false, notes: estimateCatalogNotes(draft.catalogItem), cancellations: [], status: estimateStages.map(function () { return false; }) };
    var revision = KC.uid();
    draft.busy = true;
    renderPCard();
    return updateEstimate(key, draft.revision || null, function (latest) {
      var next = latest || emptyEstimate();
      if (draft.original) {
        var row = next.items[draft.index];
        if (!row || estimateEditFields.some(function (field) { return row[field] !== draft.original[field]; })) {
          throw new Error('Позиция уже изменена. Откройте редактирование заново.');
        }
        estimateEditFields.forEach(function (field) { row[field] = item[field]; });
        row.supplierContactId=item.supplierContactId;
        if (draft.catalogItem) row.notes = item.notes;
        return next;
      }
      if (!next.revision) next.revision = revision;
      next.items.push(item);
      return next;
    }).then(function () {
      if (item.supplierContactId) contactRepo().mention(item.supplierContactId,card.project).catch(function () {toast('Контрагент сохранён. Журнал контакта не обновился.');});
      card.estimateDraft = null;
      card.estimateQuery = '';
      refreshEstimateCard(key);
    }, function (error) {
      draft.busy = false;
      estimateWriteError(error, key);
    });
  }
  function estimateCurrentStage(row) {
    return estimateStages[row.status.lastIndexOf(true)] || (row.inStock ? 'В цехе' : 'Не начато');
  }
  function exportProjectEstimate() {
    var estimate = projectEstimates.get(projectEstimateKey());
    if (!estimate || !estimate.items.length) return;
    var rows = [['№', 'Наименование', 'Артикул', 'Кол-во', 'Ед. изм.', 'Контрагент', 'Место закупки',
      'Текущая стадия', 'Не закупать (есть в цехе)'].concat(estimateStages, ['Погружено', 'Примечания'])];
    var history = [['№ позиции', 'Наименование', 'Артикул', 'Отменённая стадия', 'Дата и время (МСК)', 'Есть в цехе']];
    estimate.items.forEach(function (row, index) {
      rows.push([index + 1, row.name, row.article, row.quantity, row.unit, row.supplier, row.inStock ? 'Цех' : row.supplier,
        estimateCurrentStage(row), row.inStock ? 'Да' : ''].concat(estimateStages.map(function (_, i) {
          return row.status[i] ? 'Да' : '';
        }), [row.loaded ? 'Да' : '', row.notes.map(function (note) { return note.label + ': ' + note.text; }).join('\n')]));
      row.cancellations.forEach(function (entry) {
        history.push([index + 1, row.name, row.article, estimateStages[entry.stage],
          estimateTime.format(new Date(entry.at)), entry.inStock ? 'Да' : '']);
      });
    });
    var sheets = [{ name: 'Смета', rows: rows }];
    if (history.length > 1) sheets.push({ name: 'История отмен', rows: history });
    return exportExcel('Смета — ' + pkey(), sheets);
  }
  function estimateView(estimate, readOnly) {
    var draft = S.pcard.estimateDraft;
    var groups = new Map();
    estimate.items.forEach(function (row, index) {
      var key = row.inStock ? null : estimateSupplierKey(row.supplier);
      if (!groups.has(key)) groups.set(key, { name: row.supplier, rows: [] });
      var group = groups.get(key);
      var notes = row.notes.map(function (note) { return '<div><b>' + esc(note.label) + '</b> ' + esc(note.text) + '</div>'; }).join('');
      var assembled = !!row.status[estimateAssembly];
      function statusControl(label, i) {
        return '<label class="estimate-stage"><input type="checkbox" data-estimate-row="' + index + '" data-estimate-stage="' + i + '"' + (row.status[i] ? ' checked' : '') + (readOnly || assembled || (row.inStock && i !== estimateAssembly) ? ' disabled' : '') + '><span>' + esc(label) + '</span></label>';
      }
      var quick = '<div class="estimate-quick-marks" role="group" aria-label="Отметки позиции '+esc(row.name)+'">'+
        estimateQuickMarks.map(function (mark) { return statusControl(mark[0],mark[1]); }).join('')+'</div>';
      var statuses = estimateStages.map(function (label,i) {
        return estimateQuickMarks.some(function (mark) { return mark[1] === i; }) ? '' : statusControl(label,i);
      }).join('');
      var currentStage = estimateCurrentStage(row);
      group.rows.push('<li class="glass estimate-item' + (assembled ? ' estimate-item-assembled' : '') + '" data-estimate-index="' + index + '" data-estimate-search="' + esc(estimateSearchTerms(row.name + ' ' + row.article)) + '">' + estimatePhotoHtml(row, index, readOnly || assembled) +
        '<div class="estimate-name"><div class="bold">' + esc(row.name) + '</div>' + (row.article ? '<div class="tiny mu">Арт. ' + esc(row.article) + '</div>' : '') +
        (readOnly || draft ? '' : editButton('pc-estimate-edit', 'Редактировать позицию «' + row.name + '»', ' data-row="' + index + '"')) + '</div>' +
        '<div class="estimate-quantity num">' + esc(row.quantity || '—') + (row.unit ? ' ' + esc(row.unit) : '') + '</div>' +
        '<label class="estimate-supplier cflabel"><span>Контрагент</span><input class="input" type="text" data-estimate-supplier="' + index + '" list="estimate-supplier-suggestions" autocomplete="off" value="' + esc(row.supplier) + '"' + (readOnly || assembled || row.inStock ? ' readonly' : '') + '></label>' + (readOnly || assembled || row.inStock?'':contactPickButton('supplier',index,row.supplierContactId)) +
        (notes ? '<div class="estimate-notes small mu">' + notes + '</div>' : '') +
        '<div class="estimate-progress">' + quick + '<label class="estimate-stage estimate-stock"><input type="checkbox" data-estimate-stock data-estimate-row="' + index + '"' + (row.inStock ? ' checked' : '') + (readOnly || assembled ? ' disabled' : '') + '>Не закупать (есть в цехе)</label>' +
        '<details class="estimate-stage-menu"><summary title="Показать стадии">' + esc(currentStage) + (assembled ? ' · в отгрузке' : '') + '</summary><div class="estimate-stages">' + statuses + '</div></details><details class="estimate-history small"' + (row.cancellations.length ? '' : ' hidden') + '>' + estimateHistory(row) + '</details></div></li>');
    });
    var sections = '';
    if (groups.has(null)) sections += estimateSupplierGroup(null, 'Цех', groups.get(null).rows.join(''), estimate, true);
    if (groups.has('')) sections += estimateSupplierGroup('', 'Без поставщика', groups.get('').rows.join(''), estimate, readOnly);
    groups.forEach(function (group, key) { if (key) sections += estimateSupplierGroup(key, group.name, group.rows.join(''), estimate, readOnly); });
    var add = readOnly || draft ? '' : '<button type="button" class="iconbtn task-add" data-act="pc-estimate-add" aria-label="Добавить позицию" title="Добавить позицию">' + svg('plus', 22) + '</button>';
    var exportButton = estimate.items.length ? '<button type="button" class="btn" data-act="pc-estimate-export">Скачать в Excel</button>' : '';
    return '<section class="project-estimate" data-estimate-revision="' + esc(estimate.revision) + '"><div class="row between wrap gap12"><div><div class="row gap8"><div class="h2" style="margin:0">Смета проекта</div>' + add + '</div><div class="small mu">' + (estimate.name ? esc(estimate.name) + ' · ' : '') + 'Позиций: ' + estimate.items.length + '</div></div>' +
      '<div class="row wrap gap8" id="estimate-counts">' + estimateCounts(estimate) + '</div>' + exportButton + '</div>' + estimateItemForm(draft, readOnly) +
      '<div class="searchbox">' + svg('search', 18) + '<input class="input" type="search" id="estimate-search" aria-label="Поиск по названию или артикулу" placeholder="Поиск по названию или артикулу" autocomplete="off" value="' + esc(S.pcard.estimateQuery || '') + '"></div>' +
      '<datalist id="estimate-supplier-suggestions">' + estimateSupplierOptions(estimate) + '</datalist><div class="estimate-no-results small mu" role="status" hidden>Позиции не найдены</div><div class="estimate-suppliers">' + sections + '</div></section>';
  }
  function shipmentView(estimate, readOnly) {
    var p = S.pcard, draft = p.shipmentDraft;
    var rows = [], loaded = 0;
    function row(name, quantity, article, checked, kind, id) {
      if (checked) loaded++;
      var label = '<label class="shipment-check"><input type="checkbox" data-shipment-kind="' + kind + '" data-shipment-id="' + esc(id) + '"' +
        (checked ? ' checked' : '') + (readOnly ? ' disabled' : '') + '><span><b>' + esc(name) + '</b>' +
        (article ? '<span class="tiny mu">Арт. ' + esc(article) + '</span>' : '') + '</span></label>';
      var undo = kind === 'estimate' && !readOnly ? '<button type="button" class="linkbtn" data-act="pc-shipment-return" data-v="' + esc(id) + '">Вернуть в смету</button>' : '';
      rows.push('<li class="glass shipment-item">' + label + '<span class="num">' + esc(quantity) + '</span>' + undo + '</li>');
    }
    if (estimate) {
      estimate.items.forEach(function (item, index) {
        if (item.status[estimateAssembly]) row(item.name, [item.quantity, item.unit].filter(Boolean).join(' '), item.article, item.loaded, 'estimate', index);
      });
      estimate.shipment.forEach(function (item) { row(item.name, item.quantity, '', item.loaded, 'manual', item.id); });
    }
    var form = draft && !readOnly ? '<div class="glass shipment-form row gap8 wrap">' +
      '<label class="cflabel"><span>Наименование</span><input class="input" type="text" id="shipment-name" autocomplete="off" value="' + esc(draft.name) + '" placeholder="Модуль, фасад, инструмент или расходник" maxlength="160"></label>' +
      '<label class="cflabel"><span>Количество</span><input class="input" type="text" id="shipment-quantity" value="' + esc(draft.quantity) + '" placeholder="Например, 2 шт." maxlength="50"></label>' +
      '<button class="btn main" type="button" data-act="pc-shipment-save"' + (draft.busy ? ' disabled' : '') + '>Добавить</button>' +
      '<button class="btn" type="button" data-act="pc-shipment-cancel"' + (draft.busy ? ' disabled' : '') + '>Отмена</button></div>' : '';
    return '<section class="project-estimate" data-shipment-revision="' + esc(estimate ? estimate.revision : '') + '"><div class="row between wrap gap8"><div><div class="h2">Список погрузки</div><div class="small mu">Погружено ' + loaded + ' из ' + rows.length + '</div></div>' +
      (readOnly || draft ? '' : '<button type="button" class="btn" data-act="pc-shipment-add">+ Добавить позицию</button>') + '</div>' + form +
      (rows.length ? '<ul class="shipment-items">' + rows.join('') + '</ul>' : '<div class="glass shipment-form small mu">Список пуст. Укомплектуйте позиции в смете или добавьте их вручную.</div>') + '</section>';
  }
  function saveShipmentItem() {
    var card = S.pcard, draft = card.shipmentDraft, key = projectEstimateKey();
    if (!draft || draft.busy) return;
    var name = draft.name.trim();
    if (!name) return toast('Введите название позиции.');
    var item = { id: KC.uid(), name: name, quantity: draft.quantity.trim(), loaded: false }, revision = KC.uid();
    draft.busy = true;
    return updateEstimate(key, null, function (latest) {
      var next = latest || { revision: revision, name: '', items: [], invoices: new Map(), shipment: [] };
      next.shipment.push(item);
      return next;
    }).then(function () {
      card.shipmentDraft = null;
      refreshEstimateCard(key);
    }, function (error) {
      draft.busy = false;
      estimateWriteError(error, key);
    });
  }
  function changeShipmentItem(control, returning) {
    var key = projectEstimateKey(), kind = control.getAttribute('data-shipment-kind'), id = control.getAttribute(returning ? 'data-v' : 'data-shipment-id');
    var revision = control.closest('[data-shipment-revision]').getAttribute('data-shipment-revision'), checked = control.checked, at = KC.nowISO();
    return updateEstimate(key, revision, function (latest) {
      var item = returning || kind === 'estimate' ? latest.items[+id] : latest.shipment.find(function (entry) { return entry.id === id; });
      if (!item || ((returning || kind === 'estimate') && !item.status[estimateAssembly])) return latest;
      if (returning) {
        item.status[estimateAssembly] = false;
        item.loaded = false;
        item.cancellations.push({ stage: estimateAssembly, at: at, inStock: false });
      } else item.loaded = checked;
      return latest;
    }).then(function () { if (!CFG.firebase) refreshEstimateCard(key); }, function (error) { estimateWriteError(error, key); });
  }
  function loadProjectEstimate(file) {
    var card = S.pcard;
    if (!card || !pkey() || KC.projectInTrash(S.meta.projects[pkey()])) return;
    if (!window.XLSX) return toast('Библиотека Excel не загрузилась. Повторите позже.');
    var key = projectEstimateKey();
    file.arrayBuffer().then(function (bytes) {
      if (S.pcard !== card || projectEstimateKey() !== key || KC.projectInTrash(S.meta.projects[pkey()])) return;
      var wb = XLSX.read(bytes, { type: 'array' }), items = [];
      wb.SheetNames.forEach(function (name) {
        var table = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
        var header = table.findIndex(function (row) { return row.some(function (cell) { return /^(наименование материала|наименование)$/i.test(String(cell).trim()); }); });
        if (header < 0) return;
        var cols = table[header].map(function (cell) { return String(cell).trim().toLowerCase().replace(/ё/g, 'е'); });
        var nameCol = cols.findIndex(function (cell) { return /^наименование/.test(cell); });
        var qtyCol = cols.findIndex(function (cell) { return /^(кол-во|количество)$/.test(cell); });
        if (qtyCol < 0) return;
        var noteCols = cols.reduce(function (out, col, i) { if (/^примечани/.test(col)) out.push(i); return out; }, []);
        var statusCols = estimateStages.map(function (label) { return cols.indexOf(label.toLowerCase().replace(/ё/g, 'е')); });
        var supplierCol = cols.indexOf('контрагент');
        if (supplierCol === -1) supplierCol = cols.indexOf('поставщик');
        var stockCol = cols.findIndex(function (col) { return /^не закупать(?:\s|$)/.test(col); });
        function marked(cell) { return /^(да|true|истина|1|✓|✔|x|х)$/i.test(String(cell || '').trim()); }
        table.slice(header + 1).forEach(function (row) {
          var title = String(row[nameCol] || '').trim(), quantity = String(row[qtyCol] || '').trim();
          if (!title || !quantity || /^(итого|всего)(?:\s|:|$)/i.test(title)) return;
          items.push({ name: title, quantity: quantity, article: String(row[cols.indexOf('артикул')] || '').trim(), unit: String(row[cols.indexOf('ед. изм.')] || '').trim(),
            notes: noteCols.map(function (i) { return { label: String(table[header][i]).trim(), text: String(row[i] || '').trim() }; }).filter(function (n) { return n.text; }),
            supplier: String(row[supplierCol] || '').trim(), inStock: marked(row[stockCol]), cancellations: [],
            status: statusCols.map(function (i, stage) { return (stage === estimateAssembly || !marked(row[stockCol])) && marked(row[i]); }) });
        });
      });
      if (!items.length) return toast('В файле не найдены позиции сметы. Проверьте столбцы «Наименование» и «Кол-во».');
      var current = projectEstimates.get(key);
      if (current && current.name && !confirm('Заменить смету? Позиции из предыдущего Excel и их отметки будут заменены. Добавленные вручную позиции останутся.')) return;
      cfFlush();
      var estimate = { revision: KC.uid(), name: file.name, items: items, invoices: new Map(), shipment: [] };
      return updateEstimate(key, current ? current.revision : '', function (latest) {
        estimate.shipment = latest ? latest.shipment : [];
        estimate.items = items.concat(latest ? latest.items.filter(function (row) { return row.manual; }) : []);
        return estimate;
      }).then(function () {
        if (S.pcard === card) { card.step = 'estimate'; refreshEstimateCard(key); }
      }, function (error) { estimateWriteError(error, key); });
    }).catch(function () { toast('Не удалось прочитать смету Excel.'); });
  }
  function renderPCard() {
    var p = S.pcard, host = $('#pcard');
    var inTrash = p && KC.projectInTrash(S.meta.projects[pkey()]);
    if (!p || (inTrash && !p.fromTrash)) { syncEstimateWatch(null); S.pcard = null; if (host) host.remove(); return; }
    if (!host) { host = document.createElement('div'); host.id = 'pcard'; document.body.appendChild(host); }
    var key = pkey(), title = key || 'Без проекта', pm = S.meta.projects[key], done = pm && pm.status === 'done';
    syncEstimateWatch(key ? projectEstimateKey() : null);
    var estimate = key && projectEstimates.get(projectEstimateKey()), estimateOpen = key && p.step === 'estimate';
    var costOpen=key && p.step==='cost';
    var shipmentOpen = key && p.step === 'shipment';
    var estimateReadOnly = inTrash || !!(CFG.firebase && (!Remote.ready || !S.online || !estimateWatch || estimateWatch.error || !estimateWatch.loaded));
    var body = costOpen ? costView(p,inTrash) : shipmentOpen ? shipmentView(estimate, estimateReadOnly) : estimateOpen ? estimateView(estimate || emptyEstimate(), estimateReadOnly) : inTrash ? pcView(key, true) : p.step === 'period' ? pcPeriod(key) : p.step === 'select' ? pcSelect(key) : p.step === 'calc' ? pcCalc(key) : pcView(key, false);
    var prev = host.querySelector('.sheet'), top = prev ? prev.scrollTop : 0;
    var overview = !estimateOpen && !shipmentOpen && (inTrash || p.step === 'view');
    var toolbar = key && (overview || estimateOpen || shipmentOpen || costOpen) ? estimateToolbar(estimate, inTrash) : '';
    var search = $('#estimate-search', host), searchFocused = search && search === document.activeElement;
    var openMenus = Array.from(host.querySelectorAll('.estimate-stage-menu[open], .estimate-history[open]'), function (menu) {
      return [menu.closest('.estimate-item').getAttribute('data-estimate-index'), menu.classList.contains('estimate-stage-menu') ? '.estimate-stage-menu' : '.estimate-history'];
    });
    var sameEstimate = estimateOpen && $('.project-estimate', host) && $('.project-estimate', host).getAttribute('data-estimate-revision') === (estimate ? estimate.revision : '');
    var offsets = Array.from(host.querySelectorAll('[data-project-scroll]'), function (el) { return el.scrollTop; });
    host.innerHTML = '<div class="sheet' + (estimateOpen || shipmentOpen ? ' estimate-sheet' : overview ? ' project-overview' : '') + '" style="z-index:40"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="pc-close" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px;text-align:center">' + esc(title) + '</div><span class="pill ' + (done && !inTrash ? '' : 'warn') + '">' + (inTrash ? 'в корзине' : done ? 'завершён' : 'в работе') + '</span>' + (key && overview && !inTrash ? editButton('pc-edit', 'Редактировать проект') : '') + '</div>' + toolbar + body + '</div></div>';
    if (prev) host.querySelector('.sheet').scrollTop = top;
    if (estimateOpen) {
      filterEstimate(p.estimateQuery || '');
      renderEstimateCatalogSuggestions();
      if (sameEstimate) openMenus.forEach(function (entry) {
        var menu = $('[data-estimate-index="' + entry[0] + '"] ' + entry[1], host);
        if (menu) menu.open = true;
      });
      if (searchFocused) {
        var nextSearch = $('#estimate-search', host);
        nextSearch.focus({ preventScroll: true });
        nextSearch.setSelectionRange(search.selectionStart, search.selectionEnd, search.selectionDirection);
      }
      if (estimate) fillEstimatePhotos(host, estimate);
    }
    host.querySelectorAll('[data-project-scroll]').forEach(function (el, i) { el.scrollTop = offsets[i] || 0; });
  }
  async function pcAction(a, t) {
    var p = S.pcard, key = pkey();
    if (p?.contactDirty && ['pc-close','pc-ops','pc-settings','pc-estimate-tab','pc-crm-next','pc-crm-prev'].includes(a) && !await finishPerson(p,false)) {
      if (a!=='pc-close'||p.linking||p!==S.pcard||!confirm('Контакт не привязан. Закрыть проект без привязки?')) return;
    }
    if (a.startsWith('pc-cost-'))return costAction(a,p);
    if (a==='pc-close' && p?.cost?.dirty && !confirm('Закрыть проект без сохранения изменений расчёта?')) return;
    if (a === 'pc-estimate-export') return exportProjectEstimate();
    if (a === 'pc-estimate-copy') return copyEstimateOrder(t.getAttribute('data-supplier'));
    if (a === 'pc-estimate-tab') { cfFlush(); p.step = t.getAttribute('data-v');
      if(p.step==='cost' && !p.cost && canUseReports())openCost(p);
      renderPCard();
      $('#pcard .sheet').scrollTop=0;return;
     }
    if (a === 'pc-restore') return setProjectTrash(key, false);
    if (a !== 'pc-close' && KC.projectInTrash(S.meta.projects[key])) return;
    if (a === 'pc-shipping-toggle' && key) {
      var now = KC.nowISO(), project = S.meta.projects[key] || KC.crmNewCard(now);
      var shipped = !(project.shippingMark && project.shippingMark.shipped);
      S.meta.projects[key] = Object.assign({}, project, { shippingMark: { shipped: shipped, at: now } });
      addLog('project', 'Проект «' + key + '»: ' + (shipped ? 'отгружено' : 'отметка об отгрузке снята'));
      persist();
      render();
      return;
    }
    if (a === 'pc-estimate-supplier-mark') return changeSupplierMarks(t);
    if (a === 'pc-edit') { $('#cf-client').focus(); return; }
    if (a === 'pc-estimate-add' || a === 'pc-estimate-edit') {
      if (p.estimateDraft) return;
      var index = a === 'pc-estimate-edit' ? Number(t.getAttribute('data-row')) : null;
      var estimate = projectEstimates.get(projectEstimateKey()), row = index === null ? null : estimate && estimate.items[index];
      if (index !== null && !row) return;
      var draft = { name: '', article: '', quantity: '', unit: '', supplier: '', index: index,
        revision: t.closest('.project-estimate').getAttribute('data-estimate-revision'), original: row };
      if (row) {
        estimateEditFields.forEach(function (field) { draft[field] = row[field] || ''; });
        draft.supplierContactId=row.supplierContactId||'';
      }
      p.estimateDraft = draft;
      renderPCard();
      $('[data-estimate-field="name"]').focus();
      return;
    }
    if (a === 'pc-estimate-catalog') return selectEstimateCatalogItem(t.getAttribute('data-id'));
    if (a === 'pc-estimate-cancel') { p.estimateDraft = null; return renderPCard(); }
    if (a === 'pc-estimate-save') return saveEstimateItem();
    if (a === 'pc-shipment-add') { p.shipmentDraft = { name: '', quantity: '' }; renderPCard(); $('#shipment-name').focus(); return; }
    if (a === 'pc-shipment-cancel') { p.shipmentDraft = null; return renderPCard(); }
    if (a === 'pc-shipment-save') return saveShipmentItem();
    if (a === 'pc-shipment-return') return changeShipmentItem(t, true);
    if (a === 'pc-invoice-save') return saveEstimateInvoice(t.getAttribute('data-supplier'));
    if (a === 'pc-crm-next' || a === 'pc-crm-prev' || a === 'pc-crm-force') {
      var cur = KC.crmStage(S.meta.projects[key]), to = a === 'pc-crm-prev' ? cur - 1 : cur + 1, rr = crmMoveTo(key, to, a === 'pc-crm-force');
      if (rr.missing) { p.missing = rr.missing; return renderPCard(); }
      p.missing = []; renderPCard(); render(); return crmMoveToast(key, to, rr);
    }
    if (a === 'pc-trash') {
      if (!key || !confirm('Переместить проект «' + key + '» в корзину? Операции и задачи сохранятся.')) return;
      cfFlush(); S.pcard = null; renderPCard();
      return setProjectTrash(key, true);
    }
    if (a === 'pc-close') { cfFlush(); S.pcard = null; renderPCard(); if (S.view === 'projects' || S.view === 'leads') render(); return; }
    if (a === 'pc-ops') { S.project = key || '__none__'; S.view = 'ops'; S.query = ''; S.pcard = null; renderPCard(); return render(); }
    if (a === 'pc-settings') { S.pcard = null; renderPCard(); S.view = 'settings'; S.settingsTab = 'articles'; return render(); }
    if (a === 'pc-done') { p.step = 'period'; p.custom = false; p.from = ''; p.to = ''; return renderPCard(); }
    if (a === 'pc-back') { p.step = 'view'; return renderPCard(); }
    if (a === 'pc-period') { p.step = 'period'; p.custom = true; return renderPCard(); }
    if (a === 'pc-back2') { p.step = 'select'; return renderPCard(); }
    if (a === 'pc-useperiod') { var dates=projectCostPeriod(key); if (!dates.valid) return; p.from=dates.from; p.to=dates.to; p.step = 'select'; return renderPCard(); }
    if (a === 'pc-custom') { p.custom = true; return renderPCard(); }
    if (a === 'pc-calc') {
      var fr = ($('#pc-from') || {}).value, to = ($('#pc-to') || {}).value;
      if (!KC.validDate(fr) || !KC.validDate(to) || fr > to) return toast('Укажите период: дата начала не позже даты окончания');
      p.from = fr; p.to = to; p.step = 'select'; return renderPCard();
    }
    if (a === 'pc-calc2') { p.step = 'calc'; return renderPCard(); }
    if (a === 'pc-save') {
      var res = KC.projectResult(managedOps(), key, calcOpts()); if (!res.alloc.allIncome) return;
      saveProjectResult(key, res, p.custom);
      persist(); p.step = 'view'; renderPCard(); render(); return toast('Итог проекта сохранён');
    }
    if (a === 'pc-reopen') { var po = Object.assign({}, S.meta.projects[key], { status: 'work', updatedAt: KC.nowISO() }); delete po.doneAt; delete po.result; S.meta.projects[key] = po; addLog('project', 'Проект «' + key + '» возвращён в работу'); persist(); renderPCard(); render(); return toast('Проект возвращён в работу'); }
  }

  /* ---------- выписки: загрузка, сверка ---------- */
  function applyStatement(walletId, rows, name, quiet) {
    var pendingKeys = S.decisions.filter(function (x) { return !x.resolvedAt && x.row; }).map(function (x) { return x.row.key; });
    var res = KC.reconcile({ records: S.records, wallet: walletId, rows: rows, ignored: S.meta.ignoredKeys, skipKeys: pendingKeys });
    S.decisions = S.decisions.concat(res.decisions);
    var st = res.stats;
    S.meta.statements.push({ wallet: walletId, at: KC.nowISO(), from: res.period ? res.period.from : '', to: res.period ? res.period.to : '', rows: st.rows, name: name || '' });
    ensureCatalogNow(true);
    commit({ patches: res.patches, newRecords: res.newRecords }, 'reconcile', 'Выписка ' + wname(walletId) + ': строк ' + st.rows + ', привязано ' + st.matched + ', добавлено ' + st.added + ', дублей ' + st.duplicates + ', решений ' + st.decisions);
    if (quiet) return st;
    render();
    var parts = ['строк ' + st.rows, 'привязано ' + st.matched, 'добавлено ' + st.added, 'дублей ' + st.duplicates, 'нужно решение ' + st.decisions];
    if (st.absent) parts.push('нет в выписке ' + st.absent);
    toast('Выписка ' + wname(walletId) + ': ' + parts.join(', '));
    return st;
  }
  /* ---------- синхронизация выписок из папки на Диске (через скрипт Apps Script, см. README) ---------- */
  function stmScriptUrl(params) {
    var u = new URL(S.meta.stmUrl); Object.keys(params).forEach(function (k) { u.searchParams.set(k, params[k]); }); return u.toString();
  }
  // 1) обычный запрос; 2) если браузер его не пропустил (Safari на iPhone: «Load failed»), загрузка скриптом-вставкой (JSONP), для неё нужна версия скрипта с параметром callback
  function stmFetchCors(params) {
    return fetch(stmScriptUrl(params), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('Ответ скрипта: ' + r.status + '. Проверьте адрес развёртывания (…/exec) и доступ «Все»');
      return r.text();
    }).then(function (t) {
      try { return JSON.parse(t); } catch (e) { throw new Error('скрипт вернул не данные: Google, скорее всего, просит вход. Проверьте, что в развёртывании «Доступ: все», а адрес заканчивается на /exec'); }
    });
  }
  var jsonpN = 0;
  function stmFetchJsonp(params) {
    return new Promise(function (resolve, reject) {
      var name = '__kcStm' + (++jsonpN) + '_' + Date.now(), el = document.createElement('script'), timer;
      function done() { clearTimeout(timer); delete window[name]; if (el.parentNode) el.parentNode.removeChild(el); }
      window[name] = function (data) { done(); resolve(data); };
      el.onerror = function () { done(); reject(new Error('нет ответа от скрипта. Обновите скрипт до последней версии (README, «Автозагрузка выписок»), выпустите новую версию развёртывания и проверьте, что доступ «Все»')); };
      timer = setTimeout(function () { done(); reject(new Error('скрипт не ответил за 60 секунд')); }, 60000);
      el.src = stmScriptUrl(Object.assign({ callback: name }, params));
      document.head.appendChild(el);
    });
  }
  // диагностика связи со скриптом: что именно происходит на этом устройстве (без ссылки и ключа в тексте)
  function stmDiag() {
    if (S.stmBusy) return;
    if (!S.meta.stmUrl) return toast('Сначала сохраните ссылку скрипта');
    S.stmBusy = true; var lines = [], t0;
    var u; try { u = new URL(S.meta.stmUrl); } catch (e) { S.stmBusy = false; return toast('Сохранённая ссылка не читается'); }
    lines.push('Адрес: ' + u.hostname + '/…' + u.pathname.slice(-6) + ', ключ ' + ((u.searchParams.get('key') || '').length) + ' симв.');
    lines.push('Режим: ' + ((window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone ? 'значок «Домой»' : 'вкладка браузера') + ', сервис-воркер: ' + (navigator.serviceWorker && navigator.serviceWorker.controller ? 'активен' : 'нет') + ', связь: ' + (navigator.onLine ? 'есть' : 'нет'));
    function step(label, fn) {
      var s = Date.now();
      return fn().then(function (r) { lines.push(label + ': ответ получен за ' + (Date.now() - s) + ' мс' + (r && r.ok ? ', файлов ' + (r.files ? r.files.length : '?') : (r && r.error ? ', ошибка скрипта: ' + r.error : ''))); }, function (e) { lines.push(label + ': ' + (e && e.name ? e.name + ': ' : '') + (e && e.message ? e.message.slice(0, 80) : 'ошибка') + ' (' + (Date.now() - s) + ' мс)'); });
    }
    function jsonpProbe(opts) {
      return new Promise(function (resolve, reject) {
        var name = '__kcDiag' + (++jsonpN), el = document.createElement('script'), timer, got = false;
        window[name] = function (d) { got = true; cleanup(); resolve(d); };
        function cleanup() { clearTimeout(timer); delete window[name]; if (el.parentNode) el.parentNode.removeChild(el); }
        el.onerror = function () { cleanup(); reject(new Error('событие error: скрипт не загрузился (блокировка или сеть)')); };
        el.onload = function () { if (!got) { cleanup(); reject(new Error('скрипт загрузился, но функция не вызвана (ответ не JavaScript)')); } };
        if (opts.noref) el.referrerPolicy = 'no-referrer';
        timer = setTimeout(function () { cleanup(); reject(new Error('нет ответа за 20 секунд')); }, 20000);
        el.src = stmScriptUrl({ action: 'list', callback: name }); document.head.appendChild(el);
      });
    }
    step('Обычный запрос', function () { return stmFetchCors({ action: 'list' }); })
      .then(function () { return step('Вставка скриптом', function () { return jsonpProbe({}); }); })
      .then(function () { return step('Вставка без отправки адреса сайта', function () { return jsonpProbe({ noref: true }); }); })
      .then(function () { S.stmBusy = false; S.stmMsg = lines.join('\n'); render(); });
  }
  function stmFetch(params) {
    return stmFetchCors(params).catch(function (e) {
      if (e && e.name === 'TypeError') return stmFetchJsonp(params);
      throw e;
    }).then(function (j) {
      if (j && j.error) throw new Error(j.error === 'forbidden' ? 'неверный ключ в ссылке' : j.error === 'not_configured' ? 'скрипт не настроен (папка или ключ)' : j.error === 'not_in_folder' ? 'файл не из папки выписок' : j.error);
      return j;
    });
  }
  function b64ToBytes(b64) { var bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return u; }
  // читает одну выписку из файла: {wallet, rows} или {error}
  function parseStatementBytes(bytes) {
    var wb = XLSX.read(bytes, { type: 'array', cellDates: true }), ws = wb.Sheets[wb.SheetNames[0]];
    var table = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    var hi = KC.findHeaderRow(table); if (hi < 0) return { error: 'не найдена шапка таблицы' };
    var map = KC.detectColumns(table[hi]);
    if (map.date == null || (map.amount == null && map.debit == null && map.credit == null)) return { error: 'не определены колонки даты и суммы' };
    return { rows: KC.rowsFromTable(table, hi, map).rows };
  }
  // расчёт загрузки выписки без внесения данных
  function previewStatement(walletId, rows) {
    var pendingKeys = S.decisions.filter(function (x) { return !x.resolvedAt && x.row; }).map(function (x) { return x.row.key; });
    var res = KC.reconcile({ records: S.records, wallet: walletId, rows: rows, ignored: S.meta.ignoredKeys, skipKeys: pendingKeys });
    var st = res.stats, addSum = 0, absentSum = 0; res.newRecords.forEach(function (r) { addSum += r.amount; });
    return { res: res, addSum: addSum, changes: st.matched + st.added + st.decisions + st.absent > 0 };
  }
  function previewText(f, pv) {
    var st = pv.res.stats, per = pv.res.period;
    var t = 'Выписка «' + f.name + '» (' + wname(f.wallet) + ')' + (per ? ', период ' + ruDate(per.from) + ' — ' + ruDate(per.to) : '') + '\n\n' +
      'Строк в файле: ' + st.rows + '\n' +
      'Привязать к уже внесённым записям: ' + st.matched + '\n' +
      'Добавить новых записей: ' + st.added + (st.added ? ' (на сумму ' + money(pv.addSum, { sign: true }) + ', остаток кошелька изменится на эту сумму)' : '') + '\n' +
      'Уже загружены раньше (дубли, пропускаются): ' + st.duplicates + '\n' +
      'Потребуют вашего решения: ' + st.decisions + '\n' +
      (st.absent ? 'Помечены «нет в выписке»: ' + st.absent + '\n' : '');
    if (st.added) t += '\nВНИМАНИЕ: если эти операции уже есть в учёте, новые записи создадут дубли. Проверьте цифры.\n';
    return t + '\nВнести эти данные?';
  }
  function syncStatements() {
    if (S.stmBusy) return;
    if (!S.meta.stmUrl) return toast('Ссылка скрипта не задана: включите режим администратора в Настройках и вставьте её на экране «Выписки»');
    if (!S.online) return toast('Нет связи: синхронизация выписок недоступна');
    if (!window.XLSX) return toast('Библиотека xlsx не загрузилась (нет связи). Повторите позже.');
    S.stmBusy = true; setStmStatus('Проверяю папку…');
    var issues = [], done = [], declined = [], total = { rows: 0, matched: 0, added: 0, decisions: 0 };
    stmFetch({ action: 'list' }).then(function (j) {
      var found = KC.newStatementFiles(j.files || [], S.meta.stmFiles);
      found.unknown.forEach(function (f) { issues.push('«' + f.name + '»: не понятно, Альфа это или Промос (в названии нет «Выписка» или «Промос»)'); });
      var chain = Promise.resolve();
      found.fresh.forEach(function (f) {
        chain = chain.then(function () {
          setStmStatus('Читаю: ' + f.name);
          return stmFetch({ action: 'file', id: f.id }).then(function (j2) {
            var p = parseStatementBytes(b64ToBytes(j2.base64));
            if (p.error) { issues.push('«' + f.name + '»: ' + p.error); return; }
            // предпросмотр: считаем результат без внесения и спрашиваем подтверждение, если что-то изменится
            var pv = previewStatement(f.wallet, p.rows), ps = pv.res.stats;
            if (pv.changes) {
              if (!confirm(previewText(f, pv))) { declined.push(f.name); return; }
            }
            var st = applyStatement(f.wallet, p.rows, f.name, true);
            S.meta.stmFiles[f.key] = { name: f.name, wallet: f.wallet, at: KC.nowISO(), rows: st.rows };
            done.push(f.name); total.rows += st.rows; total.matched += st.matched; total.added += st.added; total.decisions += st.decisions;
          }).catch(function (e) { issues.push('«' + f.name + '»: ' + (e && e.message ? e.message : 'ошибка чтения')); });
        });
      });
      return chain.then(function () { return found; });
    }).then(function (found) {
      S.meta.stmCheckedAt = KC.nowISO(); persist();
      var msg = done.length ? 'Загружено выписок: ' + done.length + ' (строк ' + total.rows + ', привязано ' + total.matched + ', добавлено ' + total.added + ', нужно решение ' + total.decisions + ')' : 'Новых выписок не найдено';
      if (declined.length) msg = (done.length ? msg + '. ' : '') + 'Не внесено по вашему отказу: ' + declined.join(', ') + ' (при следующей синхронизации вопрос повторится)';
      if (issues.length) msg += '. Не загружено: ' + issues.join('; ');
      S.stmMsg = msg; S.stmBusy = false; render(); toast(msg);
    }).catch(function (e) {
      S.stmBusy = false; S.stmMsg = 'Не удалось проверить папку: ' + (e && e.message ? e.message : 'ошибка связи'); render(); toast(S.stmMsg);
    });
  }
  function setStmStatus(t) { S.stmMsg = t; var el = $('#stmstatus'); if (el) el.textContent = t; }
  // из вставленного текста берём саму ссылку (в журнале Apps Script перед ней время и слово «Информация», на iPhone бывают лишние пробелы и кавычки)
  function extractStmUrl(raw) {
    var t = String(raw || '').replace(/[\u00A0\u200B\u2028\u2029]/g, ' ').replace(/[«»“”"']/g, ' ');
    var m = /https?:\/\/\S+/.exec(t); return m ? m[0].replace(/[.,;)]+$/, '') : '';
  }
  function checkStmUrl(v) {
    var u; try { u = new URL(v); } catch (e) { return 'Не нашёл ссылку: нужна ссылка, которая начинается с https://script.google.com/macros/s/'; }
    if (u.hostname !== 'script.google.com') return 'Адрес должен начинаться с https://script.google.com/. У вас: ' + u.hostname;
    if (u.pathname.indexOf('/macros/') < 0) return 'В ссылке нет /macros/s/…/exec. Скопируйте ссылку из журнала выполнения функции showLink';
    if (!/\/exec$/.test(u.pathname)) return 'Ссылка должна заканчиваться на /exec, а у вас: …' + u.pathname.slice(-12);
    if (!u.searchParams.get('key')) return 'В ссылке нет ?key=… (ключа). Запустите showLink после развёртывания и скопируйте ссылку целиком';
    return '';
  }
  function saveStmUrl() {
    var raw = ($('#stm-url') || {}).value || '', v = extractStmUrl(raw);
    // функция showLink из редактора скрипта печатает тестовый адрес /dev; для браузера нужен рабочий /exec
    v = v.replace(/\/dev(\?|$)/, '/exec$1');
    if (v) { var err = checkStmUrl(v); if (err) return toast(err); }
    else if (raw.trim()) return toast(checkStmUrl(raw.trim()));
    S.meta.stmUrl = v; S.meta.stmUrlAt = KC.nowISO(); persist(); render(); toast(v ? 'Ссылка скрипта сохранена' : 'Ссылка скрипта удалена');
  }
  function readTable(file, cb) {
    if (!window.XLSX) { toast('Библиотека xlsx не загрузилась (нет связи). Повторите позже.'); return; }
    var fr = new FileReader();
    fr.onload = function () {
      try { var wb = XLSX.read(new Uint8Array(fr.result), { type: 'array', cellDates: true }); var ws = wb.Sheets[wb.SheetNames[0]]; cb(ws, wb); }
      catch (e) { toast('Не удалось прочитать файл: ' + (e && e.message ? e.message : '')); }
    };
    fr.readAsArrayBuffer(file);
  }
  var FIELD_LABELS = { date: 'Дата', amount: 'Сумма (со знаком)', debit: 'Списание (дебет)', credit: 'Поступление (кредит)', counterparty: 'Контрагент', purpose: 'Назначение платежа', docNo: 'Номер документа' };
  function openStatementFile(walletId, file) {
    readTable(file, function (ws) {
      var table = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
      var hi = KC.findHeaderRow(table), map = hi >= 0 ? KC.detectColumns(table[hi]) : {};
      S.modal = { type: 'map', wallet: walletId, table: table, header: hi >= 0 ? hi : 0, map: map, name: file.name };
      renderModal();
    });
  }
  function renderModal() {
    var m = S.modal, host = $('#modal'); if (!m) { if (host) host.remove(); return; }
    if (!host) { host = document.createElement('div'); host.id = 'modal'; document.body.appendChild(host); }
    var head = m.table[m.header] || [];
    var opts = function (sel) { return '<option value="">не использовать</option>' + head.map(function (h, i) { return '<option value="' + i + '"' + (sel === i ? ' selected' : '') + '>' + esc(String(h || ('Колонка ' + (i + 1)))) + '</option>'; }).join(''); };
    var rowsHtml = Object.keys(FIELD_LABELS).map(function (k) { return '<div class="field"><label>' + FIELD_LABELS[k] + '</label><select class="input" data-map="' + k + '">' + opts(m.map[k]) + '</select></div>'; }).join('');
    var preview = KC.rowsFromTable(m.table, m.header, m.map);
    host.innerHTML = '<div class="sheet"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="closemodal" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px">Проверьте колонки</div><span></span></div><div class="small mu">Файл: ' + esc(m.name) + '. Строка заголовков: <input id="hdr" class="input" style="width:70px;display:inline-block;height:32px" type="text" inputmode="numeric" value="' + (m.header + 1) + '"></div><div class="glass" style="overflow:hidden">' + rowsHtml + '</div>' +
      '<div class="small ' + (preview.rows.length ? '' : 'neg') + '">' + (preview.rows.length ? 'Распознано строк: ' + preview.rows.length + (preview.skipped ? ', пропущено: ' + preview.skipped : '') + '. Первая: ' + esc(ruDate(preview.rows[0].date)) + ', ' + money(preview.rows[0].amount, { sign: true }) : 'Строки не распознаны: укажите колонки даты и суммы (или списания и поступления).') + '</div>' +
      '<button type="button" class="btn main wide" data-act="runstm"' + (preview.rows.length ? '' : ' disabled') + '>Загрузить и сверить</button></div></div>';
  }
  function resolveDec(id, c) {
    var d = S.decisions.filter(function (x) { return x.id === id && !x.resolvedAt; })[0]; if (!d) return;
    var choice = c; if (d.type === 'choose' && c !== 'new') choice = { recId: c };
    var res = KC.resolveDecision(d, choice, S.records);
    d.resolvedAt = KC.nowISO();
    if (res.ignoredKeys.length) S.meta.ignoredKeys = S.meta.ignoredKeys.concat(res.ignoredKeys);
    commit({ patches: res.patches, newRecords: res.newRecords }, 'reconcile', 'Решение по выписке: ' + d.type + ' → ' + (typeof choice === 'string' ? choice : 'привязка'));
    render();
  }

  /* ---------- копии, импорт ---------- */
  // одно нажатие = один файл (iPhone Safari отбрасывает второе скачивание из одного нажатия)
  function backupBase() { return 'kubcrafter-dengi-' + S.mode + '-' + KC.today(); }
  function markBackup() { S.meta.lastBackupAt = KC.nowISO(); addLog('backup', 'Сделана копия (' + S.records.length + ' записей)'); persist(); render(); }
  function doBackupJson() {
    var obj = KC.backupObject({ records: S.records, log: S.log, decisions: S.decisions, meta: { materialLocks:S.meta.materialLocks, salesPlans: S.meta.salesPlans, ignoredKeys: S.meta.ignoredKeys, statements: S.meta.statements, projects: S.meta.projects, leads: S.meta.leads, tasks: S.meta.tasks, articles: S.meta.articles }, namespace: S.mode });
    var name = backupBase() + '.json', text = JSON.stringify(obj);
    var file = null;
    try { file = new File([text], name, { type: 'application/json' }); } catch (e) {}
    // iPhone: системное меню «Поделиться» → «Сохранить в Файлы»; если недоступно или отменено, обычное скачивание
    if (file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: name }).then(markBackup, function (e) {
        if (e && e.name === 'AbortError') return;
        return download(name, new Blob([text], { type: 'application/octet-stream' })).then(markBackup);
      });
    }
    return download(name, new Blob([text], { type: 'application/octet-stream' })).then(markBackup);
  }
  function doBackupXlsx() {
    if (!window.XLSX) { toast('Библиотека xlsx не загрузилась (нет связи). Для восстановления используйте JSON.'); return Promise.resolve(); }
    var ws = XLSX.utils.aoa_to_sheet(KC.recordsToTable(S.records)), wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Операции');
    var out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return download(backupBase() + '.xlsx', new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }
  function doDateFix() {
    var patches = KC.importDateFixPatches(S.records);
    if (!patches.length) return toast('Нечего исправлять: записей импорта с несдвинутыми датами нет');
    var sample = byId(patches[0].id), p0 = patches[0].patch;
    var ex = sample ? ruDate(sample.date) + ' → ' + ruDate(p0.date) + ', ' + money(sample.amount, { sign: true }) : '';
    if (!confirm('Записей импорта: ' + patches.length + '. Даты и даты начисления сдвинутся на +1 день. Пример: ' + ex + '. Остатки не изменятся. Копия сделана? Продолжить?')) return;
    commit({ patches: patches }, 'fixdates', 'Исправлен сдвиг дат импорта сводной таблицы: ' + patches.length + ' записей (+1 день)');
    render(); toast('Даты исправлены: ' + patches.length + ' записей');
  }
  function doRestore(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var o = jparse(fr.result, null), err = KC.validateBackup(o);
      if (err) return toast(err);
      if (!confirm('Заменить текущие данные (' + S.records.length + ' записей) данными из копии (' + o.records.length + ' записей)?')) return;
      S.records = o.records; S.log = o.log || []; S.decisions = o.decisions || [];
      S.meta.materialLocks=KC.mergeMaterialLocks(o.meta?.materialLocks);
      S.meta.salesPlans = KC.mergeSalesPlans(o.meta && o.meta.salesPlans);
      S.meta.ignoredKeys = (o.meta && o.meta.ignoredKeys) || []; S.meta.statements = (o.meta && o.meta.statements) || []; S.meta.projects = (o.meta && o.meta.projects) || {}; S.meta.leads = (o.meta && o.meta.leads) || {}; S.meta.tasks = (o.meta && o.meta.tasks) || {}; S.meta.articles = (o.meta && o.meta.articles) || []; ensureCatalogNow(true);
      S.records.forEach(function (r) { S.meta.dirty[r.id] = 1; });
      addLog('restore', 'Восстановлено из копии от ' + ruDate(o.createdAt) + ' (' + o.records.length + ' записей)'); persist(); render(); toast('Данные восстановлены');
    };
    fr.readAsText(file);
  }
  function doImportSummary(file) {
    var lim = parseInt(($('#importlimit') || {}).value, 10);
    readTable(file, function (ws) {
      var objs = XLSX.utils.sheet_to_json(ws, { raw: true, defval: '', cellDates: true });
      if (lim > 0) objs = objs.slice(0, lim);
      var res = KC.importSummary(objs, S.records);
      if (!res.records.length) return toast('Нечего загружать: пропущено ' + res.skipped + ', дублей ' + res.duplicates);
      if (!confirm('Будет добавлено записей: ' + res.records.length + ', пропущено: ' + res.skipped + ', уже есть: ' + res.duplicates + '. Продолжить?')) return;
      commit({ newRecords: res.records }, 'import', 'Импорт сводной таблицы: добавлено ' + res.records.length + ', пропущено ' + res.skipped + ', уже были ' + res.duplicates);
      var newArts = ensureCatalogNow(); if (newArts) addLog('catalog', 'Из таблицы добавлено статей в справочник: ' + newArts + ' (вид деятельности не определён)'); persist();
      render(); toast('Импортировано записей: ' + res.records.length + (newArts ? '. Новых статей: ' + newArts + ', укажите им вид деятельности в Настройках' : ''));
    });
  }
  // очистка облачной части ТЕСТОВОЙ базы (money_test_*); рабочая база не затрагивается: режим проверяется, имя коллекции строится от режима
  function cloudResetTest(keep) {
    if (S.mode !== 'test') return Promise.reject(new Error('только тестовая база'));
    if (!CFG.firebase) return Promise.resolve();
    if (!Remote.ready || !S.online) return Promise.reject(new Error('нет входа в облако или связи'));
    var fs = Remote.fs;
    return fs.getDocs(col('records')).then(function (snap) {
      var ids = []; snap.forEach(function (d) { var r = d.data(); if (r && r.id) ids.push(r.id); });
      var jobs = [];
      for (var i = 0; i < ids.length; i += 400) {
        (function (chunk) { var b = fs.writeBatch(Remote.db); chunk.forEach(function (id) { b.delete(fs.doc(col('records'), id)); }); jobs.push(b.commit()); })(ids.slice(i, i + 400));
      }
      var bm = fs.writeBatch(Remote.db); ['state', 'decisions', 'log'].forEach(function (n) { bm.delete(fs.doc(col('meta'), n)); }); jobs.push(bm.commit());
      // ссылка скрипта выписок остаётся, список прочитанных файлов очищается
      jobs.push(fs.setDoc(fs.doc(col('meta'), 'settings'), { stmUrl: keep.stmUrl || '', stmUrlAt: keep.stmUrlAt || '', stmFiles: {} }));
      jobs.push(fs.getDocs(fs.query(col('meta'), fs.where('type', '==', 'project-estimate'))).then(function (estimates) {
        var ids = [];
        estimates.forEach(function (doc) { if (doc.id && doc.data().type === 'project-estimate') ids.push(doc.id); });
        var batches = [];
        for (var i = 0; i < ids.length; i += 400) {
          var batch = fs.writeBatch(Remote.db);
          ids.slice(i, i + 400).forEach(function (id) { batch.delete(fs.doc(col('meta'), id)); });
          batches.push(batch.commit());
        }
        return Promise.all(batches);
      }));
      return Promise.all(jobs);
    });
  }
  function resetTest() {
    if (S.mode !== 'test') return;
    if (!confirm('Удалить всю тестовую базу целиком: на этом устройстве и в облаке? Рабочая база не затрагивается.')) return;
    clearTimeout(Remote.timer);
    var keep = { stmUrl: S.meta.stmUrl, stmUrlAt: S.meta.stmUrlAt };
    cloudResetTest(keep).then(function () {
      ['records', 'log', 'decisions', 'meta'].forEach(function (k) { lsDel('kc.test.' + k); });
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var key = localStorage.key(i);
        if (key && key.indexOf('kc.test.estimate.') === 0) lsDel(key);
      }
      projectEstimates.forEach(function (_, key) { if (JSON.parse(key)[0] === 'test') projectEstimates.delete(key); });
      load(); S.meta.stmUrl = keep.stmUrl || ''; S.meta.stmUrlAt = keep.stmUrlAt || ''; persist(true); S.view = 'ops'; render(); toast('Тестовая база сброшена (устройство и облако)');
    }).catch(function (e) {
      toast('Сброс не выполнен: облако не очищено (' + (e && e.message ? e.message : 'ошибка') + '). Данные не тронуты.');
    });
  }

  /* ---------- CRM: задачи ---------- */
  var tkTimer = null;
  function tkFlush() { if (tkTimer) { clearTimeout(tkTimer); tkTimer = null; persist(); } }
  function tkCur() { return S.tcard && S.tcard.id ? S.meta.tasks[S.tcard.id] || null : null; }
  function tkNowOpts() { return { today: KC.today(), nowLocal: KC.nowLocal(), leads: S.meta.leads }; }
  function tkDt(v) { return v ? ruDate(v) + (v.length > 10 ? ' ' + v.slice(11, 16) : '') : ''; }
  function tkAlarmIcon(c) { return c.alarm ? '<span class="tkalarm" role="img" aria-label="Напоминание сработало" title="Напоминание: ' + esc(tkDt(c.remind)) + '">' + svg('bell', 16) + '</span>' : ''; }
  function taskOriginClass(task) {
    if (task.ownerType === 'lead') return ' task-origin-lead';
    if (task.ownerType === 'project') return ' task-origin-project';
    return '';
  }
  function taskOriginBadge(task) {
    var label = task.ownerType === 'lead' ? 'Лид' : task.ownerType === 'project' ? 'Проект' : '';
    return label ? '<span class="task-origin-badge">' + label + '</span>' : '';
  }
  function tkRow(c, showOwner, readOnly) {
    var meta = [taskOriginBadge(c)];
    if (c.status === 'done') meta.push('<span class="pill">выполнена ' + esc(ruDate(c.doneAt)) + '</span>');
    else { meta.push('<span class="pill' + (c.zone === 'none' ? ' warn' : '') + '">' + esc(c.zoneName) + '</span>'); if (c.due) meta.push('<span class="' + (c.late ? 'neg bold' : 'mu') + '">срок ' + esc(ruDate(c.due)) + (c.late ? ' (просрочена)' : '') + '</span>'); }
    if (showOwner && c.owner) meta.push('<span class="mu">' + esc(c.owner) + '</span>');
    var cls = 'op glass tkrow' + taskOriginClass(c) + (c.status === 'done' ? ' tkdone' : '');
    var content = '<div style="flex:1;min-width:0"><div class="t">' + tkPriorityBadge(c) + esc(c.title) + '</div><div class="s tkmeta">' + meta.join(' ') + '</div></div>' + tkAlarmIcon(c);
    if (readOnly) return '<div class="' + cls + '">' + content + '</div>';
    return '<button type="button" class="' + cls + '" data-act="tk-open" data-id="' + esc(c.id) + '">' + content + '</button>';
  }
  function tasksBlock(type, key, readOnly) {
    var r = KC.tasksFor(S.meta.tasks, type, key, tkNowOpts());
    return '<div class="glass" id="tkblock" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="row between wrap gap8"><div class="bold">Задачи · ' + r.open.length + ' открытых' + (r.alarms ? ' ' + tkAlarmIcon({ alarm: true, remind: '' }) : '') + '</div>' + (readOnly ? '' : '<button type="button" class="btn" data-act="tk-new" data-ot="' + esc(type) + '" data-ok="' + esc(key) + '">+ Задача</button>') + '</div>' +
      (r.list.length ? '<div class="list">' + r.list.map(function (c) { return tkRow(c, false, readOnly); }).join('') + '</div>' : '<div class="small mu">Задач нет</div>') + '</div>';
  }
  function tkPriorityBadge(task) {
    return task.priority ? '<span class="pill task-priority-number" aria-label="Приоритет ' + task.priority + '">' + task.priority + '</span>' : '';
  }
  function tkPriorityControls(task, card) {
    if (!task.priority || task.priorityCount < 2) return card;
    return '<div class="task-priority-card">' + card + '<div class="task-priority-controls">' +
      '<button class="iconbtn" data-act="tk-priority" data-id="' + esc(task.id) + '" data-direction="-1" aria-label="Выше · ' + esc(task.title) + '"' +
      (task.priority === 1 ? ' disabled' : '') + '>' + svg('up',16) + '</button>' +
      '<button class="iconbtn" data-act="tk-priority" data-id="' + esc(task.id) + '" data-direction="1" aria-label="Ниже · ' + esc(task.title) + '"' +
      (task.priority === task.priorityCount ? ' disabled' : '') + '>' + svg('down',16) + '</button></div></div>';
  }
  function tkReorder(id, targetId, after) {
    if (!KC.reorderTask(S.meta.tasks,id,targetId,after,KC.nowISO())) return;
    persist();
    render();
  }
  function tkTile(c) {
    var who = c.owner ? '<span class="tiny mu">' + esc(c.owner) + '</span>' : '';
    var due = c.due ? '<span class="tiny ' + (c.late ? 'neg bold' : 'mu') + '">Срок ' + esc(ruDate(c.due)) + (c.late ? ' (просрочена)' : '') + '</span>' : '';
    return '<button type="button" class="kcard glass tktile' + taskOriginClass(c) + '" data-act="tk-open" data-id="' + esc(c.id) + '" data-task="' + esc(c.id) + '"' + (DESK ? ' draggable="true"' : '') + '><span class="row between gap8" style="align-items:flex-start"><span class="kt">' + tkPriorityBadge(c) + esc(c.title) + '</span>' + tkAlarmIcon(c) + '</span>' + taskOriginBadge(c) + who + due + '</button>';
  }
  function tkDrop(id, zone) {
    var t = S.meta.tasks[id]; if (!t || t.status === 'done' || KC.taskZone(zone).id === KC.taskZone(t.zone).id) return;
    S.meta.tasks[id] = KC.taskMoveZone(t, zone, KC.nowISO());
    addLog('task', 'Задача «' + t.title + '»: зона «' + KC.taskZone(t.zone).name + '» → «' + KC.taskZone(zone).name + '»', ''); persist(); render(); toast('Зона: ' + KC.taskZone(zone).name);
  }
  function viewTasks() {
    var m = S.taskMode, Z = KC.TASKS.ZONES;
    var b = KC.tasksBoard(S.meta.tasks, Object.assign(tkNowOpts(), { zone: m === 'board' ? 'all' : S.taskZone, status: m === 'done' ? 'done' : 'open', query: S.taskQuery }));
    var out = '<div class="row between"><div class="row gap8"><div class="h2" style="margin:0">Задачи</div><button type="button" class="iconbtn task-add" data-act="tk-new" data-ot="" data-ok="" aria-label="Новая задача" title="Новая задача">' + svg('plus', 22) + '</button></div><button type="button" class="iconbtn glass" data-act="theme" aria-label="Сменить тему">' + svg(S.theme === 'dark' ? 'sun' : 'moon') + '</button></div>';
    out += '<div class="searchbox">' + svg('search', 18) + '<input id="tq" class="input" type="search" enterkeyhint="search" placeholder="Поиск по задаче, описанию, карточке" value="' + esc(S.taskQuery) + '" autocomplete="off"></div>';
    out += '<div class="wsel" role="group" aria-label="Вид задач">' + [['board', 'Доска', b.openCount], ['list', 'Список', b.openCount], ['done', 'Выполненные', b.doneCount]].map(function (x) { return '<button type="button" class="chip ' + (m === x[0] ? 'on' : '') + '" data-act="tk-mode" data-v="' + x[0] + '">' + x[1] + ' · ' + x[2] + '</button>'; }).join('') + '</div>';
    if (m !== 'board') out += '<div class="wsel" role="group" aria-label="Зона">' + [['all', 'Все']].concat(Z.map(function (z) { return [z.id, z.name]; })).map(function (x) { return '<button type="button" class="chip ' + (S.taskZone === x[0] ? 'on' : '') + '" data-act="tk-zone" data-v="' + x[0] + '">' + esc(x[1]) + (m === 'done' ? '' : ' · ' + b.zoneCounts[x[0]]) + '</button>'; }).join('') + '</div>';
    var body;
    if (m === 'board') {
      body = '<div class="kb" id="kb">' + Z.map(function (z) {
        var cards = b.items.filter(function (c) { return c.zone === z.id; });
        var addLabel = 'Добавить задачу: ' + z.name;
        var add = '<button type="button" class="iconbtn task-add task-add-compact" data-act="tk-new" data-zone="' + esc(z.id) + '" aria-label="' + esc(addLabel) + '" title="' + esc(addLabel) + '">' + svg('plus', 18) + '</button>';
        return '<section class="kcol" aria-label="' + esc(z.name) + '"><div class="kch"><div class="row gap8"><b>' + esc(z.name) + '</b>' + add + '</div><span class="pill">' + cards.length + '</span></div><div class="kst" data-tzone="' + z.id + '">' + (cards.length ? cards.map(function (card) { return tkPriorityControls(card, tkTile(card)); }).join('') : '<div class="kempty">пусто' + (DESK ? ', перетащите сюда' : '') + '</div>') + '</div></section>';
      }).join('') + '</div><div class="tiny mu">' + (DESK ? 'Перетащите задачу выше или ниже в своей зоне, чтобы изменить приоритет. ' : 'Зона меняется в самой задаче. ') + 'Выполненные задачи уходят с доски: они во вкладке «Выполненные» и в карточке проекта или лида с пометой «выполнена». Значок будильника появляется, когда наступило время напоминания, а задача не выполнена.</div>';
    } else {
      body = b.items.length ? '<div class="list">' + b.items.map(function (c) { return tkPriorityControls(c, tkRow(c, true)); }).join('') + '</div>' : '<div class="glass mu" style="padding:18px;text-align:center">' + (m === 'done' ? 'Выполненных задач нет' : 'Открытых задач нет') + '</div>';
    }
    return out + '<div id="tasklist">' + body + '</div>';
  }
  var calendarDay = '';
  function viewCalendar() {
    var today = KC.today(), selected = calendarDay || today, month = KC.monthKey(selected);
    var first = month + '-01', next = KC.shiftMonth(month, 1) + '-01';
    var offset = (new Date(first + 'T12:00:00').getDay() + 6) % 7;
    var events = new Map();
    function add(date, time, task) {
      if (!date || date < first || date >= next) return;
      if (!events.has(date)) events.set(date, []);
      events.get(date).push({ time: time, task: task });
    }
    KC.tasksToList(S.meta.tasks).forEach(function (task) {
      if (task.contactCancelled) return;
      var reminder = (task.remind || '').slice(0, 10);
      if (reminder) add(reminder, task.remind.slice(11, 16), task);
      if (task.due !== reminder) add(task.due, '', task);
    });
    var days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(function (day) {
      return '<span class="mu">' + day + '</span>';
    });
    for (var i = 0; i < offset; i++) days.push('<span></span>');
    for (var date = first; date < next; date = KC.addDays(date, 1)) {
      var count = (events.get(date) || []).length, active = date === selected;
      days.push('<button type="button" class="calendar-date' + (active ? ' on' : '') + '" data-act="calendar-day" data-date="' + date +
        '" aria-pressed="' + active + '"' + (date === today ? ' aria-current="date"' : '') + ' aria-label="' + ruDateFull(date) +
        (count ? ', задач: ' + count : '') + '">' + Number(date.slice(8)) + (count ? '<small>' + count + '</small>' : '') + '</button>');
    }
    var agenda = (events.get(selected) || []).sort(function (a, b) {
      return a.time.localeCompare(b.time) || (a.task.title || '').localeCompare(b.task.title || '', 'ru');
    }).map(function (event) {
      var task = event.task, owner = KC.taskOwnerName(task, S.meta.leads), done = task.status === 'done';
      return '<button type="button" class="glass calendar-task' + taskOriginClass(task) + (done ? ' tkdone' : '') + '" data-act="tk-open" data-id="' + esc(task.id) + '">' +
        '<span class="pill">' + esc(event.time || 'Весь день') + '</span><span class="calendar-task-title"><b>' + esc(task.title || 'Без названия') + '</b>' +
        taskOriginBadge(task) + (owner ? '<small class="mu">' + esc(owner) + '</small>' : '') + '</span>' + (done ? '<span class="small mu">Выполнена</span>' : '') + '</button>';
    });
    var addLabel = 'Добавить задачу на ' + ruDateFull(selected);
    return '<div class="row gap8"><div class="h2" style="margin:0">Календарь</div>' +
      '<button type="button" class="iconbtn task-add" data-act="tk-new" data-due="' + selected + '" aria-label="' + addLabel + '" title="' + addLabel + '">' + svg('plus', 22) + '</button></div>' +
      '<div class="calendar-layout"><section class="glass calendar-month" aria-label="Выбор даты">' +
      '<div class="row between gap8 wrap"><div class="row gap8">' +
      '<button type="button" class="iconbtn" data-act="calendar-month" data-n="-1" aria-label="Предыдущий месяц">' + svg('left') + '</button>' +
      '<b>' + esc(KC.monthLabel(month)) + '</b>' +
      '<button type="button" class="iconbtn" data-act="calendar-month" data-n="1" aria-label="Следующий месяц">' + svg('right') + '</button></div>' +
      '<button type="button" class="chip" data-act="calendar-day" data-date="' + today + '">Сегодня</button></div>' +
      '<div class="calendar-grid">' + days.join('') + '</div></section><section class="calendar-agenda">' +
      '<h2>' + ruDateFull(selected) + '</h2>' + (agenda.length ? agenda.join('') : '<p class="mu">На этот день задач нет</p>') + '</section></div>';
  }

  function tkOwnerSelect(cur) {
    var ps = Object.keys(S.meta.projects).sort(function (a, b) { return a.localeCompare(b, 'ru'); }), ls = KC.leadsToList(S.meta.leads).filter(function (l) { return l.status !== 'won'; }).sort(function (a, b) { return (a.name || '').localeCompare(b.name || '', 'ru'); });
    var opt = function (v, name) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(name) + '</option>'; };
    return '<select class="input" id="tf-owner"><option value="">Без карточки</option>' + (ps.length ? '<optgroup label="Проекты">' + ps.map(function (k) { return opt('p:' + k, k); }).join('') + '</optgroup>' : '') + (ls.length ? '<optgroup label="Лиды">' + ls.map(function (l) { return opt('l:' + l.id, l.name || 'Без названия'); }).join('') + '</optgroup>' : '') + '</select>';
  }
  function tkOwnerVal(t) { return t.ownerType === 'project' ? 'p:' + t.ownerKey : t.ownerType === 'lead' ? 'l:' + t.ownerKey : ''; }
  function tkForm(t, isNew) {
    var Z = KC.TASKS.ZONES, ov = tkOwnerVal(t);
    var ownerOpts = tkOwnerSelect(ov);
    // карточка, которой нет в списках (например, лид уже стал проектом): оставляем выбранное значение
    if (ov && ownerOpts.indexOf('value="' + esc(ov) + '"') < 0) ownerOpts = ownerOpts.replace('</select>', '<option value="' + esc(ov) + '" selected>' + esc(KC.taskOwnerName(t, S.meta.leads) || t.ownerKey) + '</option></select>');
    var f = function (label, inner) { return '<label class="cflabel"><span>' + label + '</span>' + inner + '</label>'; };
    return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:10px">' +
      f('Название задачи', '<input class="input" id="tf-title" value="' + esc(t.title) + '" placeholder="Что нужно сделать" autocomplete="off">') +
      f('Описание', '<textarea class="input" id="tf-desc" rows="3" placeholder="Подробности">' + esc(t.desc) + '</textarea>') +
      f('Зона ответственности', '<select class="input" id="tf-zone">' + Z.map(function (z) { return '<option value="' + z.id + '"' + (z.id === KC.taskZone(t.zone).id ? ' selected' : '') + '>' + esc(z.name) + '</option>'; }).join('') + '</select>') +
      f('Карточка', ownerOpts) +
      f('Срок завершения', '<input class="input" id="tf-due" type="date" value="' + esc(t.due) + '">') +
      f('Напоминание (будильник)', '<input class="input" id="tf-remind" type="datetime-local" value="' + esc(t.remind) + '">') +
      f('Комментарий', '<textarea class="input" id="tf-comment" rows="2" placeholder="Комментарий">' + esc(t.comment) + '</textarea>') +
      (isNew ? '<button type="button" class="btn main" data-act="tk-save">Создать задачу</button>' : '') + '</div>';
  }
  function tkView(t) {
    var c = KC.tasksFor({ x: t }, t.ownerType, t.ownerKey, tkNowOpts()).list[0] || {}, done = t.status === 'done';
    var head = '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px"><div class="row between wrap gap8"><div class="bold" style="font-size:16px">' + (done ? 'Выполнена ' + esc(ruDate(t.doneAt)) : 'Открыта') + '</div>' + tkAlarmIcon(c) + '</div>' +
      (c.late ? '<div class="small neg bold">Срок прошёл: ' + esc(ruDate(t.due)) + '</div>' : '') + '<div class="row gap8 wrap">' + (done ? '<button type="button" class="btn main" data-act="tk-reopen">Вернуть в работу</button>' : '<button type="button" class="btn main" data-act="tk-done">Выполнена</button>') + '</div></div>';
    var hist = (t.hist || []).slice(0, 6).map(function (x) { return '<div class="small"><span class="mu">' + esc(ruDate(x.at)) + '</span> ' + esc(x.t) + '</div>'; }).join('');
    return head + tkForm(t, false) + (hist ? '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:4px"><div class="bold">История</div>' + hist + '</div>' : '');
  }
  function renderTCard() {
    var c = S.tcard, host = $('#tcard');
    if (!c) { if (host) host.remove(); return; }
    if (!host) { host = document.createElement('div'); host.id = 'tcard'; document.body.appendChild(host); }
    var t = c.isNew ? c.draft : tkCur(), title = c.isNew ? 'Новая задача' : t ? (t.title || 'Без названия') : '', body = c.isNew ? tkForm(t, true) : t ? tkView(t) : '';
    var pill = t && !c.isNew ? '<span class="pill ' + (t.status === 'done' ? '' : 'warn') + '">' + (t.status === 'done' ? 'выполнена' : 'открыта') + '</span>' : '<span></span>';
    var prev = host.querySelector('.sheet'), top = prev ? prev.scrollTop : 0;
    host.innerHTML = '<div class="sheet" style="z-index:60"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="tk-close" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px;text-align:center">' + esc(title) + '</div>' + '<div class="row gap8">' + pill + (t && !c.isNew ? editButton('tk-edit', 'Редактировать задачу') : '') + '</div></div>' + body + '</div></div>';
    if (prev) host.querySelector('.sheet').scrollTop = top;
  }
  function tkRefresh() { renderTCard(); if (S.pcard) renderPCard(); if (S.lcard) renderLCard(); if (S.view === 'tasks' || S.view === 'calendar') render(); }
  function tkInput(k, el) {
    var c = S.tcard; if (!c) return;
    if (c.isNew) { c.draft = KC.taskSet(c.draft, k, el.value, c.draft.updatedAt); return; }
    var t = tkCur(); if (!t) return;
    S.meta.tasks[t.id] = KC.taskSet(t, k, el.value, KC.nowISO());
    if (tkTimer) clearTimeout(tkTimer); tkTimer = setTimeout(function () { tkTimer = null; persist(); }, 400);
  }
  function tkOwnerChange(el) {
    var c = S.tcard, v = el.value, type = v.indexOf('p:') === 0 ? 'project' : v.indexOf('l:') === 0 ? 'lead' : '', key = v.slice(2);
    if (!c) return;
    if (c.isNew) { c.draft = KC.taskSetOwner(c.draft, type, key, c.draft.updatedAt); return; }
    var t = tkCur(); if (!t) return;
    S.meta.tasks[t.id] = KC.taskSetOwner(t, type, key, KC.nowISO()); persist(); tkRefresh();
  }
  function tkAction(a, t) {
    var c = S.tcard, now = KC.nowISO();
    if (a === 'tk-priority') {
      var taskId = t.getAttribute('data-id'), task = S.meta.tasks[taskId];
      if (!task) return;
      var rows = KC.taskPriorityLists(S.meta.tasks).get(KC.taskZone(task.zone).id) || [];
      var index = rows.findIndex(function (item) { return item.id === taskId; });
      var direction = Number(t.getAttribute('data-direction')), target = rows[index + direction];
      if (target) tkReorder(taskId,target.id,direction > 0);
      return;
    }
    if (a === 'tk-zone') { S.taskZone = t.getAttribute('data-v'); return render(); }
    if (a === 'tk-mode') { S.taskMode = t.getAttribute('data-v'); return render(); }
    if (a === 'tk-new') {
      var draft = KC.newTask('', {
        zone: t.getAttribute('data-zone'),
        ownerType: t.getAttribute('data-ot'),
        ownerKey: t.getAttribute('data-ok'),
        due: t.getAttribute('data-due')
      }, now);
      S.tcard = { id: null, isNew: true, draft: draft };
      return renderTCard();
    }
    if (a === 'tk-open') { S.tcard = { id: t.getAttribute('data-id') }; return renderTCard(); }
    if (a === 'tk-close') { tkFlush(); S.tcard = null; renderTCard(); if (S.pcard) renderPCard(); if (S.lcard) renderLCard(); if (S.view === 'tasks' || S.view === 'calendar') render(); return; }
    if (!c) return;
    if (a === 'tk-edit') { $('#tf-title').focus(); return; }
    if (a === 'tk-save') {
      var d = c.draft; if (!String(d.title || '').trim()) return toast('Введите название задачи');
      var nt = KC.newTask(d.title, { desc: d.desc, zone: d.zone, due: d.due, remind: d.remind, comment: d.comment, ownerType: d.ownerType, ownerKey: d.ownerKey }, now);
      S.meta.tasks[nt.id] = nt; addLog('task', 'Новая задача «' + nt.title + '»', ''); persist();
      S.tcard = { id: nt.id }; tkRefresh(); return toast('Задача создана');
    }
    var cur = tkCur(); if (!cur) return;
    if (a === 'tk-done') { S.meta.tasks[cur.id] = KC.taskDone(cur, now); addLog('task', 'Задача «' + cur.title + '» выполнена', ''); persist(); tkRefresh(); return toast('Задача выполнена'); }
    if (a === 'tk-reopen') { S.meta.tasks[cur.id] = KC.taskReopen(cur, now); addLog('task', 'Задача «' + cur.title + '» возвращена в работу', ''); persist(); tkRefresh(); return toast('Возвращена в работу'); }
  }
  // раз в минуту: если у какой-то задачи наступило время напоминания, обновляем экран (но не во время ввода)
  var tkSig = '';
  function tkAlarmSig() { var ids = []; Object.keys(S.meta.tasks || {}).forEach(function (id) { if (KC.taskAlarm(S.meta.tasks[id], KC.nowLocal())) ids.push(id); }); return ids.sort().join(','); }
  function tkAlarmTick() {
    var sig = tkAlarmSig(); if (sig === tkSig) return; tkSig = sig;
    var ae = document.activeElement; if (S.form || S.modal || S.tcard || (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;
    render();
  }

  /* ---------- разовый перенос из дашборда заказов ---------- */
  function dimpPlan() { var d = S.dimp; return KC.dashPlan(d.data, S.meta.projects, S.records, S.meta.tasks, d.over); }
  function renderDImp() {
    var d = S.dimp, host = $('#dimp');
    if (!d) { if (host) host.remove(); return; }
    if (!host) { host = document.createElement('div'); host.id = 'dimp'; document.body.appendChild(host); }
    var plan = dimpPlan(), t = plan.totals, g = function (x) { return '<div class="glass" style="padding:12px 14px;display:flex;flex-direction:column;gap:4px">' + x + '</div>'; };
    var sum = g('<div class="bold">Итог сверки</div>' +
      frow('Проектов в файле', t.projects, '', false) + frow('Склеено с вашими названиями', t.merge, '', false) + frow('Новых карточек', t.create, '', false) +
      frow('Задач новых (выполнено / открыто)', t.tasksNew + ' (' + t.done + ' / ' + t.open + ')', '', false) + (t.tasksSkip ? frow('Задач уже было внесено ранее', t.tasksSkip, '', false) : '') +
      frow('Проектов без дат', t.noDates, '', false) + frow('Проектов с замечаниями', t.withNotes, t.withNotes ? 'neg' : '', false));
    var rows = plan.items.map(function (it) {
      var label = it.action === 'merge' ? '<span class="pill">склеен с «' + esc(it.target) + '»' + (it.again ? ', перенесён ранее' : it.hasCard ? '' : ', карточки не было') + '</span>' : '<span class="pill warn">новая карточка</span>';
      var dates = [it.f.start ? 'начало ' + ruDate(it.f.start) : '', it.f.workDays ? it.f.workDays + ' раб. дн.' : '', it.f.due ? 'сдача ' + ruDate(it.f.due) : ''].filter(Boolean).join(', ');
      var opts = it.action === 'merge' ? (d.over.hasOwnProperty(it.i) ? [it.target] : []) : it.similar;
      var sel = opts.length ? '<label class="cflabel"><span>' + (it.action === 'merge' ? 'Решение' : 'Похоже на существующие, проверьте') + '</span><select class="input" id="dimp-sel-' + it.i + '"><option value="">Создать новую карточку</option>' + opts.map(function (n) { return '<option value="' + esc(n) + '"' + (it.target === n ? ' selected' : '') + '>Склеить с «' + esc(n) + '»</option>'; }).join('') + '</select></label>' : '';
      return g('<div class="row between wrap gap8"><div class="bold">' + esc(it.name) + '</div>' + label + '</div><div class="small mu">Стадия: ' + esc(KC.crmStageInfo(it.stage).name) + (dates ? ' · ' + esc(dates) : ' · дат нет') + ' · задач: ' + it.tasks.length + '</div>' + it.notes.map(function (n) { return '<div class="small neg">' + esc(n) + '</div>'; }).join('') + sel);
    }).join('');
    var prev = host.querySelector('.sheet'), top = prev ? prev.scrollTop : 0;
    host.innerHTML = '<div class="sheet" style="z-index:70"><div class="inner"><div class="row between"><button type="button" class="iconbtn" data-act="dimp-cancel" aria-label="Закрыть">' + svg('close', 22) + '</button><div class="bold" style="font-size:17px;text-align:center">Перенос из дашборда</div><span></span></div>' +
      '<div class="banner warn">Перед внесением сделайте копию JSON. Данные пока не внесены.</div>' + sum + '<div class="row gap8 wrap"><button type="button" class="btn main" data-act="dimp-do">Внести</button><button type="button" class="btn" data-act="dimp-cancel">Отмена</button></div>' + rows + '</div></div>';
    if (prev) host.querySelector('.sheet').scrollTop = top;
  }
  function openDImp(file) {
    var fr = new FileReader();
    fr.onload = function () {
      var data = jparse(fr.result, null), list = KC.dashList ? KC.dashList(data) : [];
      if (!list.length) return toast('В файле нет проектов дашборда');
      S.dimp = { data: data, over: {} }; renderDImp();
    };
    fr.readAsText(file);
  }
  function dimpAction(a) {
    if (a === 'dimp-cancel') { S.dimp = null; return renderDImp(); }
    if (a === 'dimp-do') {
      var plan = dimpPlan(), res = KC.dashApply(plan, S.meta.projects, S.meta.tasks, KC.nowISO()), t = plan.totals;
      S.meta.projects = res.projects; S.meta.tasks = res.tasks;
      addLog('import', 'Перенос из дашборда заказов: проектов ' + t.projects + ' (склеено ' + t.merge + ', новых ' + t.create + '), задач ' + t.tasksNew, '');
      persist(); S.dimp = null; renderDImp(); render(); toast('Перенесено: проектов ' + t.projects + ', задач ' + t.tasksNew);
    }
  }

  /* ---------- каталог поставщиков ---------- */
  var Catalog = null;
  var catalogKinds = { hardware: 'Фурнитура', panel: 'Плитные материалы' };
  function catalogState() {
    var uid = Remote.user && Remote.user.uid;
    if (!Catalog || Catalog.mode !== S.mode || Catalog.uid !== uid) {
      Catalog = { mode: S.mode, uid: uid, items: null, query: '', kind: '', supplier: '', page: 0 };
    }
    return Catalog;
  }
  function catalogRefresh(state) {
    if (Catalog !== state || S.view !== 'catalog' || !Remote.ready) return;
    var input = $('#catalog-query'), focused = input && document.activeElement === input;
    render(true);
    if (focused && $('#catalog-query')) {
      var replacement = $('#catalog-query');
      replacement.focus({ preventScroll: true });
      replacement.setSelectionRange(input.selectionStart, input.selectionEnd);
    }
  }
  function requestCatalogSearch(state, query) {
    clearTimeout(state.searchTimer);
    if (!KC.catalogKey(query) || state.items || state.loading || !Remote.ready) return;
    var fromCatalog = S.view === 'catalog';
    state.searchTimer = setTimeout(function () {
      var draft = S.pcard && S.pcard.step === 'estimate' && S.pcard.estimateDraft;
      var query = fromCatalog ? S.view === 'catalog' && state.query : draft && draft.catalogQuery;
      if (Catalog === state && Remote.ready && KC.catalogKey(query || '') && !state.items && !state.loading) {
        catalogLoad(state);
        if (S.view === 'catalog') $('#catalog-results').innerHTML = catalogResults(state);
        renderEstimateCatalogSuggestions();
      }
    }, 250);
  }
  async function catalogLoad(state) {
    state.loading = true;
    state.error = '';
    try {
      var snap = await Remote.fs.getDocsFromServer(col('catalog'));
      state.items = new Map(snap.docs.map(function (doc) { return [doc.id, doc.data()]; }));
    } catch (error) {
      state.error = 'Не удалось прочитать каталог из Firestore. Проверьте подключение и доступ.';
    } finally {
      state.loading = false;
      if (Catalog === state && catalogState() === state) renderEstimateCatalogSuggestions();
      catalogRefresh(state);
    }
  }
  function catalogOptions(entries, selected) {
    return entries.map(function (entry) {
      return '<option value="' + esc(entry[0]) + '"' + (String(entry[0]) === String(selected) ? ' selected' : '') + '>' + esc(entry[1]) + '</option>';
    }).join('');
  }
  function catalogField(id, label, content) {
    return '<label>' + label + content.replace(/^<(input|select)/, '<$1 id="' + id + '"') + '</label>';
  }
  function catalogFavoriteTitle(favorite) {
    return favorite ? 'Убрать из избранного' : 'Отметить как проверенный товар';
  }
  function catalogFavoriteHtml(item, id) {
    var favorite = item.favorite === true, symbol = favorite ? '★' : '☆';
    if (teamOwner()) return '<button type="button" class="iconbtn catalog-favorite" data-act="catalog-favorite" data-id="' + esc(id) +
      '" aria-pressed="' + favorite + '" aria-label="Избранное: ' + esc(item.name) + '" title="' + catalogFavoriteTitle(favorite) + '">' + symbol + '</button>';
    var label = favorite ? 'Проверенный товар' : 'Товар без отметки «Избранное»';
    return '<span class="iconbtn catalog-favorite' + (favorite ? ' on' : '') + '" role="img" aria-label="' + label + '" title="' + label + '">' + symbol + '</span>';
  }
  function catalogItemHtml(item, id) {
    var star = id == null ? '' : catalogFavoriteHtml(item, id);
    return '<div class="catalog-item"><div><strong>' + esc(item.name) + '</strong><div class="small mu">' +
      [item.article, item.size, item.structure, item.supplier, item.date].filter(Boolean).map(esc).join(' · ') +
      '</div></div><div class="catalog-price">' + esc(new Intl.NumberFormat('ru-RU', { style: 'currency', currency: item.currency }).format(item.price / 100)) + ' / ' + esc(item.unit) + '</div>' + star + '</div>';
  }
  function catalogResults(state) {
    var query = KC.catalogKey(state.query);
    if (state.loading) return '<p role="status">Загружаем каталог…</p>';
    if (!state.items) return '<p class="mu">Введите название или артикул для поиска.</p>';
    var items = Array.from(state.items.entries()).filter(function (entry) {
      var item = entry[1];
      return (!state.kind || state.kind === item.kind) && (!state.supplier || state.supplier === item.supplier) &&
        KC.catalogKey([item.name, item.article, item.size, item.structure].join(' ')).includes(query);
    }).sort(function (a, b) { return a[1].name.localeCompare(b[1].name, 'ru'); });
    var limit = 50;
    state.page = Math.min(state.page, Math.max(0, Math.ceil(items.length / limit) - 1));
    var offset = state.page * limit;
    if (!items.length) return '<p class="mu">' + (state.items.size ? 'Позиции не найдены.' : 'Добавьте первый прайс поставщика.') + '</p>';
    return '<p class="small mu">' + (offset + 1) + '–' + Math.min(offset + limit, items.length) + ' из ' + items.length + '</p>' +
      items.slice(offset, offset + limit).map(function (entry) { return catalogItemHtml(entry[1], entry[0]); }).join('') +
      '<div class="catalog-pagination"><button type="button" class="btn" data-act="catalog-prev"' + (!offset ? ' disabled' : '') +
      '>Назад</button><button type="button" class="btn" data-act="catalog-next"' + (offset + limit >= items.length ? ' disabled' : '') + '>Далее</button></div>';
  }
  function catalogHeaders(draft) {
    var rows = draft.table.slice(draft.header - 1, draft.header - 1 + draft.depth);
    var width = Math.max(0, ...rows.map(function (row) { return row.length; }));
    return Array.from({ length: width }, function (_, index) {
      var label = rows.map(function (row) { return row[index]; }).filter(Boolean).join(' / ');
      return { index: index, label: XLSX.utils.encode_col(index) + (label ? ' · ' + label : '') };
    });
  }
  function catalogGuess(draft) {
    var headers = catalogHeaders(draft);
    function find(pattern) {
      var match = headers.find(function (column) { return pattern.test(column.label); });
      return match ? String(match.index) : '';
    }
    draft.name = find(/наименование|номенклатура/i);
    draft.article = find(/артикул|· код$/i);
    draft.structure = find(/структура/i);
    draft.size = find(/размер|габарит/i);
    draft.price = find(/· опт$|цена|стоимость/i);
    draft.variant = '';
    draft.extra = [];
  }
  function catalogReadSheet(draft) {
    var sheet = draft.book.Sheets[draft.sheet];
    // Листы с форматированием до конца Excel могут объявлять миллион строк.
    var cells = Object.keys(sheet).filter(function (key) { return key[0] !== '!' && sheet[key].v != null && sheet[key].v !== ''; });
    var bounds = cells.reduce(function (range, key) {
      var cell = XLSX.utils.decode_cell(key);
      range.e.r = Math.max(range.e.r, cell.r);
      range.e.c = Math.max(range.e.c, cell.c);
      return range;
    }, { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } });
    if ((bounds.e.r + 1) * (bounds.e.c + 1) > 2000000) throw new Error('Слишком большой лист. Сохраните область прайса отдельным листом.');
    var raw = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: true, range: bounds });
    draft.table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, blankrows: true, range: bounds });
    draft.raw = raw;
    var found = draft.table.slice(0, 40).findIndex(function (row) {
      var names = KC.catalogKey(row.join(' '));
      return /наименование|номенклатура/.test(names) && /артикул|код|структура|опт|стоимость/.test(names);
    });
    draft.header = found < 0 ? 1 : found + 1;
    draft.depth = 1;
    catalogGuess(draft);
  }
  function catalogTemplateKey(state, supplier) {
    return 'kc.catalog.columns.' + state.uid + '.' + state.mode + '.' + KC.catalogKey(supplier);
  }
  function catalogRestoreTemplate(state, draft) {
    var template = jparse(lsGet(catalogTemplateKey(state, draft.supplier)), null);
    if (!template || template.sheet !== draft.sheet || template.header > draft.table.length) return;
    var probe = Object.assign({}, draft, { header: template.header, depth: template.depth });
    if (JSON.stringify(catalogHeaders(probe)) !== template.signature) return false;
    Object.assign(draft, template.mapping, { header: template.header, depth: template.depth });
    return true;
  }
  async function catalogOpenFile(file) {
    var state = catalogState();
    if (!file || state.busy || !teamOwner() || !state.items) return;
    if (!window.XLSX) return toast('Библиотека Excel не загрузилась.');
    state.busy = 'Читаем Excel…';
    catalogRefresh(state);
    try {
      if (!/\.xlsx?$/i.test(file.name)) throw new Error('Выберите файл .xls или .xlsx.');
      var book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      var draft = { book: book, sheet: book.SheetNames[0], supplier: '', kind: 'hardware', currency: 'RUB', unit: 'шт.', date: '', error: '' };
      catalogReadSheet(draft);
      state.draft = draft;
    } catch (error) {
      toast(error.message || 'Не удалось прочитать Excel.');
    } finally {
      state.busy = '';
      catalogRefresh(state);
    }
  }
  function catalogEditor(state) {
    var draft = state.draft;
    var cols = [['', 'Выберите колонку']].concat(catalogHeaders(draft).map(function (column) { return [column.index, column.label]; }));
    function select(key, label, options) {
      return catalogField('catalog-' + key, label, '<select>' + catalogOptions(options, draft[key]) + '</select>');
    }
    function input(key, label, type, attrs) {
      return catalogField('catalog-' + key, label, '<input type="' + type + '" value="' + esc(draft[key]) + '"' + (attrs || '') + '>');
    }
    var extra = draft.extra.map(function (price, index) {
      return '<label>Колонка цены<select data-catalog-extra="' + index + '" data-field="index">' + catalogOptions(cols, price.index) +
        '</select></label><label>Размер / вариант<input data-catalog-extra="' + index + '" data-field="variant" value="' + esc(price.variant) + '"></label>';
    }).join('');
    return '<section class="glass catalog-box"><h2>Импорт прайса</h2><fieldset' + (state.busy ? ' disabled' : '') + '><div class="catalog-fields">' +
      input('supplier', 'Поставщик', 'text', ' maxlength="120"') + select('kind', 'Раздел', Object.entries(catalogKinds)) +
      input('date', 'Дата актуальности', 'date') + select('currency', 'Валюта цены', [['RUB', 'RUB'], ['EUR', 'EUR'], ['USD', 'USD'], ['CNY', 'CNY']]) +
      input('unit', 'Единица цены (например, шт., лист, м²)', 'text', ' maxlength="40"') + select('sheet', 'Лист', draft.book.SheetNames.map(function (s) { return [s, s]; })) +
      input('header', 'Первая строка заголовка', 'number', ' min="1"') + input('depth', 'Количество строк заголовка', 'number', ' min="1" max="4"') +
      select('name', 'Название', cols) + select('article', 'Артикул', cols) + select('structure', 'Структура', cols) + select('size', 'Размер из строки', cols) +
      select('price', 'Колонка цены', cols) + input('variant', 'Размер / вариант для этой цены', 'text') + extra +
      '</div><div class="catalog-pagination"><button type="button" class="btn" data-act="catalog-extra">Ещё колонка цены</button>' +
      (draft.extra.length ? '<button type="button" class="btn" data-act="catalog-remove-extra">Убрать последнюю</button>' : '') +
      '<button type="button" class="btn" data-act="catalog-template">Применить сохранённую схему</button>' +
      '<button type="button" class="btn main" data-act="catalog-plan">Проверить позиции</button>' +
      '<button type="button" class="btn" data-act="catalog-cancel">Закрыть импорт</button></div></fieldset>' +
      (draft.error ? '<p role="alert">' + esc(draft.error) + '</p>' : '') + '</section>';
  }
  function catalogDraftChange(input) {
    var state = catalogState(), draft = state.draft;
    if (!draft || state.busy) return;
    state.plan = null;
    draft.error = '';
    if (input.hasAttribute('data-catalog-extra')) {
      draft.extra[+input.dataset.catalogExtra][input.dataset.field] = input.value;
    } else {
      var key = input.id.slice(8);
      if (key === 'header' || key === 'depth') {
        draft[key] = Math.max(1, Math.min(Number(input.value) || 1, key === 'depth' ? 4 : draft.table.length));
        catalogGuess(draft);
      } else if (key === 'sheet') {
        var next = Object.assign({}, draft, { sheet: input.value });
        try { catalogReadSheet(next); state.draft = next; catalogRestoreTemplate(state, next); }
        catch (error) { draft.error = error.message; }
      } else {
        draft[key] = input.value;
      }
    }
    if (['catalog-header', 'catalog-depth', 'catalog-sheet'].includes(input.id)) catalogRefresh(state);
    else { var preview = $('#catalog-preview'); if (preview) preview.remove(); }
  }
  async function catalogPlan(state) {
    var draft = state.draft;
    draft.error = '';
    state.plan = null;
    var prices = [{ index: draft.price, variant: draft.variant }].concat(draft.extra);
    var variants = new Set(prices.map(function (price) { return KC.catalogKey(price.variant); }));
    if (!draft.supplier.trim() || !draft.date || !KC.validDate(draft.date) || !draft.unit.trim() || draft.name === '' ||
        prices.some(function (price) { return price.index === '' || price.index === draft.name; }) ||
        (prices.length > 1 && (variants.has('') || variants.size !== prices.length || new Set(prices.map(function (price) { return price.index; })).size !== prices.length))) {
      draft.error = 'Укажите поставщика, дату, единицу, название и цену. Для нескольких цен выберите разные колонки и укажите разные размеры или варианты.';
      return catalogRefresh(state);
    }
    state.busy = 'Проверяем позиции…';
    catalogRefresh(state);
    try {
      var options = Object.assign({}, draft, { header: draft.header - 1, headerDepth: draft.depth,
        supplier: draft.supplier.trim(), unit: draft.unit.trim(), prices: prices });
      var table = draft.table.map(function (row, index) {
        var copy = row.slice();
        prices.forEach(function (price) {
          var value = (draft.raw[index] || [])[price.index];
          if (typeof value === 'number') copy[price.index] = value;
        });
        return copy;
      });
      var parsed = KC.catalogRows(table, options), added = 0, updated = 0, same = 0;
      var changes = await Promise.all(Array.from(parsed.rows, async function (entry) {
        var digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(entry[0]));
        var id = Array.from(new Uint8Array(digest), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        var item = entry[1], before = state.items ? state.items.get(id) :
          (await Remote.fs.getDocFromServer(Remote.fs.doc(col('catalog'), id))).data();
        if (before && before.date > item.date) {
          parsed.issues.push('Более свежая цена уже сохранена: ' + item.name);
          return null;
        }
        if (before && Object.keys(item).every(function (key) { return item[key] === before[key]; })) { same++; return null; }
        if (before) updated++; else added++;
        return { id: id, before: before, item: item };
      }));
      state.plan = { changes: changes.filter(Boolean), issues: parsed.issues, added: added, updated: updated, same: same };
    } catch (error) {
      draft.error = 'Не удалось подготовить импорт.';
    } finally {
      state.busy = '';
      catalogRefresh(state);
    }
  }
  function catalogPreview(plan) {
    return '<section id="catalog-preview" class="glass catalog-box"><h2>Проверка импорта</h2><p>Новых: ' + plan.added +
      ' · Обновляемых: ' + plan.updated + ' · Без изменений: ' + plan.same + ' · Замечаний: ' + plan.issues.length + '</p>' +
      plan.changes.slice(0, 8).map(function (change) { return catalogItemHtml(change.item); }).join('') +
      (plan.issues.length ? '<details><summary>Пропущенные строки</summary><ul>' + plan.issues.map(function (issue) { return '<li>' + esc(issue) + '</li>'; }).join('') + '</ul></details>' : '') +
      (plan.changes.length ? '<button type="button" class="btn main" data-act="catalog-save">Сохранить ' + plan.changes.length + ' позиций</button>' : '') + '</section>';
  }
  async function catalogSave(state) {
    var plan = state.plan, draft = state.draft;
    if (!teamOwner() || !plan || !plan.changes.length) return;
    state.plan = null;
    state.busy = 'Сохраняем позиции…';
    catalogRefresh(state);
    var fs = Remote.fs, collection = col('catalog'), saved = 0;
    try {
      for (var offset = 0; offset < plan.changes.length; offset += 100) {
        if (Catalog !== state || !teamOwner() || S.mode !== state.mode) throw new Error('Доступ или база изменились.');
        var chunk = plan.changes.slice(offset, offset + 100);
        var savedItems = await fs.runTransaction(Remote.db, async function (transaction) {
          var refs = chunk.map(function (change) { return fs.doc(collection, change.id); });
          var snapshots = await Promise.all(refs.map(function (ref) { return transaction.get(ref); }));
          return chunk.map(function (change, index) {
            var current = snapshots[index].data();
            var before = change.before;
            if (!!current !== !!before || (current && Object.keys(change.item).some(function (key) { return current[key] !== before[key]; }))) {
              throw new Error('Каталог обновился. Обновите список и повторите проверку.');
            }
            var item = Object.assign({}, current, change.item);
            transaction.set(refs[index], item);
            return item;
          });
        });
        if (state.items) chunk.forEach(function (change, index) { state.items.set(change.id, savedItems[index]); });
        saved += chunk.length;
        state.busy = 'Сохранено ' + saved + ' из ' + plan.changes.length + '…';
        catalogRefresh(state);
      }
      var mapping = {};
      ['name', 'article', 'structure', 'size', 'price', 'variant', 'extra', 'kind', 'currency', 'unit'].forEach(function (key) { mapping[key] = draft[key]; });
      lsSet(catalogTemplateKey(state, draft.supplier), JSON.stringify({ sheet: draft.sheet, header: draft.header,
        depth: draft.depth, signature: JSON.stringify(catalogHeaders(draft)), mapping: mapping }));
      state.draft = null;
      toast('Сохранено позиций: ' + saved);
    } catch (error) {
      draft.error = 'Сохранено ' + saved + ' из ' + plan.changes.length + '. ' + error.message;
    } finally {
      state.busy = '';
      catalogRefresh(state);
    }
  }
  function exportCatalog(state) {
    if (!state.items || !state.items.size) return;
    var rows = [['Наименование', 'Артикул', 'Поставщик', 'Раздел', 'Размер / вариант', 'Структура', 'Ед. изм.', 'Цена', 'Валюта', 'Дата прайса', 'Избранное']];
    Array.from(state.items.values()).sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); }).forEach(function (item) {
      rows.push([item.name, item.article, item.supplier, catalogKinds[item.kind] || item.kind, item.size, item.structure,
        item.unit, Number.isFinite(item.price) ? item.price / 100 : '', item.currency, item.date, item.favorite === true ? 'Да' : '']);
    });
    return exportExcel('Каталог поставщиков', [{ name: 'Каталог', rows: rows }]);
  }
  function viewCatalog() {
    var state = catalogState();
    var html = '<h1 data-catalog-page>Каталог</h1>';
    if (!Remote.ready) return html + '<p class="mu">Для каталога требуется подключение к Firestore.</p>';
    if (state.items) html += '<div class="row gap8 wrap"><button type="button" class="btn" data-act="catalog-refresh"' + (state.busy || state.loading ? ' disabled' : '') + '>Обновить список</button>' +
      (state.items.size ? '<button type="button" class="btn" data-act="catalog-export">Скачать в Excel</button>' : '') + '</div>';
    if (state.error) html += '<p role="alert">' + esc(state.error) + '</p>';
    if (teamOwner() && !state.draft) {
      html += '<label class="catalog-upload">Загрузить прайс <input id="catalog-file" type="file" accept=".xls,.xlsx"' + (state.busy ? ' disabled' : '') + '></label>';
    }
    if (state.busy) html += '<p role="status">' + esc(state.busy) + '</p>';
    if (state.draft) html += catalogEditor(state);
    if (state.plan) html += catalogPreview(state.plan);
    var suppliers = Array.from(new Set(Array.from(state.items ? state.items.values() : [], function (item) { return item.supplier; }))).sort();
    return html + '<section class="glass catalog-box"><div class="catalog-fields">' +
      catalogField('catalog-query', 'Поиск по названию или артикулу', '<input type="search" value="' + esc(state.query) + '">') +
      catalogField('catalog-filter-kind', 'Раздел', '<select>' + catalogOptions([['', 'Все разделы']].concat(Object.entries(catalogKinds)), state.kind) + '</select>') +
      catalogField('catalog-filter-supplier', 'Поставщик', '<select>' + catalogOptions([['', 'Все поставщики']].concat(suppliers.map(function (s) { return [s, s]; })), state.supplier) + '</select>') +
      '</div><div id="catalog-results">' + catalogResults(state) + '</div></section>';
  }
  async function setCatalogFavorite(state, button) {
    var id = button.getAttribute('data-id'), item = state.items && state.items.get(id);
    if (!item || !teamOwner() || button.disabled) return;
    var favorite = item.favorite !== true;
    button.disabled = true;
    try {
      var fs = Remote.fs;
      await fs.updateDoc(fs.doc(col('catalog'), id), { favorite: favorite });
      var current = state.items.get(id);
      if (current) state.items.set(id, Object.assign({}, current, { favorite: favorite }));
      if (Catalog === state && Remote.ready) {
        document.querySelectorAll('[data-act="catalog-favorite"]').forEach(function (control) {
          if (control.getAttribute('data-id') !== id) return;
          control.setAttribute('aria-pressed', String(favorite));
          control.title = catalogFavoriteTitle(favorite);
          control.textContent = favorite ? '★' : '☆';
        });
      }
    } catch (error) {
      toast('Не удалось сохранить отметку «Избранное».');
    } finally {
      button.disabled = false;
    }
  }
  function catalogAction(action, button) {
    var state = catalogState();
    if (action === 'catalog-export') return exportCatalog(state);
    if (state.busy || state.loading) return;
    if (action === 'catalog-favorite') return setCatalogFavorite(state, button);
    if (action === 'catalog-refresh') { state.plan = null; catalogLoad(state); return catalogRefresh(state); }
    if (action === 'catalog-prev' || action === 'catalog-next') {
      state.page += action === 'catalog-next' ? 1 : -1;
      $('#catalog-results').innerHTML = catalogResults(state);
      return;
    }
    if (!state.draft || !teamOwner()) return;
    if (action === 'catalog-save') return catalogSave(state);
    if (action === 'catalog-plan') return catalogPlan(state);
    if (action === 'catalog-template') {
      if (!catalogRestoreTemplate(state, state.draft)) return toast('Для этого поставщика и листа нет подходящей схемы.');
      state.plan = null;
      return catalogRefresh(state);
    }
    state.plan = null;
    if (action === 'catalog-extra') state.draft.extra.push({ index: '', variant: '' });
    if (action === 'catalog-remove-extra') state.draft.extra.pop();
    if (action === 'catalog-cancel') state.draft = null;
    catalogRefresh(state);
  }

  /* PAYMENTS */
  /* MANAGEMENT_UI */
  function emptyReportSettings() {return {names:{},locks:{},years:{},reviewed:{},management:{}};}
  var reportSettings=emptyReportSettings(), reportWatch=null;
  var report={year:'2026',period:'all',page:0,workspace:'editor',tab:'rules',filter:'all',query:'',lockNames:new Set(),matchProject:'',kind:'expense',article:'',error:'',notice:'',busy:false};
  function canUseReports() {return !CFG.firebase || teamOwner()&&Remote.ready;}
  function reportRef() {return Remote.fs.doc(Remote.db,'kubcrafter_report_settings',S.mode);}
  function normalizeReports(value) {return Object.assign(emptyReportSettings(),value||{});}
  // The shared settings contain only a pointer. The immutable snapshot stays in the owner-only journal.
  async function privateSettings(data,read) {
    const settings=normalizeReports(data), id=settings.years['management:v1'];
    settings.management={};
    if(id&&canUseReports()){
      const snap=await read(Remote.fs.doc(reportJournalRef(),id));
      const snapshot=snap.data()?.config.find(c=>c.section==='management'&&c.snapshot)?.snapshot;
      if(!snapshot)throw new Error('Нет доступа к настройкам управленческого учёта.');
      settings.management=JSON.parse(snapshot);
    }
    return settings;
  }
  function publicSettings(settings){
    const {management,...common}=settings;
    return common;
  }
  var settingsGeneration=0;
  function watchReports() {
    settingsGeneration++;
    if (reportWatch) reportWatch();
    reportWatch=null;
    var mode=S.mode;
    reportSettings=normalizeReports(jparse(lsGet(pref()+'report_rules'),{}));
    if (CFG.firebase) reportSettings.management={};
    if (!CFG.firebase || !Remote.ready) return;
    var user=Remote.user;
    reportWatch=Remote.fs.onSnapshot(reportRef(),async function (snap) {
      if (mode!==S.mode || user!==Remote.user || snap.metadata.fromCache) return;
      const generation=++settingsGeneration;
      try {
        const fresh=await privateSettings(snap.data(),ref=>Remote.fs.getDocFromServer(ref));
        if(generation!==settingsGeneration||mode!==S.mode||user!==Remote.user)return;
        reportSettings=fresh;
      }catch(e){report.error='Не удалось загрузить настройки учёта.';if(['reports','payroll'].includes(S.view))render();return;}
      lsSet(pref()+'report_rules',JSON.stringify(CFG.firebase?publicSettings(reportSettings):reportSettings));idbFlush();
      if (['reports','projects','payroll','payments'].includes(S.view) && !document.activeElement?.matches('#main input,#main select')) render();
    },function () {
      report.error='Не удалось загрузить правила отчёта из Firestore.';
      if (['reports','payroll'].includes(S.view)) render();
    });
  }
  function reportDraftKey() {return pref()+'report_draft.'+(Remote.user?.uid||'local');}
  function reportDraft() {return jparse(lsGet(reportDraftKey()),{items:[],groups:[]});}
  function storeReportDraft(value) {
    if (!lsSet(reportDraftKey(),JSON.stringify(value))) throw new Error('Не удалось сохранить черновик на устройстве.');
    idbFlush();
  }
  function stageReportItem(item) {stageReportItems([item]);}
  function stageReportItems(items) {
    var draft=reportDraft();
    for (const item of items) {
      if (item.kind==='management') draft.items=draft.items.filter(i=>i.kind!=='management'||i.field!==item.field);
      if (item.kind==='fill') draft.items=draft.items.filter(previous=>previous.kind!=='fill');
      item.id=KC.uid();
      if (item.kind==='lock'||item.kind==='unlock') {
        draft.items=draft.items.filter(function (previous) {return !(['lock','unlock'].includes(previous.kind)&&previous.name===item.name&&previous.direction===item.direction);});
      }
      if (item.kind==='year-policy') draft.items=draft.items.filter(previous=>previous.kind!=='year-policy'||previous.name!==item.name);
      if (item.kind==='projects') draft.items=draft.items.filter(function (previous) {return previous.kind!=='projects'||previous.year!==item.year;});
      if (item.kind==='operation') draft.items=draft.items.filter(function (previous) {return !['operation','match'].includes(previous.kind)||previous.record!==item.record;});
      if (item.kind==='review') draft.items=draft.items.filter(function (previous) {return previous.kind!=='review'||previous.name!==item.name;});
      draft.items.push(item);
    }
    storeReportDraft(draft);
    report.notice='Правки добавлены в черновик.';
  }
  function reportJournalRef() {return Remote.fs.collection(reportRef(),'journal');}
  function refreshReportHistory() {
    return loadReportJournal().then(function () {if (['reports','payroll'].includes(S.view)) render();},function () {
      if (['reports','payroll'].includes(S.view)) {report.error='Не удалось открыть журнал редактора.';render();}
    });
  }
  async function loadReportJournal() {
    var scope=reportDraftKey();
    var rows=CFG.firebase ?
      (await Remote.fs.getDocsFromServer(Remote.fs.query(reportJournalRef(),Remote.fs.orderBy('at','desc'),Remote.fs.limit(report.historyLimit||30))))
        .docs.map(function (row) {return row.data();}) :
      jparse(lsGet(pref()+'report_journal'),[]);
    if (scope!==reportDraftKey()||!canUseReports()) return;
    report.history=rows;
    report.historyScope=scope;
  }
  async function freshlyReadReportSettings() {
    return CFG.firebase ? privateSettings((await Remote.fs.getDocFromServer(reportRef())).data(),ref=>Remote.fs.getDocFromServer(ref)) : reportSettings;
  }
  async function prepareReportPreview() {
    var draft=reportDraft(), scope=reportDraftKey();
    if (!draft.items.length) return toast('В черновике нет правок.');
    var source=await Promise.all([reportSource(),freshlyReadReportSettings()]);
    if (scope!==reportDraftKey()||!canUseReports()) throw new Error('База или аккаунт изменились.');
    var plan=KCReports.buildPackage(draft.items,source[0],source[1],S.meta.articles,S.meta.projects);
    if (draft.items.some(item=>['lock','fill'].includes(item.kind))) {
      plan.rulesBase={names:source[1].names,locks:source[1].locks};
    }
    report.preview=Object.assign(plan,{id:KC.uid(),scope:scope,page:0,label:'Сохранение правок',items:draft.items.map(function (item) {return item.id;})});
  }
  async function previewReportRollback(id,after) {
    await loadReportJournal();
    var scope=reportDraftKey(), history=report.history||[], index=history.findIndex(function (entry) {return entry.id===id;});
    if (index<0 || (after&&index===0)) throw new Error('В журнале нет изменений для отката.');
    var selected=after?history.slice(0,index):[history[index]];
    var source=await Promise.all([reportSource(),freshlyReadReportSettings()]);
    if (scope!==reportDraftKey()||!canUseReports()) throw new Error('База или аккаунт изменились.');
    var plan=KCReports.rollbackPackage(selected,source[0],source[1],S.meta.projects);
    report.preview=Object.assign(plan,{id:KC.uid(),scope:scope,page:0,label:after?'Откат до выбранного сохранения':'Откат пакета',
      rollbackOf:selected.map(function (row) {return row.id;})});
  }
  async function saveReportPackage(plan=report.preview) {
    var valid=function () {return plan.scope===reportDraftKey()&&canUseReports();};
    var batchSize=80;
    var parts=Math.max(1,Math.ceil(plan.rows.length/batchSize)), done=0, projectsDone=0;
    for (var index=0;index<parts;index++) {
      if (!valid()) throw new Error('База или аккаунт изменились.');
      var chunk=plan.rows.slice(index*batchSize,(index+1)*batchSize);
      var rows=chunk.filter(function (row) {return row.kind!=='project';});
      var projectRows=chunk.filter(function (row) {return row.kind==='project';});
      var config=index===parts-1?plan.config:[];
      if (!chunk.length&&!config.length) continue;
      var journal={id:plan.id+'_'+index,at:KC.nowISO(),author:Remote.user?.email||'Локальный редактор',
        label:plan.label+(parts>1?' '+(index+1)+'/'+parts:''),rows:chunk,config:config,rollbackOf:plan.rollbackOf||[]};
      function assertRows(latest) {
        latest.forEach(function (value,i) {
          var row=rows[i];
          if (!value||value.deleted||KC.isTransfer(value)||value.updatedAt!==row.base ||
            (CFG.firebase&&S.meta.dirty[row.id]) || Object.keys(row.before).some(function (field) {
              return !KCReports.equal(value[field]??'',row.before[field]);
            })) throw new Error('Операция изменилась или ещё синхронизируется. Повторите предпросмотр.');
        });
      }
      function applyProjectRows(projects) {
        return projectRows.map(function (row) {
          return [row.id,KCReports.updateProjectDates(projects[row.id],row,journal.at)];
        });
      }
      var accepted;
      try {
        if (CFG.firebase) {
          var fs=Remote.fs,collection=col('records'), settingsRef=reportRef(), journalRef=fs.doc(reportJournalRef(),journal.id);
          accepted=await fs.runTransaction(Remote.db,async function (tx) {
            var prior=await tx.get(journalRef);
            var settings=await privateSettings((await tx.get(settingsRef)).data(),ref=>tx.get(ref));
            var refs=rows.map(function (row) {return fs.doc(collection,row.id);});
            var latest=(await Promise.all(refs.map(function (ref) {return tx.get(ref);}))).map(function (snapshot) {return snapshot.data();});
            var stateRef=projectRows.length?fs.doc(col('meta'),'state'):null;
            var cloudProjects=stateRef?KC.projectsFromList((await tx.get(stateRef)).data()?.projects||[]):{};
            if (!valid()) throw new Error('База или аккаунт изменились.');
            if (prior.exists()) return {settings:settings,rows:latest.filter(Boolean),
              projects:projectRows.filter(function (row) {return cloudProjects[row.id];}).map(function (row) {return [row.id,cloudProjects[row.id]];})};
            var projects=applyProjectRows(cloudProjects);
            projects.forEach(function (pair) {
              var local=S.meta.projects[pair[0]], base=cloudProjects[pair[0]];
              if (local?.updatedAt>base.updatedAt) throw new Error('Карточка проекта ещё синхронизируется: '+pair[0]);
              cloudProjects[pair[0]]=pair[1];
            });
            if (stateRef) tx.set(stateRef,{projects:KC.projectsToList(cloudProjects)},{merge:true});
            if (plan.rulesBase && Object.entries(plan.rulesBase).some(([field,base])=>
              Object.keys({...base,...settings[field]}).some(id=>base[id]!==settings[field][id])))
              throw new Error('Правила контрагентов изменились. Повторите предпросмотр.');
            KCReports.applyConfig(settings,plan.config);
            assertRows(latest);
            var next=KCReports.applyConfig(settings,config);
            var updated=latest.map(function (row,i) {
              var patch=Object.assign({},rows[i].after,{updatedAt:journal.at});
              tx.update(refs[i],patch);
              return Object.assign({},row,patch);
            });
            if (config.some(c=>c.section==='management')) {
              next.years['management:v1']=journal.id;
              journal.config=config.map(({snapshot,...change})=>change);
              journal.config.find(c=>c.section==='management').snapshot=JSON.stringify(next.management);
            }
            if (config.length) tx.set(settingsRef,publicSettings(next));
            tx.set(journalRef,journal);
            return {settings:next,rows:updated,projects:projects};
          });
        } else {
          var snapshots=rows.map(function (row) {return byId(row.id);});
          assertRows(snapshots);
          var history=jparse(lsGet(pref()+'report_journal'),[]);
          var saved=KCReports.applyConfig(reportSettings,config);
          var projects=applyProjectRows(S.meta.projects);
          lsSet(pref()+'report_journal',JSON.stringify([journal].concat(history)));
          accepted={settings:saved,projects:projects,rows:snapshots.map(function (row,i) {return Object.assign({},row,rows[i].after,{updatedAt:journal.at});})};
        }
      } catch (error) {
        throw new Error((done?'Уже сохранено операций: '+done+'. ':'')+error.message);
      }
      if (!valid()) throw new Error('База или аккаунт изменились.');
      reportSettings=accepted.settings;
      lsSet(pref()+'report_rules',JSON.stringify(CFG.firebase?publicSettings(reportSettings):reportSettings));
      accepted.rows.forEach(function (row) {
        if (CFG.firebase&&S.meta.dirty[row.id]) return;
        var local=byId(row.id);if (local) Object.assign(local,row);else S.records.push(row);
      });
      accepted.projects.forEach(function (pair) {S.meta.projects[pair[0]]=pair[1];});
      done+=rows.length;projectsDone+=projectRows.length;persist(true);
    }
    if (plan.items) {
      var draft=reportDraft();
      draft.items=draft.items.filter(function (item) {return !plan.items.includes(item.id);});
      storeReportDraft(draft);
    }
    report.notice='Сохранено операций: '+done+'.'+(projectsDone?' Обновлено проектов: '+projectsDone+'.':'')+' Изменения записаны в журнал.';
    report.savedList=plan.rows.some(r=>r.after.article&&r.kind!=='project')&&!plan.rollbackOf ?
      {...plan,readOnly:true,page:0,label:'Сохранённые изменения'} : null;
    if(report.preview===plan)report.preview=null;
    await loadReportJournal();
  }
  function reportChangeLabel(field) {
    return ({counterparty:'Контрагент',article:'Статья',project:'Проект',contactId:'Контакт',
      names:'Имя контрагента',locks:'Закрепление статьи',years:'Проекты года',reviewed:'Отметка обработки',start:'Дата начала',due:'Дата окончания',dueFromOperations:'Источник окончания'})[field]||field;
  }
  function reportChangeValue(field,value) {
    if (field==='dueFromOperations') return value?'По сверке операций':'—';
    if (field==='years'&&value==='split') return 'Разделить по годам';
    if (field==='locks') return S.meta.articles.find(function (article) {return article.id===value;})?.name||value||'—';
    if (field==='reviewed') return value?'Сохранено':'К обработке';
    if (Array.isArray(value)) return value.join(', ')||'—';
    return value||'—';
  }
  function renderReportPreview() {
    var plan=report.preview, first=plan.page*25, total=plan.rows.length+plan.config.length;
    var lines=plan.rows.map(function (row) {
      return '<div class="report-article"><b>'+esc(row.kind==='project'?row.id:ruDateFull(row.date)+' · '+(byId(row.id)?.counterparty||row.before.counterparty||'Операция'))+'</b>'+
        Object.keys(row.after).filter(function (field) {return field!=='dueFromOperations';}).map(function (field) {
          return '<small>'+esc(reportChangeLabel(field))+': '+esc(reportChangeValue(field,row.before[field]))+' → '+esc(reportChangeValue(field,row.after[field]))+'</small>';
        }).join('')+'</div>';
    }).concat(plan.config.map(function (entry) {
      if(entry.section==='management')return '<div class="report-article"><b>'+esc(mgmtTitle(entry.id))+'</b><small>'+esc(mgmtValue(entry.id,entry.before)+' → '+mgmtValue(entry.id,entry.after))+'</small></div>';
      var name=entry.section==='locks'?JSON.parse(entry.id)[0]:entry.section==='years'?entry.id.replace(/^policy:/,''):entry.id;
      return '<div class="report-article"><b>'+esc(reportChangeLabel(entry.section)+' · '+name)+'</b><small>'+
        esc(reportChangeValue(entry.section,entry.before))+' → '+esc(reportChangeValue(entry.section,entry.after))+'</small></div>';
    }));
    return '<section class="glass report-panel"><h3>'+esc(plan.label)+'</h3><span>Операций: '+plan.rows.filter(function (row) {return row.kind!=='project';}).length+
      ' · проектов: '+plan.rows.filter(function (row) {return row.kind==='project';}).length+' · правил и отметок: '+plan.config.length+'</span>'+
      (plan.conflicts?.length?'<div class="banner warn">Будет пропущено из-за последующих изменений: '+plan.conflicts.length+'. Ничего из этого списка не перезапишется.</div><details><summary>Посмотреть пропущенные записи</summary>'+
        plan.conflicts.map(function (item) {return '<p>'+esc(item.date?ruDate(item.date)+' · '+(byId(item.id)?.counterparty||'Операция'):reportChangeLabel(item.section)+' · '+item.id)+'</p>';}).join('')+'</details>':'')+
      '<div class="row gap8 wrap"><button class="btn" data-act="report-preview-close">Назад</button>'+
      (plan.readOnly?'':'<button class="btn main" data-act="report-package-save"'+(total===0&&!plan.items?' disabled':'')+'>'+
        (plan.rollbackOf?'Подтвердить откат':'Сохранить в базу')+'</button>')+'</div>'+
      (total>25?'<div class="row gap8"><button class="btn" data-act="report-preview-page" data-delta="-1"'+(first===0?' disabled':'')+'>←</button>'+
      '<span>'+String(first+1)+'–'+Math.min(first+25,total)+' из '+total+'</span><button class="btn" data-act="report-preview-page" data-delta="1"'+(first+25>=total?' disabled':'')+'>→</button></div>':'')+
      lines.slice(first,first+25).join('')+'</section>';
  }
  function reportDraftPanel() {
    var items=reportDraft().items;
    return '<section class="glass report-panel"><div class="row between gap8 wrap"><h3>В черновике · '+items.length+'</h3>'+
      '<button class="btn main" data-act="report-preview"'+(items.length?'':' disabled')+'>Проверить и сохранить</button></div>'+
      (items.length?'<details><summary>Правки в черновике</summary>'+items.map(function (item) {
        return '<div class="row between gap8 wrap"><span>'+esc(item.label)+'</span><button class="btn" data-act="report-draft-remove" data-id="'+esc(item.id)+'">Убрать</button></div>';
      }).join('')+'</details>':'')+'</section>';
  }
  function reportHistoryPanel() {
    var items=report.historyScope===reportDraftKey()?report.history||[]:[];
    return '<section class="glass report-panel"><div class="row between gap8 wrap"><h3>История изменений</h3>'+
      '<button class="btn" data-act="report-history">Обновить журнал</button></div>'+
      (items.length?items.map(function (item,index) {return '<div class="report-article"><b>'+
        esc(new Date(item.at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}))+' · '+esc(item.label)+'</b>'+
        '<small>'+esc(item.author)+' · операций: '+item.rows.filter(function (row) {return row.kind!=='project';}).length+
        ' · проектов: '+item.rows.filter(function (row) {return row.kind==='project';}).length+' · правил: '+item.config.length+'</small>'+
        '<div class="row gap8 wrap"><button class="btn" data-act="report-history-details" data-id="'+esc(item.id)+'">Посмотреть</button>'+
        '<button class="btn" data-act="report-rollback" data-id="'+esc(item.id)+'">Откатить пакет</button>'+
        (index?'<button class="btn" data-act="report-rollback-after" data-id="'+esc(item.id)+'">Вернуться к этой дате</button>':'')+'</div></div>';}).join('')+
        (items.length>=(report.historyLimit||30)?'<button class="btn" data-act="report-history-more">Показать более ранние</button>':'') :
        '<p class="mu">Сохранений пока нет.</p>')+'</section>';
  }
  function reportRange() {
    var p=report.period, start=1,end=12, year=report.year;
    if (p[0]==='m') start=end=Number(p.slice(1));
    if (p[0]==='q') {end=Number(p.slice(1))*3;start=end-2;}
    if (p[0]==='h') {end=Number(p.slice(1))*6;start=end-5;}
    return [year+'-'+String(start).padStart(2,'0')+'-01',year+'-'+String(end).padStart(2,'0')+'-'+
      String(new Date(Date.UTC(Number(year),end,0)).getUTCDate()).padStart(2,'0')];
  }
  function reportYearRange() {return [report.year+'-01-01',report.year+'-12-31'];}
  async function reportSource(range) {
    if (!CFG.firebase) return S.records.filter(function (row) {return !range || row.date>=range[0]&&row.date<=range[1];});
    if (!canUseReports()) throw new Error('Для сверки нужен доступ владельца.');
    var user=Remote.user, mode=S.mode;
    var fs=Remote.fs, collection=col('records');
    var query=range ? fs.query(collection,fs.where('date','>=',range[0]),fs.where('date','<=',range[1])) : collection;
    var snapshot=await fs.getDocsFromServer(query);
    if (mode!==S.mode||user!==Remote.user) throw new Error('База или аккаунт изменились.');
    var pending=new Map(S.records.filter(function (row) {return S.meta.dirty[row.id] && (!range || row.date>=range[0]&&row.date<=range[1]);}).map(function (row) {return [row.id,row];}));
    snapshot.forEach(function (item) {var row=item.data();if (!pending.has(row.id)) pending.set(row.id,row);});
    return Array.from(pending.values());
  }
  function reportOptions(values,selected) {
    return values.map(function (pair) {return '<option value="'+esc(pair[0])+'"'+(pair[0]===selected?' selected':'')+'>'+esc(pair[1])+'</option>';}).join('');
  }
  function reportsProjectData() {
    var rows=KCReports.yearRows(S.records,...reportYearRange()), all=new Set(Object.keys(S.meta.projects).filter(function (name) {return !KC.projectInTrash(S.meta.projects[name]);}));
    rows.forEach(function (row) {if (row.project && !KC.projectInTrash(S.meta.projects[row.project])) all.add(row.project);});
    var active=new Set(rows.map(function (row) {return row.project;})), dated=new Set();
    all.forEach(function (name) {
      var card=S.meta.projects[name];
      if ([KC.crmField(card,'start'),KC.crmField(card,'due')].some(function (date) {
        return date.slice(0,4)===report.year && KC.validDate(date);
      })) dated.add(name);
      if ([card?.doneAt,card?.hist?.at(-1)?.at].some(function (date) {
        return typeof date==='string'&&date.slice(0,4)===report.year;
      })) active.add(name);
    });
    var names=[...all].sort(function (a,b) {return a.localeCompare(b,'ru');});
    var policies=KCReports.reportingYears(S.records,S.meta.projects,reportSettings.years);
    var stored=reportSettings.years[report.year]||names.filter(function (name) {return active.has(name);});
    var selected=names.filter(function (name) {
      var policy=policies.get(name);
      if (policy?.crossing && policy.choice) {
        var include=policy.choice==='split'?report.year>=policy.first&&report.year<=policy.last:policy.choice===report.year;
        if (include) dated.add(name);else dated.delete(name);
        return include;
      }
      return dated.has(name)||stored.includes(name);
    });
    return {names:names,dated:dated,selected:selected,policies:policies};
  }
  function crossingPanel(policies) {
    var draft=new Map(reportDraft().items.filter(item=>item.kind==='year-policy').map(item=>[item.name,item.value]));
    var list=[...policies.values()].filter(p=>p.crossing&&p.years.includes(report.year)&&!KC.projectInTrash(S.meta.projects[p.name]));
    list.sort((a,b)=>Number(!!a.choice)-Number(!!b.choice)||a.name.localeCompare(b.name,'ru'));
    return '<section class="glass report-panel"><h3>Переходящие проекты · '+list.length+'</h3>'+
      '<p class="small mu">Выберите один год для всего результата или разделите по датам операций и месяцам расходов. Выбор сохраняется в черновике. До решения действует разбивка по датам.</p>'+
      list.map(function (p) {
        var chosen=draft.get(p.name)||p.choice;
        var options=p.years.map(y=>[y,'Целиком в '+y]);
        options.push(['split','Разделить по годам']);
        if (!chosen) options.unshift(['','Выберите вариант']);
        return '<article class="report-article"><small>'+p.first+' → '+p.last+' · '+(draft.has(p.name)?'Черновик':p.choice?'Сохранено':'Требует решения')+'</small>'+
          '<b>'+esc(p.name)+'</b><small>'+esc(ruDateFull(p.dates.from)+' — '+ruDateFull(p.dates.to))+'</small>'+
          (p.recommendSplit?'<small class="mu">Рекомендуется разделить · более 90 дней в каждом из двух или более годов</small>':'')+
          '<label>Отчётный год<select class="input" data-year-policy="'+esc(p.name)+'">'+reportOptions(options,chosen)+'</select></label></article>';
      }).join('')+(list.length?'':'<p class="mu">За этот год переходящих проектов нет.</p>')+'</section>';

  }
  function reportLockControls() {
    const names=new Map(), articles=S.meta.articles.filter(a=>!a.archived&&!a.system&&a.kind===report.kind);
    for (const r of S.records) {
      if (r.deleted||KC.isTransfer(r)) continue;
      const cp=KCReports.nameAfter(r.counterparty,reportSettings.names);
      if (cp) names.set(KCContacts.nameKey(cp),cp);
    }
    for (const id of Object.keys(reportSettings.locks)) {
      const [name,direction]=JSON.parse(id);
      if (direction===report.kind&&!names.has(name)) names.set(name,name);
    }
    const list=[...names].sort((a,b)=>a[1].localeCompare(b[1],'ru')).map(([name,label])=>{
      const lock=reportSettings.locks[JSON.stringify([name,report.kind])];
      const current=S.meta.articles.find(a=>a.id===lock);
      return '<label class="row gap8"><input type="checkbox" data-lock-name value="'+esc(name)+'"'+
        (report.lockNames.has(name)?' checked':'')+'>'+esc(label)+(current?' · 🔒 '+esc(current.name):'')+'</label>';
    }).join('');
    return '<section class="glass report-panel"><h3>Правила статей</h3><div class="report-form">'+
      '<label>Вид операции<select class="input" data-report-field="kind">'+reportOptions([['expense','Расход'],['income','Приход']],report.kind)+'</select></label>'+
      '<label>Статья<select class="input" data-report-field="article">'+reportOptions([['','Выберите статью']].concat(articles.map(a=>[a.id,a.name])),report.article)+'</select></label></div>'+
      '<input class="input" type="search" id="lock-search" placeholder="Поиск контрагента">'+
      '<div style="max-height:32vh;overflow:auto" class="report-panel">'+list+'</div>'+
      '<div class="row gap8 wrap"><button class="btn main" data-act="report-lock">Зафиксировать статью</button>'+
      '<button class="btn" data-act="report-unlock">Снять закрепление</button></div>'+
      '<p class="small mu">После подтверждения заполнятся только пустые статьи за все годы. Для выписок правило действует автоматически, при ручном вводе потребуется подтверждение.</p>'+
      '<button class="btn" data-act="report-fill">Заполнить пустые статьи по всем правилам</button></section>';
  }
  function reportMatches() {
    const pending=new Set(reportDraft().items.map(i=>i.record).filter(Boolean));
    return KCReports.projectMatches(S.records,report.matchProject,S.meta.projects[report.matchProject],reportSettings,pending);
  }
  function matchPanel(projects) {
    const name=report.matchProject;
    const matches=name?reportMatches():[];
    return '<section class="glass report-panel"><h3>Подбор операций</h3><label>Проект<select class="input" data-report-field="matchProject">'+
      reportOptions([['','Выберите проект'],...projects.names.map(n=>[n,n])],name)+'</select></label>'+
      (name?'<p class="small mu">Без проекта за все годы · '+matches.length+'. Проверьте совпадения перед добавлением.</p>'+
        matches.map(({row,reasons})=>'<label class="report-article"><b><input type="checkbox" data-match-id value="'+esc(row.id)+'"> '+
          esc(ruDateFull(row.date)+' · '+money(row.amount)+' · '+(row.counterparty||'Без контрагента'))+'</b><small>'+
          esc([row.order,row.description,row.article].filter(Boolean).join(' · '))+'</small><small>'+esc(reasons.join(' · '))+'</small></label>').join('')+
        (matches.length?'<button class="btn main" data-act="report-match">Добавить выбранные в черновик</button>':''):'')+'</section>';
  }
  function reportOperationList(rows, projects) {
    var q=KCContacts.nameKey(report.query), filtered=rows.filter(function (row) {
      return (report.filter==='all'||report.filter==='article'&&KCReports.unclassified(row.article)||report.filter==='project'&&!row.project||
        report.filter==='counterparty'&&!row.counterparty) && (!q || KCContacts.nameKey([row.counterparty,row.description,row.article,row.project].join(' ')).includes(q));
    }).sort(function (a,b) {return b.date.localeCompare(a.date)||String(b.createdAt||'').localeCompare(a.createdAt||'');});
    var size=30,start=report.page*size;
    return '<div class="row gap8 wrap"><input type="search" class="input" data-report-field="query" aria-label="Поиск операций" placeholder="Поиск операций" value="'+esc(report.query)+'">'+
      '<select class="input" data-report-field="filter" aria-label="Фильтр операций">'+reportOptions([['all','Все операции'],['article','Без статьи'],['project','Без проекта'],['counterparty','Без контрагента']],report.filter)+'</select></div>'+
      '<div class="row gap8 wrap"><button class="btn" data-act="report-page" data-delta="-1"'+(start===0?' disabled':'')+'>←</button><span>Операций: '+filtered.length+
      '</span><button class="btn" data-act="report-page" data-delta="1"'+(start+size>=filtered.length?' disabled':'')+'>→</button></div>'+
      '<div class="list">'+filtered.slice(start,start+size).map(function (row) {
        var hints=row.project?[]:KCReports.projectHints(row,projects.selected,rows).slice(0,3);
        return '<article class="glass report-panel"><button class="btn report-op" data-act="report-operation-open" data-id="'+esc(row.id)+'">'+
          '<b>'+esc(ruDate(row.date))+' · '+esc(money(row.amount,{sign:true}))+'</b><span>'+esc(row.counterparty||'Контрагент не указан')+'</span>'+
          '<small>'+esc(row.article||'Без статьи')+' · '+esc(row.project||'Без проекта')+'</small><small>'+esc(row.description||'')+'</small></button>'+
          (hints.length?'<div class="small mu">Возможные проекты: '+hints.map(esc).join(', ')+'</div>':'')+'</article>';
      }).join('')+'</div>';
  }
  var reportFilters={status:'actual',channel:'',direction:'',wallet:'',counterparty:'',article:'',project:''};
  var reportFacetLabels={status:'Статус',channel:'Источник заказа',direction:'Вид операции',wallet:'Счёт',counterparty:'Контрагент',article:'Статья',project:'Проект'};
  function reportFacetOptions(rows) {
    function values(field,empty,format) {
      var available=new Set(rows.map(function (row) {return row[field]||'';}));
      if (reportFilters[field].startsWith('value:')) available.add(reportFilters[field].slice(6));
      return [['','Все']].concat(available.has('')?[[ 'missing',empty ]]:[],[...available].filter(Boolean).sort(function (a,b) {
        return a.localeCompare(b,'ru');
      }).map(function (value) {return ['value:'+value,format?format(value):value];}));
    }
    const channels=Channels.names(S.meta,reportSettings.management);
    const channelOptions=[['','Все'],['missing','Без источника'],...[...channels].map(([id,name])=>['value:'+id,name])];
    var projectOptions=values('project','Без проекта');
    projectOptions.push(['selected','Отмеченные проекты года']);
    return {status:[['actual','Фактические'],['planned','Плановые'],['all','Все']],
      direction:[['','Все'],['income','Приходы'],['expense','Расходы']],wallet:values('wallet','Без счёта',wname),
      counterparty:values('counterparty','Без контрагента'),article:values('article','Без статьи'),project:projectOptions,channel:channelOptions};
  }
  function reportReadRows(rows,projects) {
    var selected=new Set(projects.selected);
    return rows.filter(function (row) {
      if (KC.isOffReport(row)) return false;
      if(reportFilters.channel){
        const id=Channels.key(Channels.source(S.meta.projects[row.project]));
        if((id?'value:'+id:'missing')!==reportFilters.channel)return false;
      }
      if (reportFilters.status==='actual'&&row.planned || reportFilters.status==='planned'&&!row.planned) return false;
      if (reportFilters.direction&&(row.amount<0?'expense':'income')!==reportFilters.direction) return false;
      return ['wallet','counterparty','article','project'].every(function (field) {
        var filter=reportFilters[field];
        if (!filter) return true;
        if (field==='project'&&filter==='selected') return selected.has(row.project);
        return filter==='missing' ? !row[field] : row[field]===filter.slice(6);
      });
    });
  }
  function reportAggregate(rows,field) {
    var groups=new Map();
    rows.forEach(function (row) {
      var key=field==='month'?row.date.slice(0,7):row[field]||'Без статьи';
      var bucket=groups.get(key)||{income:0,expense:0};
      if (row.amount>0) bucket.income+=row.amount;else bucket.expense-=row.amount;
      groups.set(key,bucket);
    });
    return groups;
  }
  function reportGraphics(rows) {
    if (!rows.length) return '<p class="mu">По выбранным фильтрам операций нет.</p>';
    var months=[...reportAggregate(rows,'month')].sort(function (a,b) {return a[0].localeCompare(b[0]);});
    var peak=Math.max(1,...months.flatMap(function (entry) {return [entry[1].income,entry[1].expense];}));
    var expenses=[...reportAggregate(rows,'article')].filter(function (entry) {return entry[1].expense>0;})
      .sort(function (a,b) {return b[1].expense-a[1].expense;}).slice(0,6);
    function bar(label,value,max,kind) {
      return '<div class="report-chart-value"><span>'+label+'</span><span class="report-chart-track" aria-hidden="true"><i class="'+kind+'" style="width:'+
        (value/max*100).toFixed(2)+'%"></i></span><b>'+money(value)+'</b></div>';
    }
    return '<div class="report-charts"><section class="glass report-panel"><h3>Приходы и расходы по месяцам</h3>'+
      months.map(function (entry) {return '<div class="report-chart-row"><b>'+esc(KC.monthLabel(entry[0]))+'</b>'+
        bar('Приход',entry[1].income,peak,'income')+bar('Расход',entry[1].expense,peak,'expense')+'</div>';}).join('')+'</section>'+
      (expenses.length?'<section class="glass report-panel"><h3>Крупнейшие статьи расходов</h3>'+
        expenses.map(function (entry) {return bar(esc(entry[0]),entry[1].expense,expenses[0][1].expense,'expense');}).join('')+'</section>':'')+'</div>';
  }
  function renderProjectDateReview() {
    var review=report.dateReview;
    return '<section class="glass report-panel"><h3>Даты проектов · '+esc(review.year)+'</h3>'+
      '<p class="small mu">Даты по первой и последней операции за год без авансовых платежей. Если операций нет, даты можно указать вручную. Заполненные даты защищены.</p>'+
      '<div class="row gap8 wrap"><button class="btn" data-act="report-dates-close">Назад</button>'+
      '<button class="btn main" data-act="report-dates-stage"'+(!review.rows.length?' disabled':'')+'>Добавить даты в черновик</button></div>'+
      (review.rows.length?review.rows.map(function (row,index) {
        return '<article class="report-article"><b>'+esc(row.name)+'</b><small>'+esc(row.first?row.first===row.last?'Операции: '+ruDateFull(row.first):
          'Операции: '+ruDateFull(row.first)+' — '+ruDateFull(row.last):'Нет операций для расчёта дат за год')+'</small>'+
          '<div class="report-form"><label>Дата начала<input class="input" type="date" data-report-date="proposedStart" data-row="'+index+
          '" value="'+esc(row.proposedStart)+'"'+(row.start?' readonly':'')+'></label>'+
          '<label>Дата окончания<input class="input" type="date" data-report-date="proposedDue" data-row="'+index+
          '" value="'+esc(row.proposedDue)+'"'+(row.due?' readonly':'')+'></label></div></article>';
      }).join(''):'<p class="mu">У отмеченных проектов нет пустых дат.</p>')+'</section>';
  }
  function projectReportSource(rows,projects) {
    const ops=managedOps();
    return report.period==='all'?KCReports.annualRows(ops,report.year,projects.policies):KCReports.yearRows(ops,...reportRange());
  }
  function reportProjectBreakdown(rows,periodData,policies) {
    var projects=new Map();
    rows.forEach(function (row) {
      if (!row.project) return;
      var current=projects.get(row.project)||{income:0,direct:0};
      if (row.amount>0) current.income+=row.amount;
      else current.direct-=row.amount;
      projects.set(row.project,current);
    });
    var allocated=new Map(periodData.projects.map(p=>[p.name,p.allocated]));
    var totals=new Map(KC.projectStats(managedOps()).list.map(p=>[p.project,p]));
    // Месячное распределение всегда по исходным операциям. Переносится лишь готовая доля.
    var complete=new Map();
    if ([...projects.keys()].some(name=>policies.get(name)?.crossing)) {
      var ledger=KC.monthlyLedger(managedOps(),S.meta.projects);
      var months=new Set(managedOps().filter(r=>r.amount<0&&!r.project&&!r.deleted&&!r.planned&&!KC.isOffReport(r)&&KC.validDate(r.date)).map(r=>r.date.slice(0,7)));
      months.forEach(function (month) {
        ledger.period(month+'-01',month+'-01',false).projects.forEach(function (p) {
          complete.set(p.name,(complete.get(p.name)||0)+p.allocated);
        });
      });
    }
    return [...projects].sort((a,b)=>a[0].localeCompare(b[0],'ru')).map(function ([name,sums]) {
      var project=S.meta.projects[name],policy=policies.get(name),period=policy?.dates||KC.projectPeriod(project);
      var crossing=policy?.crossing,choice=policy?.choice;
      var whole=report.period==='all' && crossing && choice===report.year;
      var overhead=(whole?complete:allocated).get(name)||0;
      var mode=report.period!=='all'?'По датам периода':!crossing?'За год':whole?'Целиком':choice==='split'?'Разделён по годам':'По датам · требуется решение';
      var total=totals.get(name)||{income:0,expense:0};
      return {name,period,income:sums.income,direct:sums.direct,overhead,net:sums.income-sums.direct-overhead,
        year:report.year,mode,span:crossing?policy.first+' → '+policy.last:'',
        status:project?.status==='done'?'Закрыт':'Предварительно',
        full:crossing?{income:total.income,direct:total.expense,overhead:complete.get(name)||0}:null};
    });
  }
  function projectRowInRubles(row) {
    var p=row.period;
    return [row.name,p.from,p.to,p.days,row.income/100,row.direct/100,row.overhead/100,
      p.valid?(p.fromCard?'По карточке':'По операциям'):'',row.status,row.year,row.mode,row.net/100,row.span];
  }
  var reportProjectColumns=['Проект','Начало','Окончание','Календарные дни','Приход, ₽','Прямые расходы, ₽','Косвенные расходы, ₽','Источник срока','Статус расчёта','Год отчёта','Учёт проекта','Прибыль, ₽','Годы проекта'];
  function renderReportProjectBreakdown(breakdown) {
    return '<section class="glass report-panel"><h3>По проектам</h3>'+
      '<p class="small mu">'+(report.period==='all'?'Целые проекты включают суммы за весь срок. Разделённые учитываются по датам операций и месяцам расходов.':'За неполный год суммы показаны по календарным датам.')+
      ' Фильтры операций влияют на приход и прямые расходы. Косвенные расходы рассчитаны без этих фильтров.</p>'+
      (breakdown.length?breakdown.map(function (row) {
        var p=row.period,full=row.full;
        return '<article class="report-article"><small class="mu">'+esc(row.year+' · '+row.mode+(row.span?' · '+row.span:''))+'</small>'+
          '<b>'+esc(row.name)+'</b><small>'+(p.valid?esc(ruDateFull(p.from)+' — '+ruDateFull(p.to))+' · '+p.days+' кал. дн.':'Срок пока не определён')+'</small>'+
          '<div class="report-form"><div>Приход<br><b>'+money(row.income)+'</b></div><div>Прямые расходы<br><b>'+money(row.direct)+'</b></div>'+
          '<div>Косвенные расходы<br><b>'+money(row.overhead)+'</b></div><div>Прибыль<br><b>'+money(row.net)+'</b></div></div>'+
          '<small class="mu">'+row.status+'</small>'+reportPlan(row.name)+
          (full?'<details><summary>Показать проект целиком</summary><small>Все фактические операции без фильтров</small>'+
            frow('Приход',money(full.income))+frow('Прямые расходы',money(full.direct))+frow('Косвенные расходы',money(full.overhead))+
            frow('Прибыль',money(full.income-full.direct-full.overhead),'',true)+'</details>':'')+'</article>';
      }).join(''):'<p class="mu">По выбранным операциям проектов нет.</p>')+'</section>';
  }
  function checkRows(periodData) {
    var c=KC.expenseCheck(managedOps(),S.meta.projects,periodData);
    return [['Прямые расходы',c.direct],['Постоянные · закрытые проекты',c.closed],
      ['Постоянные · открытые проекты',c.open],['Не распределено',c.unallocated],
      ['Итого учтено',c.total],['Операционные расходы',c.actual],['Расхождение',c.difference]];
  }
  function reportAllocation(periodData) {
    var range=reportRange();
    var lines=checkRows(periodData), matches=lines.at(-1)[1]===0;
    return '<section class="glass report-panel report-check"><h3>Контрольная сверка</h3>'+
      '<small class="mu">'+esc(ruDateFull(range[0]))+' — '+esc(ruDateFull(range[1]))+' · Операционные расходы с начислениями без дополнительных фильтров</small>'+
      '<div>'+lines.map(function (line,i) {
        var last=i===lines.length-1;
        return frow((last?(matches?'✓ ':'⚠ '):'')+line[0],money(line[1]),last?(matches?'pos':'neg'):'',i>=4);
      }).join('')+'</div>'+
      (periodData.unallocated?'<div class="banner warn">В сверку включены нераспределённые расходы. Подробности по месяцам ниже.</div>':'')+'</section>'+
      '<details class="glass report-panel"><summary><b>Распределение расходов за период</b></summary>'+
      '<p class="small mu">'+esc(ruDateFull(range[0]))+' — '+esc(ruDateFull(range[1]))+' · По всей базе за период, без дополнительных фильтров. Доля в карточке рассчитывается за период конкретного проекта.</p>'+
      allocationHtml(periodData)+'</details>';
  }
  function reportReader(rows,projects) {
    var periodData=KC.allocationPeriod(managedOps(),...reportRange(),S.meta.projects);
    var source=projectReportSource(rows,projects);
    var options=reportFacetOptions(rows.concat(source)),filtered=reportReadRows(rows,projects);
    var breakdown=reportProjectBreakdown(reportReadRows(source,projects),periodData,projects.policies);
    var totals=filtered.reduce(function (acc,row) {
      if (row.amount>0) acc.income+=row.amount;else acc.expense-=row.amount;
      return acc;
    },{income:0,expense:0});
    return '<section class="glass report-panel"><div class="report-form">'+Object.entries(options).map(function (entry) {
      return '<label>'+reportFacetLabels[entry[0]]+'<select class="input" data-report-facet="'+entry[0]+'">'+
        reportOptions(entry[1],reportFilters[entry[0]])+'</select></label>';
    }).join('')+'</div><div class="row gap8 wrap"><button class="btn main" data-act="report-export"'+(filtered.length||breakdown.length?'':' disabled')+'>Скачать Excel</button>'+
      '<button class="btn" data-act="report-reset-filters">Сбросить фильтры</button><span class="small mu">Операций: '+filtered.length+'</span></div></section>'+
      '<section class="glass report-panel"><h3>Движение денег</h3><div class="report-form">'+
      '<div>Приходы<br><b>'+money(totals.income)+'</b></div><div>Расходы<br><b>'+money(totals.expense)+'</b></div>'+
      '<div>Разница<br><b>'+money(totals.income-totals.expense)+'</b></div></div></section>'+reportGraphics(filtered)+reportAllocation(periodData)+renderReportProjectBreakdown(breakdown);
  }
  function exportFilteredReport() {
    var range=reportRange(),source=KCReports.yearRows(S.records,...range),projects=reportsProjectData(), rows=reportReadRows(source,projects);
    var annual=projectReportSource(source,projects), projectRows=reportReadRows(annual,projects);
    if (!rows.length&&!projectRows.length) return;
    var options=reportFacetOptions(source.concat(annual));
    var meta=[['Параметр','Значение'],['Начало периода',range[0]],['Конец периода',range[1]],['Количество операций',rows.length]];
    Object.keys(reportFilters).forEach(function (name) {
      var selected=options[name].find(function (entry) {return entry[0]===reportFilters[name];});
      meta.push([reportFacetLabels[name],selected?selected[1]:reportFilters[name]]);
    });
    var totals=[['Статья','Приход, ₽','Расход, ₽','Разница, ₽']];
    reportAggregate(rows,'article').forEach(function (value,key) {totals.push([key,value.income/100,value.expense/100,(value.income-value.expense)/100]);});
    var monthly=[['Месяц','Проект','Поступления проекта, ₽','Доля, %','Распределено, ₽','Не распределено, ₽']];
    var periodData=KC.allocationPeriod(managedOps(),...range,S.meta.projects);
    var check=[['Операционные расходы с начислениями без фильтров','Сумма, ₽']].concat(checkRows(periodData).map(function (line) {return [line[0],line[1]/100];}));
    periodData.months.forEach(function (m) {
      m.projects.forEach(function (item) {
        monthly.push([m.month,item.name,item.income/100,Number((item.share*100).toFixed(4)),item.allocated/100,0]);
      });
      if (m.unallocated) monthly.push([m.month,'Нет поступлений для распределения','','',0,m.unallocated/100]);
    });
    meta.push(['По проектам',report.period==='all'?'По отчётному году, включая перенесённые суммы':'По календарным датам']);
    meta.push(['Постоянные расходы','Все проекты за период, без дополнительных фильтров']);
    return exportExcel('Финансовый отчёт '+range[0]+' — '+range[1],[
      {name:'Операции',rows:KC.recordsToTable(rows)},{name:'По статьям',rows:totals},{name:'По проектам',rows:[reportProjectColumns].concat(reportProjectBreakdown(projectRows,periodData,projects.policies).map(projectRowInRubles))},{name:'Контрольная сверка',rows:check},{name:'Постоянные расходы',rows:monthly},{name:'Фильтры',rows:meta},...mgmtSheets(projects)
    ]);
  }
  function viewReports() {
    var title='<h1 class="h2">Отчёты</h1>';
    if (!canUseReports()) return title+'<p class="mu">Отчёты доступны владельцу.</p>';
    var messages=(report.error?'<div class="banner warn" role="alert">'+esc(report.error)+'</div>':'')+
      (report.notice?'<div class="banner info" role="status">'+esc(report.notice)+'</div>':'');
    if (report.savedList?.scope===reportDraftKey()&&!report.preview&&report.notice)
      messages+='<button class="btn" data-act="report-saved-list">Показать список изменений · '+report.savedList.rows.length+'</button>';
    if (report.busy) return title+messages+'<p role="status">Обрабатываем данные…</p>';
    if (report.preview) return title+messages+renderReportPreview();
    if (report.dateReview) return title+messages+renderProjectDateReview();
    if (report.operation) return title+messages+reportOperationEditor();
    if (contactImport?.purpose==='reports') return title+messages+reportDraftPanel()+importReview()+reportHistoryPanel();
    var months=Array.from({length:12},function (_,n) {return ['m'+(n+1),new Date(2026,n,1).toLocaleString('ru-RU',{month:'long'})];});
    var years=new Set(['2026',report.year,KC.today().slice(0,4)]);
    S.records.forEach(function (r) {if (r.date) years.add(r.date.slice(0,4));});
    var rows=KCReports.yearRows(S.records,...reportRange()), projects=reportsProjectData();
    projects.policies.forEach(p=>p.years.forEach(y=>years.add(y)));
    var tabs=[['rules','Контрагенты и статьи'],['management','Управленческий учёт'],['channels','Каналы заказов'],['projects','Проекты'],['crossing','Переходящие проекты'],['match','Подбор операций'],['operations','Операции']];
    var views='<div class="wsel" role="group" aria-label="Раздел отчётов">'+
      [['editor','Редактор базы'],['reader','Отчёты']].map(function (pair) {
        return '<button class="chip'+(report.workspace===pair[0]?' on':'')+'" data-act="report-workspace" data-v="'+pair[0]+'">'+pair[1]+'</button>';
      }).join('')+'</div>';
    var head=title+messages+views+'<div class="row gap8 wrap"><label>Год<select class="input" data-report-field="year">'+
      reportOptions([...years].sort().reverse().map(function (x) {return [x,x];}),report.year)+'</select></label><label>Период<select class="input" data-report-field="period">'+
      reportOptions([['all','Весь год'],['h1','I полугодие'],['h2','II полугодие'],['q1','I квартал'],['q2','II квартал'],['q3','III квартал'],['q4','IV квартал']].concat(months),report.period)+'</select></label></div>'+
      (report.workspace==='editor'?'<div class="row gap8 wrap">'+tabs.map(function (pair) {
        return '<button class="chip'+(report.tab===pair[0]?' on':'')+'" data-act="report-tab" data-v="'+pair[0]+'">'+pair[1]+'</button>';
      }).join('')+'</div>':'');
    if (report.workspace==='reader') return head+mgmtReader(projects)+(!report.book||report.book==='overview'||report.book==='operations'?reportReader(rows,projects):'');
    head+='<div><button class="btn main" data-act="report-names">Объединить контрагентов</button></div>'+reportDraftPanel();
    if(report.tab==='channels')return head+channelEditor(mgmtDraft())+reportHistoryPanel();
    if(report.tab==='management')return head+mgmtEditor()+reportHistoryPanel();
    if (report.tab==='match') return head+matchPanel(projects)+reportHistoryPanel();
    if (report.tab==='rules') return head+
      reportLockControls()+reportQueuePanel()+reportHistoryPanel();
    if (report.tab==='crossing') return head+crossingPanel(projects.policies)+reportHistoryPanel();
    if (report.tab==='projects') {
      var stats=new Map(KC.projectStats(rows).list.map(function (row) {return [row.project,row];}));
      var draftSelection=reportDraft().items.find(function (item) {return item.kind==='projects'&&item.year===report.year;});
      var checked=draftSelection?draftSelection.projects:projects.selected;
      return head+'<section class="glass report-panel"><h3>Проекты '+esc(report.year)+' года</h3>'+
        '<div><button class="btn" data-act="report-dates-review">Предложить даты по операциям</button></div>'+
        '<div class="list report-projects">'+projects.names.map(function (name) {
          var total=stats.get(name),policy=projects.policies.get(name),managed=policy?.crossing&&policy.choice;
          return '<label class="row gap8"><input type="checkbox" data-report-project value="'+esc(name)+'"'+((managed?projects.selected.includes(name):projects.dated.has(name)||checked.includes(name))?' checked':'')+(managed||projects.dated.has(name)?' disabled':'')+'><span>'+esc(name)+
            (managed?'<small class="mu"> · '+(policy.choice==='split'?'Разделён по годам':'Отчётный год '+policy.choice)+'</small>':projects.dated.has(name)?'<small class="mu"> · По дате в карточке</small>':'')+
            (total?'<small class="mu"> · Приход '+money(total.income)+' · Расход '+money(total.expense)+'</small>':'')+'</span></label>';
        }).join('')+'</div><button class="btn main" data-act="report-projects-save">Добавить состав в черновик</button></section>'+reportHistoryPanel();
    }
    return head+reportOperationList(rows,projects)+reportHistoryPanel();
  }
  function reportQueuePanel() {
    var draft=reportDraft(), pending=new Set(), byName=new Map();
    draft.items.forEach(function (item) {
      if (item.kind==='names') item.entries.forEach(function (entry) {pending.add(entry[0]);pending.add(KCContacts.nameKey(entry[1]));});
      if (item.name) pending.add(item.name);
    });
    S.records.forEach(function (row) {
      if (row.deleted||KC.isTransfer(row)) return;
      var name=KCReports.nameAfter(row.counterparty,reportSettings.names), key=KCContacts.nameKey(name);
      if (!key) return;
      var item=byName.get(key)||{key:key,name:name,count:0};
      item.count++;byName.set(key,item);
    });
    var counts={todo:0,draft:0,saved:0};
    var view=report.queue||'todo', query=KCContacts.nameKey(report.queueSearch), start=(report.queuePage||0)*25;
    var filtered=[...byName.values()].sort(function (a,b) {return a.name.localeCompare(b.name,'ru');}).filter(function (item) {
      var state=pending.has(item.key)?'draft':reportSettings.reviewed[item.key]===true?'saved':'todo';
      counts[state]++;
      return state===view&&(!query||item.key.includes(query));
    });
    return '<section class="glass report-panel"><h3>Контрагенты</h3><div class="row gap8 wrap">'+
      [['todo','К обработке'],['draft','В черновике'],['saved','Сохранено']].map(function (entry) {
        return '<button class="chip'+(view===entry[0]?' on':'')+'" data-act="report-queue" data-v="'+entry[0]+'">'+entry[1]+' · '+counts[entry[0]]+'</button>';
      }).join('')+'</div><input class="input" type="search" data-report-field="queueSearch" aria-label="Поиск контрагентов" placeholder="Поиск по имени" value="'+esc(report.queueSearch||'')+'">'+
      (filtered.length>25?'<div class="row gap8"><button class="btn" data-act="report-queue-page" data-delta="-1"'+(start===0?' disabled':'')+'>←</button>'+
      '<span>'+String(start+1)+'–'+Math.min(start+25,filtered.length)+' из '+filtered.length+'</span><button class="btn" data-act="report-queue-page" data-delta="1"'+(start+25>=filtered.length?' disabled':'')+'>→</button></div>':'')+
      (filtered.slice(start,start+25).map(function (item) {
        return '<div class="report-article row between gap8 wrap"><span><b>'+esc(item.name)+'</b> · '+item.count+' оп.</span><div class="row gap8 wrap">'+
          '<button class="btn" data-act="report-select-counterparty" data-v="'+esc(item.key)+'">Настроить статью</button>'+
          (view==='todo'?'<button class="btn" data-act="report-reviewed" data-v="'+esc(item.key)+'">Отметить проверенным</button>':'')+'</div></div>';
      }).join('')||'<p class="mu">Контрагентов для этого фильтра нет.</p>')+'</section>';
  }
  function reportOperationEditor() {
    var row=byId(report.operation);
    if (!row) return '';
    var draft=reportDraft().items.find(function (item) {return item.kind==='operation'&&item.record===row.id;});
    var fields=draft?.fields||row;
    var articles=S.meta.articles.filter(function (article) {return !article.archived&&(article.kind==='expense')===(row.amount<0);});
    return '<section class="glass report-panel"><h3>Операция '+esc(ruDate(row.date))+' · '+esc(money(row.amount,{sign:true}))+'</h3>'+
      '<label>Контрагент<input class="input" id="report-operation-name" value="'+esc(fields.counterparty||'')+'"></label>'+
      '<label>Статья<select class="input" id="report-operation-article">'+reportOptions([['','Без статьи']].concat(articles.map(function (article) {return [article.name,article.name];})),fields.article||'')+'</select></label>'+
      '<label>Проект<select class="input" id="report-operation-project">'+reportOptions([['','Без проекта']].concat(reportsProjectData().names.map(function (name) {return [name,name];})),fields.project||'')+'</select></label>'+
      '<div class="row gap8 wrap"><button class="btn main" data-act="report-operation-stage">В черновик</button><button class="btn" data-act="report-operation-close">Назад</button></div></section>';
  }
  async function reportAction(action,button) {
    if (!canUseReports() || report.busy) return;
    if(action==='report-cost')return showReportCost(button);
    if (action==='report-workspace') {report.workspace=button.dataset.v;return render();}
    if(action.startsWith('report-mgmt-')){
      try {report.error='';report.notice='';mgmtAction(action,button);}
      catch(e){report.error=e.message;toast(e.message);}
      return render();
    }
    if (action==='report-export') return exportFilteredReport();
    if (action==='report-reset-filters') {
      Object.keys(reportFilters).forEach(function (key) {reportFilters[key]=key==='status'?'actual':'';});
      return render();
    }
    if (action==='report-tab') {report.tab=button.dataset.v;report.page=0;return render();}
    if (action==='report-page') {report.page+=Number(button.dataset.delta);return render();}
    if (action==='report-queue') {report.queue=button.dataset.v;report.queuePage=0;return render();}
    if (action==='report-queue-page') {report.queuePage=(report.queuePage||0)+Number(button.dataset.delta);return render();}
    if (action==='report-select-counterparty') {
      report.lockNames.add(button.dataset.v);render();
      Array.from(document.querySelectorAll('[data-lock-name]')).find(el=>el.value===button.dataset.v)?.scrollIntoView({block:'center'});
      return;
    }
    if (action==='report-dates-close') {report.dateReview=null;return render();}
    if (action==='report-saved-list'&&report.savedList?.scope===reportDraftKey()) {
      report.preview=report.savedList;return render();
    }
    if (action==='report-preview-close') {report.preview=null;report.error='';return render();}
    if (action==='report-preview-page') {report.preview.page+=Number(button.dataset.delta);return render();}
    if (action==='report-operation-open') {report.operation=button.dataset.id;return render();}
    if (action==='report-operation-close') {report.operation='';return render();}
    if (action==='report-history-details') {
      var entry=(report.history||[]).find(function (row) {return row.id===button.dataset.id;});
      if (entry) report.preview=Object.assign({},entry,{page:0,readOnly:true});
      return render();
    }
    const picked=new Set(Array.from(document.querySelectorAll('[data-match-id]:checked'),el=>el.value));
    var article=$('[data-report-field="article"]')?.value;
    var selected=[...document.querySelectorAll('[data-report-project]:checked:not(:disabled)')].map(function (box) {return box.value;});
    var operation=report.operation?{
      counterparty:$('#report-operation-name')?.value.trim()||'',
      article:$('#report-operation-article')?.value||'',
      project:$('#report-operation-project')?.value||''
    }:null;
    report.busy=true;report.error='';report.notice='';report.savedList=null;render();
    try {
      if (action==='report-dates-review') {
        var year=report.year, scope=reportDraftKey();
        var bounds=reportYearRange();
        var source=await reportSource(bounds);
        if (scope!==reportDraftKey()||!canUseReports()) return;
        var projects=reportsProjectData(), chosen=new Set(selected.concat([...projects.dated]));
        var rows=KCReports.projectDateSuggestions(source,S.meta.projects,[...chosen]);
        var staged=new Map(reportDraft().items.filter(function (item) {return item.kind==='project-date';}).map(function (item) {return [item.name,item.fields];}));
        rows.forEach(function (row) {
          var fields=staged.get(row.name);
          if (!row.start&&fields?.start) row.proposedStart=fields.start;
          if (!row.due&&fields?.due) row.proposedDue=fields.due;
        });
        report.dateReview={year:year,rows:rows};
      } else if (action==='report-dates-stage'&&report.dateReview) {
        var draft=reportDraft();
        report.dateReview.rows.forEach(function (row) {
          var start=row.start||row.proposedStart, due=row.due||row.proposedDue;
          if (start&&due&&start>due) throw new Error('Дата окончания раньше начала: '+row.name);
        });
        report.dateReview.rows.forEach(function (row) {
          var fields={};
          if (!row.start&&row.proposedStart) fields.start=row.proposedStart;
          if (!row.due&&row.proposedDue) fields.due=row.proposedDue;
          draft.items=draft.items.filter(function (item) {return item.kind!=='project-date'||item.name!==row.name;});
          if (Object.keys(fields).length) draft.items.push({id:KC.uid(),kind:'project-date',name:row.name,fields:fields,label:'Даты проекта · '+row.name});
        });
        storeReportDraft(draft);
        report.dateReview=null;report.notice='Даты добавлены в черновик. Проверьте и сохраните их в базу.';
      } else if (action==='report-names') {
        var mode=S.mode,user=Remote.user;
        var data=await Promise.all([reportSource(),contactRepo().list()]);
        if (S.mode!==mode||Remote.user!==user||!canUseReports()) return;
        var draft=reportDraft(), stored=draft.groups||[], protectedNames=new Set();
        draft.items.filter(function (item) {return item.kind==='names';}).forEach(function (item) {item.entries.forEach(function (entry) {protectedNames.add(entry[0]);});});
        var groups=stored.map(function (group) {
          return Object.assign({},group,{rows:group.rows.filter(function (row) {return !protectedNames.has(row.key);})});
        }).filter(function (group) {return group.rows.length;});
        var present=new Set(groups.flatMap(function (group) {return group.rows.map(function (row) {return row.key;});}));
        var candidates=data[0].filter(function (row) {var key=KCContacts.nameKey(row.counterparty);return !protectedNames.has(key)&&!present.has(key);});
        groups=groups.concat(KCContacts.counterpartiesPlan(candidates,data[1],{})).sort(function (a,b) {
          return a.rows[0].name.localeCompare(b.rows[0].name,'ru');
        });
        if (contactPage.importing) throw new Error('Дождитесь завершения импорта контактов.');
        contactImport={purpose:'reports',user:user,mode:mode,page:0,existing:data[1],groups:groups};
        saveReportReview();
      } else if (action==='report-preview') await prepareReportPreview();
      else if (action==='report-package-save'&&report.preview&&!report.preview.readOnly) await saveReportPackage();
      else if (action==='report-rollback'||action==='report-rollback-after') await previewReportRollback(button.dataset.id,action==='report-rollback-after');
      else if (action==='report-history'||action==='report-history-more') {
        if (action==='report-history-more') report.historyLimit=(report.historyLimit||30)+30;
        await loadReportJournal();
      } else if (action==='report-draft-remove') {
        var draft=reportDraft();draft.items=draft.items.filter(function (item) {return item.id!==button.dataset.id;});storeReportDraft(draft);
      } else if (action==='report-projects-save') {
        var managedYears=reportsProjectData().policies;
        (reportSettings.years[report.year]||[]).forEach(function (name) {
          if (managedYears.get(name)?.crossing && managedYears.get(name).choice && !selected.includes(name)) selected.push(name);
        });
        stageReportItem({kind:'projects',label:'Состав проектов · '+report.year,year:report.year,projects:selected});
      } else if (action==='report-reviewed') {
        stageReportItem({kind:'review',label:'Проверено · '+button.dataset.v,name:button.dataset.v});
        report.queuePage=0;
      } else if (action==='report-lock'||action==='report-unlock') {
        const lock=action==='report-lock';
        if (!report.lockNames.size||lock&&!article) throw new Error('Проверьте выбор контрагентов и статьи.');
        const title=S.meta.articles.find(a=>a.id===article)?.name;
        stageReportItems([...report.lockNames].map(name=>({kind:lock?'lock':'unlock',name,direction:report.kind,article,
          label:(lock?'Закрепить · '+title:'Снять закрепление')+' · '+name})));
        report.lockNames.clear();
      } else if (action==='report-fill') {
        stageReportItem({kind:'fill',label:'Заполнить пустые статьи по всем правилам · все годы'});
      } else if (action==='report-match') {
        const items=reportMatches().filter(({row})=>picked.has(row.id)).map(({row})=>({
          kind:'match',record:row.id,base:row.updatedAt,project:report.matchProject,
          label:ruDateFull(row.date)+' · '+money(row.amount)+' → '+report.matchProject
        }));
        if (!items.length) throw new Error('Отметьте операции для привязки.');
        stageReportItems(items);
      } else if (action==='report-operation-stage'&&operation&&report.operation) {
        var row=byId(report.operation);
        if (!row) throw new Error('Операция недоступна.');
        if (row.contactId && KCContacts.nameKey(operation.counterparty)!==KCContacts.nameKey(row.counterparty)) operation.contactId='';
        stageReportItem({kind:'operation',label:'Операция · '+ruDate(row.date)+' · '+(row.counterparty||'Без контрагента'),
          record:row.id,base:row.updatedAt||'',fields:operation});
        report.operation='';
      }
    } catch (error) {report.error=error.message;}
    finally {report.busy=false;render();}
  }
  function saveReportReview() {
    if (contactImport?.purpose!=='reports') return;
    var draft=reportDraft();draft.groups=contactImport.groups;storeReportDraft(draft);
  }
  function stageReportNames(index) {
    var plan=contactImport;
    if (!plan || plan.purpose!=='reports') return;
    try {
      if (S.mode!==plan.mode||Remote.user!==plan.user||!canUseReports()) throw new Error('База или аккаунт изменились.');
      var groups=index===null?plan.groups.filter(function (group) {return group.reviewed;}):[plan.groups[index]];
      if (!groups.length) throw new Error('Сначала проверьте нужные группы и добавьте их в черновик.');
      if (groups.some(function (group) {return !group.reviewed&&group.rows.filter(function (row) {return !row.excluded;}).length>1;})) {
        throw new Error('Подтвердите объединение или оставьте имена отдельно.');
      }
      var entries=[];
      KCContacts.importDecisions(groups).forEach(function (item) {
        var name=item.target ? plan.existing.find(function (c) {return c.id===item.target;})?.name : item.name;
        if (name) item.keys.forEach(function (key) {entries.push([key,name]);});
      });
      if (!entries.length) throw new Error('Нет имён для сохранения.');
      stageReportItem({kind:'names',label:'Сверка имён · '+[...new Set(entries.map(function (entry) {return entry[1];}))].slice(0,4).join(', '),entries:entries});
      plan.groups=plan.groups.filter(function (group) {return !groups.includes(group);});
      saveReportReview();
      if (!plan.groups.length) contactImport=null;
      report.error='';
    } catch (error) {report.error=error.message;}
    render();
  }

  var contactTypes = {client:'Клиент',lead:'Лид',supplier:'Контрагент'};
  function cacheContact(c) {
    if (!c) return;
    var index=contactPage.rows.findIndex(row=>row.id===c.id);
    if (index<0) contactPage.rows.push(c);
    else contactPage.rows[index]=c;
  }
  async function autoContact(values,unchanged) {
    var scope=agentScope(), repo=contactRepo();
    var current=()=>scope===agentScope()&&(!CFG.firebase||Remote.ready)&&unchanged();
    if (contactPage.mode!==S.mode || contactPage.loading || contactPage.error ||
        (CFG.firebase && Date.now()-contactPage.loadedAt>60000)) await loadContacts();
    if (!current()) throw new Error('Данные изменились. Повторите сохранение.');
    if (contactPage.mode!==S.mode || contactPage.error) throw new Error('Не удалось проверить контакты. Повторите сохранение.');
    var c=await repo.ensure(contactPage.rows,contactPage.aliases||{},values,current);
    if (!current()) throw new Error('Данные изменились. Повторите сохранение.');
    cacheContact(c);
    return c;
  }
  async function finishPerson(card,lead) {
    if (card.linking) return false;
    var entity=()=>lead?ldCur():S.meta.projects[card.project];
    var fields=entity()?.f;
    if (!fields || fields.contactId || (!fields.client&&!fields.phone)) {card.contactDirty=false;return true;}
    var name=fields.client||'',phone=fields.phone||'';
    card.linking=true;
    try {
      var c=await autoContact({type:lead?'lead':'client',name,phone},()=>{
        var f=entity()?.f;
        return card===(lead?S.lcard:S.pcard)&&f&&!f.contactId&&(f.client||'')===name&&(f.phone||'')===phone;
      });
      if (c) {
        var set=lead?KC.leadSetField:KC.crmSetField,now=KC.nowISO();
        var next=set(entity(),'contactId',c.id,now);
        if (!name && c.name!==c.phone) next=set(next,'client',c.name,now);
        if (!phone && c.phone) next=set(next,'phone',c.phone,now);
        if (lead) S.meta.leads[card.id]=next;
        else S.meta.projects[card.project]=next;
        persist();
      }
      card.contactDirty=false;
      return true;
    } catch (error) {
      if (card!==(lead?S.lcard:S.pcard)) return false;
      toast(error.message);
      return false;
    } finally {card.linking=false;}
  }
  function contactHints(el) {
    if (!el || el.readOnly) return;
    var person=/^(cf|lf|lp)-(client|phone)$/.test(el.id);
    var supplier=el.matches('[data-estimate-supplier],[data-estimate-field="supplier"]');
    if (!person&&!supplier&&el.id!=='f-cp') return;
    if (contactPage.mode!==S.mode || (CFG.firebase && Date.now()-contactPage.loadedAt>60000 && !contactPage.error)) {
      if (!contactPage.loading) loadContacts();
      return;
    }
    if (el.id==='f-cp') return showSug(el.id);
    if (supplier) {
      var options=$('#estimate-supplier-suggestions');
      if (options) options.innerHTML=estimateSupplierOptions(projectEstimates.get(projectEstimateKey())||emptyEstimate(),el.value);
      return;
    }
    $('#inline-contacts')?.remove();
    var rows=KCContacts.nearby(contactPage.rows,contactPage.aliases||{},el.value);
    if (!rows.length) return;
    var box=document.createElement('div');
    box.id='inline-contacts';box.className='list';
    box.innerHTML=rows.map(c=>'<button type="button" class="btn" data-act="contact-suggest" data-source="'+el.id.slice(0,2)+'" data-id="'+esc(c.id)+'">'+esc(c.name)+(c.phone&&c.phone!==c.name?' · '+esc(c.phone):'')+'</button>').join('');
    el.closest('label').after(box);
  }
  function operationContact(name) {
    var key=KCContacts.nameKey(name);
    if (!key || contactPage.mode!==S.mode) return null;
    var alias=contactPage.aliases && Object.hasOwn(contactPage.aliases,key) && contactPage.aliases[key];
    if (alias) return contactPage.rows.find(function (c) {return c.id===alias;}) || null;
    var matches=contactPage.rows.filter(function (c) {return KCContacts.nameKey(c.name)===key;});
    return matches.length===1 ? matches[0] : null;
  }
  function setOperationCounterparty(value) {
    if (KCContacts.nameKey(S.form.counterparty)!==KCContacts.nameKey(value)) {
      S.form.contactId='';
      S.form.materialLock=undefined;
      if(S.form.counterparty)S.form.materialCategory='';
    }
    S.form.counterparty=value;refreshMaterial();
  }
  function canImportCounterparties() {return S.mode==='prod' && teamOwner() && Remote.ready;}
  var contactImport = null;
  async function prepareContactImport() {
    if (!canImportCounterparties() || contactPage.importing) return;
    contactPage.importing=true;contactPage.error='';contactPage.importReport='';
    var user=Remote.user;
    render();
    try {
      var repo=contactRepo();
      var snapshot=await Promise.all([Remote.fs.getDocsFromServer(col('records')),repo.list(),repo.aliases()]);
      if (Remote.user!==user || !canImportCounterparties()) return;
      var records=snapshot[0].docs.map(function (row) {return row.data();});
      contactImport={user:user,groups:KCContacts.counterpartiesPlan(records,snapshot[1],snapshot[2]),page:0};
    } catch (error) {contactPage.error=error.message;}
    finally {contactPage.importing=false;if (S.view==='contacts') render();}
  }
  function importProgressHtml(p) {
    var done=p.created+p.linked+p.failed;
    var percent=Math.floor(100*done/p.total);
    var seconds=Math.floor((Date.now()-p.lastStep)/1000);
    var status=done===p.total?'Обновляем список контактов…':
      !navigator.onLine?'Нет связи. Проверьте подключение к интернету.':
      seconds>=15?'Ждём подтверждения текущей записи · '+seconds+' с':'Сохраняем контакты…';
    return '<div class="row between gap8"><b>Обработано '+done+' из '+p.total+'</b><b>'+percent+'%</b></div>'+
      '<progress aria-label="Обработано контактов" max="'+p.total+'" value="'+done+'"></progress>'+
      '<div class="row wrap gap12"><span>Создано '+p.created+'</span><span>Связано '+p.linked+'</span>'+
      '<span class="'+(p.failed?'neg':'mu')+'">Ошибок '+p.failed+'</span></div>'+
      '<div class="small mu" role="status">'+status+'</div>';
  }
  function updateImportProgress(plan) {
    if (S.view!=='contacts'||plan!==contactImport) return;
    var panel=$('#contact-import-progress');
    if (panel) panel.innerHTML=importProgressHtml(plan.progress);
  }
  async function confirmContactImport() {
    if (!contactImport || contactPage.importing) return;
    var plan=contactImport, timer;
    var valid=()=>contactImport===plan && Remote.user===plan.user && canImportCounterparties();
    try {
      if (!valid()) throw new Error('Войдите под аккаунтом владельца рабочей базы.');
      if (plan.groups.some(needsContactReview)) return showPendingContacts();
      var decisions=KCContacts.importDecisions(plan.groups);
      if (!decisions.length) throw new Error('В импорте нет выбранных контактов.');
      plan.progress={total:decisions.length,created:0,linked:0,failed:0,lastStep:Date.now()};
      contactPage.importing=true;contactPage.error='';render();
      $('#contact-import-progress')?.scrollIntoView({block:'nearest'});
      timer=setInterval(function () {
        if (Date.now()-plan.progress.lastStep>=15000 || !navigator.onLine || plan.offline) updateImportProgress(plan);
        plan.offline=!navigator.onLine;
      },1000);
      var result=await contactRepo().importCounterparties(decisions,valid,function (counts) {
        plan.progress={...counts,lastStep:Date.now()};
        updateImportProgress(plan);
      });
      if (!valid()) return;
      contactPage.importReport='Создано контактов: '+result.created+'. Связано с существующими: '+result.linked+'.'+
        (result.failed?' Не перенесено: '+result.failed+'. Можно открыть новую сверку.':'');
      await loadContacts();
      if (contactImport===plan) contactImport=null;
    } catch (error) {if (contactImport===plan) contactPage.error=error.message;}
    finally {
      clearInterval(timer);
      contactPage.importing=false;
      if (S.view==='contacts') render();
    }
  }
  function contactImportTargets(matches,target,id) {
    var unique=new Map(matches.map(function (c) {return [c.id,c];}));
    if (!unique.size) return '';
    return '<label>Связать с существующим контактом<select class="input" data-contact-import="target" '+id+'>'+
      '<option value="">Создать новую карточку</option>'+Array.from(unique.values()).map(function (c) {
        return '<option value="'+esc(c.id)+'"'+(target===c.id?' selected':'')+'>'+esc(c.name)+'</option>';
      }).join('')+'</select></label>';
  }
  function needsContactReview(group) {
    return !group.reviewed && group.rows.filter(row=>!row.excluded).length>1;
  }
  function showPendingContacts() {
    contactImport.duplicatesOnly=true;
    contactImport.page=0;
    contactPage.error='';
    render();
    $('[data-pending-contact]')?.scrollIntoView({block:'start'});
  }
  function importReview() {
    var plan=contactImport, size=20, first=plan.page*size, isReport=plan.purpose==='reports';
    var query=KCContacts.nameKey(plan.query);
    var displayed=plan.groups.map(function (group,index) {return {group:group,index:index};}).filter(function (entry) {
      if (plan.duplicatesOnly&&entry.group.rows.filter(row=>!row.excluded).length<2) return false;
      return !query || entry.group.rows.some(function (row) {return row.key.includes(query)||KCContacts.nameKey(row.edited).includes(query);});
    });
    plan.page=Math.max(0,Math.min(plan.page,Math.ceil(displayed.length/size)-1));
    first=plan.page*size;
    var pending=isReport?0:plan.groups.filter(needsContactReview).length;
    if (!isReport && plan.duplicatesOnly) displayed.sort((a,b)=>Number(needsContactReview(b.group))-Number(needsContactReview(a.group)));
    var cards=displayed.slice(first,first+size).map(function (entry) {
      var index=entry.index, group=entry.group, groupAttr='data-group="'+index+'"';
      var candidates=group.rows.filter(function (row) {return !row.excluded;});
      var duplicate=candidates.length>1;
      var rows=group.rows.map(function (row,i) {
        var attrs=groupAttr+' data-row="'+i+'"';
        var exclude='<button type="button" class="btn" data-act="contact-import-exclude" '+attrs+'>'+(row.excluded?'Вернуть':'Исключить')+'</button>';
        return '<div class="contact-import-row'+(row.excluded?' mu':'')+'"><div class="row gap8 wrap">'+
          (!row.excluded?'<label class="row gap8"><input type="checkbox" data-contact-import="selected" '+attrs+(row.selected?' checked':'')+'>Выбрать</label>':'')+
          '<b>'+esc(row.name)+'</b><small>'+row.count+' оп.</small>'+exclude+'</div>'+
          (row.excluded || group.merge ? '' : '<label>Итоговое имя<input class="input" maxlength="300" data-contact-import="edited" '+attrs+
            ' value="'+esc(row.edited)+'"'+(row.target?' disabled':'')+'></label>'+contactImportTargets(row.matches,row.target,attrs))+'</div>';
      }).join('');
      var pendingGroup=!isReport&&needsContactReview(group);
      var buttonClass=isReport?'chip':'btn';
      return '<section class="glass contact-import-group"'+(pendingGroup?' data-pending-contact':'')+'><div class="row gap8 wrap">'+
        (duplicate?'<b>'+(isReport?'Возможные дубли':pendingGroup?'Проверьте похожие имена':group.merge?'Будет одна карточка':'Останутся отдельно')+'</b>':'')+
        (duplicate?'<button class="'+buttonClass+(group.merge?' on':pendingGroup?' main':'')+'" data-act="contact-import-merge" '+groupAttr+'>'+(isReport?'Объединить группу':'Объединить в один контакт')+'</button>'+
          '<button class="'+buttonClass+(group.reviewed&&!group.merge?' on':'')+'" data-act="contact-import-separate" '+groupAttr+'>Оставить отдельно</button>':'')+
        '</div>'+rows+(group.merge&&candidates.length?
          '<label>Вариант имени<select class="input" data-contact-import="pickName" '+groupAttr+'><option value="">Выберите вариант</option>'+
            candidates.map(function (row) {return '<option>'+esc(row.name)+'</option>';}).join('')+'</select></label>'+
          '<label>Итоговое имя группы<input class="input" maxlength="300" data-contact-import="name" '+groupAttr+' value="'+esc(group.name)+'"'+(group.target?' disabled':'')+'></label>'+
          contactImportTargets(candidates.flatMap(function (row) {return row.matches;}),group.target,groupAttr):'')+
        (plan.purpose==='reports'?'<button class="btn" data-act="contact-import-stage" '+groupAttr+'>В черновик</button>':'')+'</section>';
    }).join('');
    var pages=Math.ceil(displayed.length/size);
    var selected=plan.groups.reduce(function (sum,group) {
      return sum+group.rows.filter(function (row) {return row.selected&&!row.excluded;}).length;
    },0);
    return (isReport?'<h2>Объединение контрагентов</h2><p class="small mu">Выберите варианты названия и итоговое имя. После сохранения черновика замена применяется к операциям за все годы.</p>'+
      '<button class="btn" data-act="contact-import-duplicates">'+(plan.duplicatesOnly?'Показать всех':'Показать вероятные дубли')+'</button>'+
      '<label>Поиск по названию<input class="input" type="search" id="report-merge-search" value="'+esc(plan.query||'')+'"></label>':
      '<div class="row gap8 wrap"><button class="btn" data-act="contact-import-duplicates">'+(plan.duplicatesOnly?'Показать всех':'Показать вероятные дубли')+'</button>'+
      (pending?'<button class="btn main" data-act="contact-import-next">Проверить дубли · '+pending+' гр.</button>'+
        '<button class="btn" data-act="contact-import-distinct">Оставить все непроверенные отдельно</button>':'<span role="status">Непроверенных дублей нет</span>')+'</div>')+
      '<div class="row gap8 wrap"><button class="btn" data-act="contact-import-cancel">Отмена</button>'+
      '<button class="btn" data-act="contact-import-combine">Объединить выбранные<span id="report-merge-count"> · '+selected+'</span></button>'+
      '<button class="btn main" data-act="contact-import-confirm">'+(plan.purpose==='reports'?'Проверенные группы в черновик':'Подтвердить импорт')+'</button></div>'+
      (!isReport&&plan.duplicatesOnly?'<p class="small">Импорт охватит все страницы, включая скрытые фильтром имена.</p>':'')+
      '<p class="small mu">Сверьте похожие имена. Чтобы собрать свою группу, отметьте нужные строки. Исключённые строки останутся без изменений.</p>'+
      (pages>1?'<div class="row gap8 wrap"><button class="btn" data-act="contact-import-page" data-delta="-1"'+(first===0?' disabled':'')+'>←</button>'+
        '<span>Страница '+(plan.page+1)+' из '+pages+'</span><button class="btn" data-act="contact-import-page" data-delta="1"'+(plan.page+1===pages?' disabled':'')+'>→</button></div>':'')+
      (cards||'<p class="mu">'+(plan.duplicatesOnly?'Похожих имён нет.':'Новых имён для импорта нет.')+'</p>');
  }
  function contactImportAction(action,button) {
    if (action==='contact-import-cancel') {
      saveReportReview();contactImport=null;contactPage.error='';report.error='';return render();
    }
    if (action==='contact-import-confirm') return contactImport?.purpose==='reports' ? stageReportNames(null) : confirmContactImport();
    if (action==='contact-import-stage'&&contactImport?.purpose==='reports') return stageReportNames(Number(button.dataset.group));
    if (!contactImport || contactPage.importing) return;
    var groups=contactImport.groups, group=groups[Number(button.dataset.group)];
    var contactsOnly=contactImport.purpose!=='reports';
    if (contactsOnly && action==='contact-import-next') return showPendingContacts();
    if (contactsOnly && action==='contact-import-distinct') {
      groups.filter(needsContactReview).forEach(item=>{item.reviewed=true;item.merge=false;});
    }
    if (action==='contact-import-duplicates') {
      contactImport.duplicatesOnly=!contactImport.duplicatesOnly;contactImport.page=0;
    }
    if (action==='contact-import-page') contactImport.page+=Number(button.dataset.delta);
    if (action==='contact-import-exclude') {
      var row=group.rows[Number(button.dataset.row)];
      row.excluded=!row.excluded;
      if (contactsOnly && !row.excluded) {group.reviewed=false;group.merge=false;}
      row.selected=false;
      if (group.target && !group.rows.some(function (item) {return !item.excluded&&item.matches.some(function (c) {return c.id===group.target;});})) group.target='';
    }
    if (action==='contact-import-merge' || action==='contact-import-separate') {
      if (contactsOnly && group.merge && action==='contact-import-merge') return;
      group.merge=action==='contact-import-merge';group.reviewed=true;
      if (contactsOnly) {
        group.rows.forEach(item=>{item.selected=false;});
        if (group.merge) {
          var active=group.rows.filter(item=>!item.excluded);
          group.name=active[0].edited;
          group.target=active.find(item=>item.target)?.target||'';
        }
      }
    }
    if (action==='contact-import-combine') {
      var rows=groups.flatMap(function (item) {return item.rows.filter(function (entry) {return entry.selected&&!entry.excluded;});});
      if (rows.length<2) return toast('Отметьте хотя бы два имени.');
      rows.forEach(function (entry) {entry.selected=false;});
      groups.forEach(function (item) {item.rows=item.rows.filter(function (entry) {return !rows.includes(entry);});});
      contactImport.groups=[{rows:rows,name:rows[0].edited,target:(rows.find(function (entry) {return entry.target;})||{}).target||'',merge:true,reviewed:true}]
        .concat(groups.filter(function (item) {return item.rows.length;}));
      if (contactImport.purpose==='reports') {
        const merged=contactImport.groups.shift();
        const visible=contactImport.groups.filter(g=>!contactImport.duplicatesOnly||g.rows.filter(r=>!r.excluded).length>1);
        const anchor=visible[contactImport.page*20];
        contactImport.groups.splice(anchor?contactImport.groups.indexOf(anchor):contactImport.groups.length,0,merged);
      } else contactImport.page=0;
    }
    contactPage.error='';
    if (action==='contact-import-combine' && contactImport.purpose==='reports') contactImport.query='';
    saveReportReview();
    render();
    if (contactsOnly) {
      if (action==='contact-import-merge' || action==='contact-import-combine') {
        var index=action==='contact-import-combine'?0:button.dataset.group;
        $('[data-act="contact-import-merge"][data-group="'+index+'"]')?.closest('section').scrollIntoView({block:'start'});
      } else if (['contact-import-page','contact-import-duplicates','contact-import-separate','contact-import-distinct'].includes(action)) {
        $('#main').scrollIntoView({block:'start'});
      }
    }
  }
  var contactFields = {name:'Имя или организация',phone:'Телефон',messenger:'Мессенджер',address:'Адрес',apartment:'Квартира',intercom:'Домофон',floor:'Этаж',features:'Краткая информация о контакте'};
  var contactPage = {rows:[],mode:'',query:'',type:'',draft:null,before:null,loading:false,error:''};
  var contactPicker = null;
  function contactRepo() {
    var mode = S.mode;
    if (CFG.firebase && !Remote.ready) throw new Error('Для работы с контактами нужен вход в облако.');
    return KCContacts.createRepository({mode:mode,fs:CFG.firebase && Remote.fs,db:Remote.db,local:{
      read:function (key) {return jparse(lsGet('kc.'+mode+'.'+key),{});},
      write:function (key,value) {
        if (!lsSet('kc.'+mode+'.'+key,JSON.stringify(value))) throw new Error('Не удалось сохранить данные.');
        idbFlush();
      }
    }});
  }
  var directoryRead;
  function loadContacts() {
    var scope=agentScope();
    if (directoryRead?.scope===scope) return directoryRead.promise;
    var request={scope:scope};
    directoryRead=request;
    request.promise=readDirectory().finally(()=>{if (directoryRead===request) directoryRead=null;});
    return request.promise;
  }
  async function readDirectory() {
    var mode=S.mode, user=Remote.user;
    contactPage.loading=true; contactPage.error='';
    try {
      var repo=contactRepo(), data=await Promise.all([repo.list(),repo.aliases()]);
      if (mode===S.mode && user===Remote.user && (!CFG.firebase||Remote.ready)) {contactPage.rows=data[0];contactPage.aliases=data[1];contactPage.mode=mode;contactPage.loadedAt=Date.now();
        var before=contactPage.before, latest=before&&data[0].find(c=>c.id===before.id);
        if (latest&&latest.revision>before.revision&&contactPage.draft&&
            ['type',...Object.keys(contactFields)].every(k=>before[k]===contactPage.draft[k])) {
          contactPage.before=latest;
          contactPage.draft={...latest};
        }
      }
    } catch (error) {contactPage.error=error.message;}
    finally {
      contactPage.loading=false;
      if (S.view==='contacts') render();
      if (contactPicker) renderContactPicker();
      else if (contactPage.mode===S.mode && !contactPage.error) contactHints(document.activeElement);
    }
  }
  function contactSearch(query,type) {
    var q=query.trim().toLocaleLowerCase('ru'), digits=q.replace(/\D/g,'');
    if (contactPage.mode!==S.mode) return [];
    return contactPage.rows.filter(function (c) {
      return (type==='person' ? c.type!=='supplier' : !type || c.type===type) &&
        (!q || [c.name,c.phone,c.messenger].join(' ').toLocaleLowerCase('ru').includes(q) ||
          (digits.length>=3 && c.phone.replace(/\D/g,'').includes(digits)));
    }).sort(function (a,b) {return a.name.localeCompare(b.name,'ru');});
  }
  function contactCardList() {
    return contactSearch(contactPage.query,contactPage.type).map(function (c) {
      return '<button class="glass contact-entry" data-act="contact-open" data-id="'+esc(c.id)+'">'+
        '<span class="contact-avatar" aria-hidden="true">'+esc(c.name.slice(0,1).toUpperCase())+'</span>'+
        '<span><b>'+esc(c.name)+'</b><small>'+esc(contactTypes[c.type])+(c.phone?' · '+esc(c.phone):'')+'</small></span></button>';
    }).join('') || '<p class="mu">Контакты не найдены.</p>';
  }
  function contactHistory(c) {
    var linked=new Set(), entries=[];
    Object.entries(S.meta.projects).forEach(function (entry) {
      if (entry[1].f?.contactId!==c.id) return;
      linked.add('project:'+entry[0]); entries.push({name:entry[0],label:'Проект',action:'openproject',attr:'data-p'});
    });
    Object.values(S.meta.leads).forEach(function (lead) {
      if (lead.f?.contactId!==c.id) return;
      linked.add('lead:'+lead.id); entries.push({name:lead.name,label:'Лид',action:'ld-open',attr:'data-id',id:lead.id});
    });
    Object.values(S.meta.tasks).forEach(function (task) {
      if (!task.contactCancelled && linked.has(task.ownerType+':'+task.ownerKey)) entries.push({name:task.title,
        label:'Задача',action:'tk-open',attr:'data-id',id:task.id,at:task.createdAt});
    });
    var aliases=contactPage.aliases||{}, nameKey=KCContacts.nameKey(c.name);
    var soleName=operationContact(c.name)?.id===c.id;
    S.records.forEach(function (record) {
      if (record.deleted || KC.isTransfer(record)) return;
      var key=KCContacts.nameKey(record.counterparty);
      var inferred=Object.hasOwn(aliases,key)?aliases[key]===c.id:soleName&&key===nameKey;
      if (record.contactId===c.id || !record.contactId && inferred) {
        entries.push({name:record.description||record.article||'Операция',label:'Операция',action:'edit',attr:'data-id',id:record.id,at:record.date});
      }
    });
    (c.mentions||[]).forEach(function (row) {
      entries.push({name:row.project,label:'Смета',action:'contact-estimate',attr:'data-p',at:row.at});
    });
    return entries.sort(function (a,b) {return (b.at||'').localeCompare(a.at||'');}).map(function (entry) {
      return '<button class="btn contact-mention" data-act="'+entry.action+'" '+entry.attr+'="'+esc(entry.id||entry.name)+'">'+
        '<small>'+esc(entry.label)+(entry.at?' · '+esc(ruDate(entry.at.slice(0,10))):'')+'</small>'+esc(entry.name)+'</button>';
    }).join('') || '<p class="mu">Связанных карточек пока нет.</p>';
  }
  function profileSections(text) {
    var data=KCContacts.parseProfile(text);
    if (!data) return '<div class="agent-text">'+esc(text)+'</div>';
    return Object.entries(KCContacts.profileFields).map(([key,title])=>
      '<div><b>'+esc(title)+'</b><div class="agent-text">'+esc(data[key])+'</div></div>').join('');
  }
  async function showProfile(c) {
    var box=$('#contact-profile');
    if (!box || !c) return;
    var status;
    try {status=await contactRepo().profileStatus(c);}
    catch (_) {status='unknown';}
    if (!box.isConnected || contactPage.before!==c) return;
    if (status==='applied') {box.innerHTML=profileSections(c.profiling);return;}
    var messages={
      empty:'Добавьте заметку, чтобы получить рекомендации.',
      missing:'Для этой заметки ещё нет задания.',
      waiting:'Задание в очереди «Агенты». Ожидаем новый ответ.',
      refresh:'Ответ уже получен. Откройте карточку заново.',
      unknown:'Не удалось проверить очередь. Проверьте соединение.'
    };
    box.innerHTML='<div role="status">'+messages[status]+'</div>'+
      (['missing','unknown'].includes(status)?'<button class="btn" data-act="contact-profile">Поставить задание переговорщику</button>':'');
  }
  function profileResponseForm(task) {
    var data=KCContacts.parseProfile(task.response);
    return '<label>Вставьте ответ переговорщика в JSON<textarea id="agent-response" class="input" rows="3" placeholder="Или заполните четыре поля ниже">'+
      esc(data?'':task.response)+'</textarea></label>'+
      Object.entries(KCContacts.profileFields).map(([key,title])=>'<label>'+esc(title)+
        '<textarea class="input" rows="3" data-profile-part="'+key+'">'+esc(data?.[key]||'')+'</textarea></label>').join('');
  }
  function profileResponse() {
    var raw=$('#agent-response').value.trim();
    var parts=Object.fromEntries(Array.from(document.querySelectorAll('[data-profile-part]'),el=>[el.dataset.profilePart,el.value.trim()]));
    if (raw && Object.values(parts).some(Boolean)) throw new Error('Проверьте вставленный JSON или очистите его перед заполнением полей.');
    return raw||JSON.stringify(parts);
  }
  async function profileTasks() {
    var repo=contactRepo(), jobs=await repo.jobs();
    if (!jobs.length) return [];
    var byId=new Map((await repo.list()).map(c=>[c.id,c]));
    return jobs.map(job=>{
      var c=byId.get(job.contactId);
      return profileAgentCard({...job,contactName:c?.name,outdated:!c||c.profileRevision!==job.sourceRevision});
    });
  }
  function contactEditor(c, inline) {
    var d=contactPage.draft;
    var fields=Object.entries(contactFields).map(function (pair) {
      var key=pair[0], long=key==='features';
      if (inline && !['name','phone'].includes(key)) return '';
      return '<label'+(long?' class="contact-wide"':'')+'>'+pair[1]+(long ?
        '<textarea class="input" rows="3" maxlength="4000" placeholder="Что важно при общении, о чём договорились" data-contact-field="'+key+'">'+esc(d[key])+'</textarea><small class="mu">После сохранения новой или изменённой заметки переговорщик получит задание в разделе «Агенты».</small>' :
        '<input class="input" '+(key==='phone'?'type="tel" autocomplete="tel" ':'')+'maxlength="300" data-contact-field="'+key+'" value="'+esc(d[key])+'">')+'</label>';
    }).join('');
    return '<div class="contact-form"><label>Тип контакта<select class="input" data-contact-field="type">'+Object.entries(contactTypes).filter(function (pair) {
      return !inline || !contactPicker.type || (contactPicker.type==='supplier' ? pair[0]==='supplier' : pair[0]!=='supplier');
    }).map(function (pair) {
      return '<option value="'+pair[0]+'"'+(d.type===pair[0]?' selected':'')+'>'+pair[1]+'</option>';
    }).join('')+'</select></label>'+fields+'</div><div class="row gap8 wrap">'+
    '<button class="btn main" data-act="contact-save">Сохранить контакт</button>'+
    '</div>'+
    (!inline?'<section class="contact-profile"><h3>Рекомендации переговорщика</h3><div id="contact-profile">'+
      (c?'Проверяем задание…':'Добавьте заметку и сохраните контакт.')+
      '</div></section><section><h3>Связанные карточки</h3><div class="list">'+(c?contactHistory(c):'<p class="mu">Контакт ещё не сохранён.</p>')+'</div></section>':'');
  }
  function viewContacts() {
    var title='<div class="row gap8"><h1 class="h2" style="margin:0">Контакты</h1><button class="iconbtn task-add" data-act="contact-new" aria-label="Новый контакт">'+svg('plus',22)+'</button></div>';
    var error=contactPage.error?'<p class="banner warn" role="alert">'+esc(contactPage.error)+'</p>':'';
    if (contactPage.importing && contactImport?.progress) return '<h1 class="h2">Импорт контактов</h1>'+
      '<section class="glass" id="contact-import-progress">'+importProgressHtml(contactImport.progress)+'</section>';
    if (contactImport) return title+error+importReview();
    if (contactPage.draft && !contactPicker) {
      var c=contactPage.before;
      if (c) queueMicrotask(()=>showProfile(c));
      return title+error+'<div><button class="btn" data-act="contact-back">К контактам</button></div><article class="glass contact-sheet">'+
        '<header><span class="contact-avatar" aria-hidden="true">'+esc((c?.name||'＋').slice(0,1).toUpperCase())+'</span>'+
        '<div><small>'+esc(contactTypes[contactPage.draft.type])+'</small><h2>'+esc(c?.name||'Новый контакт')+'</h2></div></header>'+
        contactEditor(c,false)+'</article>';
    }
    var importer=canImportCounterparties()?'<div><button class="btn" data-act="contact-import"'+
      (contactPage.importing?' disabled':'')+'>'+(contactPage.importing?'Собираем контрагентов…':'Собрать контрагентов из операций')+'</button></div>':'';
    var report=contactPage.importReport?'<p class="small" role="status">'+esc(contactPage.importReport)+'</p>':'';
    return title+error+importer+report+'<label class="sr-only" for="contacts-search">Поиск контактов</label><input id="contacts-search" class="input" type="search" placeholder="Поиск по имени или телефону" value="'+esc(contactPage.query)+'">'+
      '<div class="row gap8 wrap">'+[['','Все'],['client','Клиенты'],['lead','Лиды'],['supplier','Контрагенты']].map(function (pair) {
        return '<button class="chip'+(contactPage.type===pair[0]?' on':'')+'" data-act="contact-filter" data-v="'+pair[0]+'">'+pair[1]+'</button>';
      }).join('')+'</div><div class="list" id="contact-list">'+(contactPage.loading?'<p class="mu">Загружаем контакты…</p>':contactCardList())+'</div>';
  }
  function contactPickButton(source,index,id) {
    return '<button type="button" class="linkbtn contact-pick" data-act="contact-picker" data-source="'+source+'"'+
      (index===null?'':' data-index="'+index+'"')+'>'+ (id?'Контакт привязан · изменить':'Выбрать или добавить контакт')+'</button>';
  }
  function pickerResults() {
    return contactSearch(contactPicker.query,contactPicker.type).slice(0,30).map(function (c) {
      return '<button class="btn contact-mention" data-act="contact-link" data-id="'+esc(c.id)+'">'+esc(c.name)+
        (c.phone?' · '+esc(c.phone):'')+'</button>';
    }).join('') || '<p class="mu">Подходящих контактов нет.</p>';
  }
  function renderContactPicker() {
    var host=$('#contact-picker');
    if (!host) {
      host=document.createElement('dialog'); host.id='contact-picker'; host.className='contact-picker-dialog';
      document.body.appendChild(host);
      host.addEventListener('cancel',function (event) {event.preventDefault();closeContactPicker();});
      host.showModal();
    }
    host.innerHTML='<header class="row between gap8"><b>'+ (contactPicker.type==='supplier'?'Контрагенты':'Контакты')+
      '</b><button class="iconbtn" data-act="contact-picker-close" aria-label="Закрыть">'+svg('close',18)+'</button></header>'+
      (contactPicker.creating?contactEditor(null,true):
      '<input class="input" type="search" id="contact-picker-search" aria-label="Имя или телефон" value="'+esc(contactPicker.query)+'" placeholder="Имя или телефон">'+
      '<div id="contact-picker-results" class="list">'+(contactPage.loading?'Загружаем контакты…':pickerResults())+'</div>'+
      '<button class="btn main" data-act="contact-picker-new">Добавить контакт</button>');
  }
  function closeContactPicker() {
    var host=$('#contact-picker');
    if (host) {host.close();host.remove();}
    contactPicker=null;contactPage.draft=null;contactPage.before=null;
  }
  function draftContact(type,name,phone) {
    contactPage.before=null;contactPage.draft={type:type,name:name||'',phone:phone||'',messenger:'',address:'',apartment:'',intercom:'',floor:'',features:''};
  }
  async function bindContact(c) {
    var pick=contactPicker, now=KC.nowISO();
    if (pick.source==='supplier' || pick.source==='supplierDraft') {
      if (c.type!=='supplier') throw new Error('Для сметы выберите поставщика.');
      if (pick.source==='supplierDraft') {
        var card=S.pcard, draft=card?.estimateDraft;
        if (!draft || projectEstimateKey()!==pick.key) throw new Error('Смета закрыта.');
        draft.supplier=c.name;draft.supplierContactId=c.id;
      } else {
        await updateEstimate(pick.key,pick.revision,function (estimate) {
          var row=estimate?.items[pick.index];
          if (!row || row.inStock || row.status[estimateAssembly] || row.supplier!==pick.original) throw new Error('Позиция сметы изменилась.');
          row.supplier=c.name;row.supplierContactId=c.id;
          return estimate;
        });
        try {await contactRepo().mention(c.id,pick.project);}
        catch (_) {toast('Контрагент привязан. Запись в журнале пока не сохранена.');}
      }
    } else if (pick.source==='operation' && S.form && S.form.type!=='transfer') {
      setField('f-cp',c.name);S.form.contactId=c.id;
    } else if (pick.source==='leadNew' && S.lcard?.isNew) {
      S.lcard.contact=c;
      $('#lp-phone').value=c.phone;$('#lp-client').value=c.name;
    } else if (pick.source==='lead' && ldCur()?.id===pick.key) {
      var lead=KC.leadSetField(ldCur(),'contactId',c.id,now);
      lead=KC.leadSetField(lead,'phone',c.phone,now);
      lead=KC.leadSetField(lead,'client',c.name,now);
      S.meta.leads[lead.id]=lead;persist();
    } else if (pick.source==='project' && S.pcard && pkey()===pick.key) {
      var project=KC.crmSetField(S.meta.projects[pick.key],'contactId',c.id,now);
      project=KC.crmSetField(project,'phone',c.phone,now);
      S.meta.projects[pick.key]=KC.crmSetField(project,'client',c.name,now);persist();
    } else throw new Error('Карточка закрыта.');
    closeContactPicker();
    if (pick.source==='lead') renderLCard();
    if (pick.source==='operation') renderForm();
    if (pick.source==='project'||pick.source.startsWith('supplier')) renderPCard();
  }
  async function contactAction(action,button) {
    if (action==='contact-suggest') {
      var row=contactPage.rows.find(c=>c.id===button.dataset.id);
      if (!row) return;
      var origin=button.dataset.source;
      contactPicker={source:{lp:'leadNew',cf:'project',lf:'lead'}[origin],key:origin==='cf'?pkey():ldCur()?.id};
      $('#inline-contacts')?.remove();
      try {await bindContact(row);} catch (error) {closeContactPicker();toast(error.message);}
      return;
    }
    if (action==='contact-import') return prepareContactImport();
    if (action.startsWith('contact-import-')) return contactImportAction(action,button);
    if (action==='contact-picker-close') return closeContactPicker();
    if (action==='contact-picker') {
      var source=button.dataset.source, supplier=source.startsWith('supplier'), idx=Number(button.dataset.index);
      var estimate=supplier&&projectEstimates.get(projectEstimateKey()), row=estimate?.items?.[idx];
      contactPicker={source:source,index:idx,type:supplier?'supplier':'',
        key:supplier?projectEstimateKey():source==='project'?pkey():ldCur()?.id,revision:estimate?.revision,
        project:supplier?pkey():'',original:row?.supplier||'',query:''};
      var sourceInput=source==='supplierDraft'?$('[data-estimate-field="supplier"]'):source==='supplier'?$('[data-estimate-supplier="'+idx+'"]'):
        $('#'+({lead:'lf-phone',leadNew:'lp-phone',project:'cf-phone',operation:'f-cp'}[source]));
      contactPicker.seed=sourceInput?.value||'';
      renderContactPicker(); $('#contact-picker-search').focus(); return loadContacts();
    }
    if (action==='contact-picker-new') {
      contactPicker.creating=true;
      var seed=contactPicker.query||contactPicker.seed;
      draftContact(contactPicker.type==='supplier'?'supplier':contactPicker.source==='project'||contactPicker.source==='operation'&&S.form?.type==='income'?'client':contactPicker.source==='operation'?'supplier':'lead',
        contactPicker.type==='supplier'||contactPicker.source==='operation'?seed:'',['leadNew','lead','project'].includes(contactPicker.source)?seed:'');
      return renderContactPicker();
    }
    if (action==='contact-link') {
      button.disabled=true;
      try {await bindContact(contactPage.rows.find(function (row) {return row.id===button.dataset.id;}));}
      catch (error) {toast(error.message);}
      finally {button.disabled=false;}
      return;
    }
    if (action==='contact-filter') {contactPage.type=button.dataset.v;return render();}
    if (action==='contact-estimate') {
      openProjectCard(button.dataset.p);
      if (S.pcard) {S.pcard.step='estimate';renderPCard();}
      return;
    }
    if (action==='contact-back') {contactPage.draft=null;contactPage.before=null;return loadContacts();}
    if (action==='contact-new') {draftContact('client');return render();}
    if (action==='contact-open') {
      contactPage.before=contactPage.rows.find(function (row) {return row.id===button.dataset.id;});
      contactPage.draft=Object.assign({},contactPage.before);
      return render();
    }
    if (button.disabled || !contactPage.draft || !['contact-save','contact-profile'].includes(action)) return;
    button.disabled=true;
    try {
      var values={type:contactPage.draft.type};
      Object.keys(contactFields).forEach(function (field) {values[field]=String(contactPage.draft[field]||'').trim();});
      if (!values.name) throw new Error('Укажите имя контакта.');
      if (action==='contact-profile' && !values.features) throw new Error('Заполните краткую информацию о контакте.');
      var repo=contactRepo(), c=contactPage.before, scope=agentScope(), draft=contactPage.draft;
      var enqueue=values.features && (action==='contact-profile'||values.features!==c?.features);
      if (!c || Object.keys(values).some(key=>c[key]!==values[key])) c=await repo.save(c,values);
      var notice='Контакт сохранён.', queued=false;
      if (enqueue && scope===agentScope()) {
        try {
          var job=await repo.requestProfile(c);
          queued=job.status==='waiting';
          if (!queued) notice='Ответ уже получен.';
        } catch (_) {notice='Контакт сохранён. Постановку задания подтвердить не удалось. Проверьте статус в карточке.';}
      }
      if (scope!==agentScope()||draft!==contactPage.draft) return;
      cacheContact(c);contactPage.before=c;contactPage.draft=Object.assign({},c);
      if (contactPicker) return await bindContact(c);
      if (!queued) {toast(notice); $('#toast').style.pointerEvents='none';}
      render();
    } catch (error) {toast(error.message);}
    finally {button.disabled=false;}
  }

  var agentPage = { items: [], selected: null, create: false, loading: false, message: '' };
  function agentScope() { return 'os:' + S.mode + ':' + (Remote.user ? Remote.user.uid : 'local'); }
  var agentCloud;
  function publicationUrl() { return CFG.firebase ? 'content/?storage=cloud' : 'content/'; }
  function canSeePublisherTasks() { return !teamEnabled || teamOwner(); }
  async function loadAgentTasks() {
    var scope = agentScope();
    agentPage.loading = true;
    agentPage.loadedScope = scope;
    agentPage.items = [];
    render();
    try {
      if (!window.KCAgentTasks) throw new Error('Обновите страницу для загрузки заданий.');
      if (CFG.firebase) {
        if (!teamOwner()) throw new Error('Облачная очередь доступна владельцу.');
        if (!agentCloud) agentCloud = await KCPublicationCloud(CFG,function () {
          agentCloud = null;
          agentPage.items = [];
          agentPage.selected = null;
          agentPage.create = false;
          if (S.view === 'agents') render();
        });
        var rows = await agentCloud.listTasks();
        try { rows = rows.concat(await profileTasks()); }
        catch (_) { agentPage.message = 'Задания переговорщика пока недоступны.'; }
        if (agentScope() === scope) agentPage.items = rows.sort(function (a,b) {return b.createdAt.localeCompare(a.createdAt);});
        agentCloud.loadIdentity().catch(function () {});
        return;
      }
      var lists = await Promise.all([KCAgentTasks.get(scope), canSeePublisherTasks() ? KCAgentTasks.get('content') : []]);
      lists.push(await profileTasks());
      if (agentScope() === scope) agentPage.items = lists.flat().sort(function (a,b) { return b.createdAt.localeCompare(a.createdAt); });
    } catch (error) {
      agentPage.message = error.code === 'permission-denied' ?
        'Firestore не разрешил доступ. Проверьте права владельца и публикацию правил очереди.' : error.message;
    }
    finally { agentPage.loading = false; if (S.view === 'agents') render(); }
  }
  function profileAgentCard(job) {
    return Object.assign({},job,{prompt:KCContacts.profilePrompt(job),
      title:[job.title,job.contactName,'Заметка №'+job.sourceRevision,job.outdated?'Устарела':''].filter(Boolean).join(' · '),
      files:[],responseFiles:[],instruction:''});
  }
  function agentFileButtons(files, part) {
    return files.map(function (file, index) {
      return '<button type="button" class="btn agent-file" data-act="agent-download" data-part="' + part + '" data-index="' + index + '">' + esc(file.name) + '</button>';
    }).join('');
  }
  function agentDate(value) {
    return value ? esc(new Date(value).toLocaleString('ru-RU', {dateStyle:'short',timeStyle:'short'})) : '—';
  }
  function viewAgentTasks() {
    var heading = '<div class="row gap8"><h1 class="h2" style="margin:0">Задачи для агентов</h1>' +
      (!CFG.firebase || agentCloud ? '<button class="iconbtn task-add" data-act="agent-new" aria-label="Новое задание">' + svg('plus',22) + '</button>' : '') + '</div>' +
      '<div class="small mu">' + (CFG.firebase ? 'Задания · Firestore · вложения на Google Диске' : 'Тестовые задания и файлы хранятся в этом браузере.') + '</div>' +
      (agentCloud ? '<div class="row gap8 wrap"><button class="btn" data-act="agent-drive"' +
        (agentCloud.hasDrive() ? ' disabled>Google Диск подключён' : '>Подключить Google Диск') + '</button>' +
        (!agentPage.create && !agentPage.selected ? '<button class="btn" data-act="agent-migrate">Перенести задания из браузера</button>' : '') + '</div>' : '') +
      (canSeePublisherTasks() ? '<div><a class="btn" href="' + publicationUrl() + '">Открыть инструменты публикаций</a></div>' : '');
    var message = '<p class="small" role="status" id="agent-message"' + (agentPage.message ? '' : ' hidden') + '>' + esc(agentPage.message) + '</p>';
    var back = '<button type="button" class="btn" data-act="agent-back">К списку</button>';
    if (agentPage.create) return heading + message + '<div>' + back + '</div><div class="glass agent-fields" id="agent-new-fields">' +
      '<label>Агент<select class="input" name="agent" aria-label="Агент">' + Object.entries(KCAgentTasks.agents).map(function (entry) {
        return '<option value="' + entry[0] + '">' + entry[1] + '</option>';
      }).join('') + '</select></label>' +
      '<label>Название<input class="input" name="title" maxlength="160"></label>' +
      '<label>Краткое описание для сотрудника<textarea class="input" name="summary" rows="2" maxlength="1500"></textarea></label>' +
      '<label>Промт или код<textarea class="input" name="prompt" rows="5" maxlength="100000"></textarea></label>' +
      '<label>Файлы задания<input name="files" type="file" multiple></label>' +
      '<label>Ссылка на папку с инструкцией<input class="input" name="instruction" type="url" maxlength="2000" placeholder="https://"></label>' +
      '<button type="button" class="btn primary" data-act="agent-create">Поставить задание</button></div>';
    var task = agentPage.selected;
    if (task) {
      var complete = task.status === 'completed';
      return heading + message + '<div>' + back + '</div><article class="glass agent-fields">' +
        '<h2>' + esc(task.title) + '</h2>' + agentTaskMeta(task) + '<p class="agent-text">' + esc(task.summary) + '</p>' +
        (task.prompt ? '<label>Промт или код<textarea class="input" rows="6" readonly>' + esc(task.prompt) + '</textarea></label>' : '') +
        agentFileButtons(task.files, 'files') +
        (task.instruction ? '<a href="' + esc(task.instruction) + '" target="_blank" rel="noopener noreferrer">Открыть папку с инструкцией</a>' : '') +
        '<h3>Ответ агента</h3>' + agentFileButtons(task.responseFiles, 'responseFiles') +
        (complete ? (task.agent==='negotiator'?profileSections(task.response):task.response ? '<p class="agent-text">' + esc(task.response) + '</p>' : '') +
          (task.target && task.target.type === 'pub07' ? '<a class="btn" href="content/?' + (task.target.cloud ? 'storage=cloud&' : '') + 'agentTask=' + encodeURIComponent(task.id) + '">Открыть результат в проекте</a>' :
            (task.outdated?'<p class="small mu">Ответ относится к предыдущей заметке.</p>':task.resultState === 'applied' ? '<p class="small pos">Рекомендации сохранены в контакте.</p>' :
            task.resultState === 'stale' ? '<p class="small mu">Заметка изменилась. Ответ сохранён в задании.</p>' : task.resultState === 'pending' ? '<p class="small mu">Ответ получен. Действие после выполнения ещё не настроено.</p>' : '')) :
          (task.agent==='negotiator'?profileResponseForm(task):'<label>Текст ответа<textarea id="agent-response" class="input" rows="4" maxlength="100000">' + esc(task.response) + '</textarea></label>') +
          (task.agent==='negotiator'?'':'<label>Файлы ответа<input id="agent-response-files" type="file" multiple></label>')+'<div class="row gap8 wrap">'+
          '<button type="button" class="btn" data-act="agent-save-response">Сохранить ответ</button>' +
          '<button type="button" class="btn primary" data-act="agent-complete">Отметить выполненным</button></div>') + '</article>';
    }
    return heading + message + '<div class="list">' + (agentPage.loading ? '<p class="mu">Загружаем задания…</p>' :
      agentPage.items.map(function (item,index) {
        return '<button type="button" class="glass agent-card" data-act="agent-open" data-index="' + index + '"><b>' + esc(item.title) + '</b>' + agentTaskMeta(item) + '</button>';
      }).join('') || '<p class="mu">Заданий пока нет.</p>') + '</div>';
  }
  function agentTaskMeta(task) {
    return '<div class="row gap8 wrap"><span class="pill">' + esc(task.agent==='negotiator'?'Переговорщик':KCAgentTasks.agents[task.agent]) + '</span><span class="pill agent-status-' +
      task.status + '">' + (task.status === 'completed' ? 'Выполнена' : 'Ожидает') + '</span></div>' +
      '<div class="row gap8 wrap small mu"><span>Поставлена ' + agentDate(task.createdAt) + '</span><span>Выполнена ' + agentDate(task.completedAt) + '</span></div>';
  }
  async function agentAction(action, button) {
    var task = agentPage.selected;
    var message = $('#agent-message');
    if (message) message.hidden = true;
    if (action === 'agent-back') { agentPage.selected = null; agentPage.create = false; agentPage.message = ''; return loadAgentTasks(); }
    if (action === 'agent-new') { agentPage.create = true; agentPage.selected = null; return render(); }
    if (action === 'agent-open') { agentPage.selected = agentPage.items[Number(button.dataset.index)]; return render(); }
    if (action === 'agent-drive') {
      button.disabled = true;
      try {
        await agentCloud.connectDrive();
        button.textContent = 'Google Диск подключён';
      } catch (error) {
        if (message) { message.textContent = error.message; message.hidden = false; }
        button.disabled = false;
      }
      return;
    }
    if (action === 'agent-download') {
      var file = task[button.dataset.part][Number(button.dataset.index)];
      var bytes;
      try { bytes = agentCloud ? await agentCloud.downloadTaskFile(file) : file; }
      catch (error) { if (message) { message.textContent = error.message; message.hidden = false; } return; }
      var url = URL.createObjectURL(bytes), link = document.createElement('a');
      link.href = url; link.download = file.name; link.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      return;
    }
    var controls = Array.from($('#main').querySelectorAll('button[data-act^="agent-"]'));
    controls.forEach(function (control) { control.disabled = true; });
    try {
      if (action === 'agent-migrate') {
        if (!confirm('Перенести задания и вложения из этого браузера в облако?')) return;
        var legacy = (await Promise.all([KCAgentTasks.get(agentScope()),KCAgentTasks.get('content')])).flat();
        var failed = 0;
        for (var entry of legacy) {
          try {
            var stored = await agentCloud.createTask(entry,true);
            if (stored.status === 'waiting' && !stored.response && !stored.responseFiles.length &&
              (entry.response || entry.responseFiles.length)) {
              await agentCloud.saveTaskResponse(stored.id,entry.response,entry.responseFiles,entry.status === 'completed');
            }
          } catch (_) { failed++; }
        }
        agentPage.message = failed ? 'Не перенесено заданий: ' + failed + '. Они остались в браузере.' : 'Перенос завершён. Облачные задания обновлены.';
        return loadAgentTasks();
      }
      if (action === 'agent-create') {
        var field = function (name) { return $('[name="' + name + '"]', $('#agent-new-fields')); };
        var input = {
          agent: field('agent').value, title: field('title').value, summary: field('summary').value,
          prompt: field('prompt').value, files: Array.from(field('files').files), instruction: field('instruction').value
        };
        agentPage.selected = CFG.firebase ? await agentCloud.createTask(input) : await KCAgentTasks.create(agentScope(),input);
        agentPage.create = false;
      } else {
        var response = task.agent==='negotiator'?profileResponse():$('#agent-response').value, files = Array.from($('#agent-response-files')?.files || []);
        var complete = action === 'agent-complete';
        agentPage.selected = task.agent==='negotiator' ? profileAgentCard({...await contactRepo().respond(task.id,response,complete),contactName:task.contactName,outdated:task.outdated}) :
          CFG.firebase ? await agentCloud.saveTaskResponse(task.id,response,files,complete) :
          await KCAgentTasks.saveResponse(task.scope,task.id,response,files,complete);
      }
      agentPage.message = CFG.firebase ? 'Сохранено в Firestore.' : 'Сохранено в этом браузере.';
      if (S.view === 'agents') render();
    } catch (error) {
      if (message) { message.textContent = error.message; message.hidden = false; }
    } finally { controls.forEach(function (control) { control.disabled = false; }); }
  }

  /* ---------- общий рендер и события ---------- */
  var NAV = [['ops', 'Операции', 'ops'], ['projects', 'Проекты', 'proj'], ['leads', 'Лиды', 'lead'], ['contacts', 'Контакты', 'contacts'], ['tasks', 'Задачи', 'task'], ['agents', 'Агенты', 'robot'], ['publications', 'Публикации', 'proj'], ['calendar', 'Календарь', 'calendar'], ['payments','Платежи','payments'], ['catalog', 'Каталог', 'catalog'], ['reports', 'Отчёты', 'reports'], ['payroll','Зарплата','payroll'], ['settings', 'Настройки', 'gear']];
  function render(refreshCatalog) {
    document.documentElement.setAttribute('data-theme', S.theme);
    if (teamEnabled && !Remote.ready) {
      ['#sheet', '#pcard', '#lcard', '#tcard', '#dimp', '#asheet', '#modal', '.hardware-photo-viewer'].forEach(function (selector) {
        var el = $(selector);
        if (el) { if (el.open && el.close) el.close(); else el.remove(); }
      });
      S.form = S.pcard = S.lcard = S.tcard = S.dimp = S.artSheet = S.modal = null;
      $('#root').innerHTML = teamLanding();
      return;
    }
    if (S.view === 'agents' && !agentPage.loading && agentPage.loadedScope !== agentScope()) {
      agentPage.selected = null;
      agentPage.create = false;
      agentPage.items = [];
      agentPage.loadedScope = agentScope();
      queueMicrotask(function () { if (S.view === 'agents') loadAgentTasks(); });
    }
    if (refreshCatalog !== true && S.view === 'catalog' && $('#main [data-catalog-page]')) return;
    renderOps={};
    var body = S.view==='payments'?viewPayments(): S.view === 'projects' ? viewProjects() : S.view === 'leads' ? viewLeads() : S.view === 'tasks' ? viewTasks() : S.view === 'contacts' ? viewContacts() : S.view === 'payroll' ? viewPayroll() : S.view === 'reports' ? viewReports() : S.view === 'agents' ? viewAgentTasks() : S.view === 'calendar' ? viewCalendar() : S.view === 'catalog' ? viewCatalog() : S.view === 'settings' ? viewSettings() : viewOps();
    renderOps=null;
    var nav = '<nav class="nav" aria-label="Разделы">' + NAV.filter(function (n) { return ['reports','payroll','payments'].includes(n[0]) ? canUseReports() : !['publications','agents'].includes(n[0]) || canSeePublisherTasks(); }).map(function (n) { return '<button type="button" class="' + (S.view === n[0] ? 'on' : '') + '" data-act="nav" data-v="' + n[0] + '"' + (n[0] === 'agents' ? ' aria-label="Задачи для агентов"' : '') + '>' + svg(n[2], 22) + n[1] + (n[0] === 'settings' && openDecisionsCount() ? '<span class="badge" role="img" aria-label="Нужно решение по выпискам: ' + openDecisionsCount() + '">' + openDecisionsCount() + '</span>' : '') + '</button>'; }).join('') + '</nav>';
    var fab = S.view === 'ops' ? '<button type="button" class="fab" data-act="newrec" aria-label="Новая операция">' + svg('plus', 26) + '</button>' : '';
    var kb0 = $('#kb'), kbl = kb0 ? kb0.scrollLeft : 0;
    var navBefore = $('.nav'), navLeft = navBefore ? navBefore.scrollLeft : 0, navTop = navBefore ? navBefore.scrollTop : 0;
    $('#root').innerHTML = '<div class="app"><main class="page" id="main">' + body + '</main>' + nav + fab + '</div>';
    var navAfter = $('.nav'); navAfter.scrollLeft = navLeft; navAfter.scrollTop = navTop;
    if (!navBefore && S.view === 'agents') $('.nav .on').scrollIntoView({block:'nearest',inline:'nearest'});
    var kb1 = $('#kb'); if (kb1 && kbl) kb1.scrollLeft = kbl;
    if (S.view === 'ops' && S.sync.text) { var sp = $('#syncpill'); if (sp) sp.textContent = S.sync.text; }
    // Фоновая перерисовка не заменяет активное поле и не сбрасывает курсор.
    var editingProject = $('#pcard input:not([readonly]):focus, #pcard textarea:not([readonly]):focus, #pcard select:focus');
    if (S.pcard && (!editingProject || KC.projectInTrash(S.meta.projects[pkey()]))) renderPCard();
    if (S.lcard) renderLCard();
    if (S.tcard) renderTCard();
    if (S.dimp) renderDImp();
  }
  function refreshOpsParts() {
    var l = $('#list'); if (l) l.innerHTML = listHtml();
    var u = $('#unfilledchip'); if (u) u.textContent = 'Не заполнено: ' + KC.unfilledCount(S.records);
  }
  function onClick(e) {
    var t = e.target.closest('[data-act]'); if (!t) return;
    var a = t.getAttribute('data-act');
    if (teamEnabled && a.indexOf('team-') === 0) return teamClick(a, t);
    if (teamEnabled && !Remote.ready && a !== 'signin') return;
    if(a==='material-lock')return toggleMaterialLock();
    if (a.indexOf('sales-')===0)return salesAction(a,t);
    if(a.startsWith('cash-'))return cashAction(a.slice(5),t);
    if (a.indexOf('pay-')===0)return payAction(a,t);
    if (a.indexOf('report-') === 0) return reportAction(a,t);
    if (a.indexOf('contact-') === 0) return contactAction(a,t);
    if (a.indexOf('agent-') === 0) return agentAction(a, t);
    if (a.indexOf('catalog-') === 0) return catalogAction(a, t);
    if (a === 'pick') { e.preventDefault(); var id = t.getAttribute('data-f'); setField(id, t.getAttribute('data-v')); hideSug(id); nextFocus(id); return; }
    if (a === 'confirmart') { e.preventDefault(); S.form.artSuggested = false; refreshArt(); return; }
    if (a.indexOf('pc-') === 0) { e.preventDefault(); return pcAction(a, t); }
    if (a.indexOf('ld-') === 0) { e.preventDefault(); return ldAction(a, t); }
    if (a.indexOf('tk-') === 0) { e.preventDefault(); return tkAction(a, t); }
    if (a.indexOf('dimp-') === 0) { e.preventDefault(); return dimpAction(a); }
    if (a.indexOf('art-') === 0) { e.preventDefault(); if (a === 'art-open') return openArtSheet(t.getAttribute('data-id')); return artAction(a, t); }
    if (a === 'calendar-mode'&&S.form?.calendar){
      const f=S.form,repeat=t.dataset.v==='repeat';
      if(repeat&&(f.type!=='expense'||f.project.trim()||f.description.trim())){
        f.errors=['Постоянные платежи доступны для расходов без проекта и описания.'];return renderErrs();
      }
      f.recurring=repeat;if(repeat)f.planned=true;
      f.errors=[];return renderForm();
    }
    if (a === 'closeform') return closeForm();
    if (a === 'saveform') return saveForm();
    if (a === 'ftype') { var f = S.form; f.type = t.getAttribute('data-v'); f.errors = []; var cur = f.article ? KC.findArticle(S.meta.articles, f.article) : null; if (f.type !== 'income') f.salesAdvance=false; if (f.type === 'transfer' || f.artSuggested || (cur && (cur.kind === 'expense') !== (f.type === 'expense'))) { f.article = ''; f.artSuggested = false; } renderForm(); return; }
    if (a === 'wallet') { var k = t.getAttribute('data-k'); S.form[k] = t.getAttribute('data-v'); renderForm(); return; }
    if (a === 'planned') { S.form.planned = !S.form.planned; renderForm(); return; }
    if (a === 'deleterec') return deleteRec(S.form.editId);
    if (a === 'closemodal') { S.modal = null; return renderModal(); }
    if (a === 'runstm') {
      var m = S.modal, rows = KC.rowsFromTable(m.table, m.header, m.map).rows;
      // как у кнопки синхронизации: сначала цифры и подтверждение, данные вносятся только после «ОК»
      var pv = previewStatement(m.wallet, rows);
      if (pv.changes && !confirm(previewText({ name: m.name, wallet: m.wallet }, pv))) return toast('Не внесено по вашему отказу. Проверьте колонки или закройте окно.');
      S.modal = null; renderModal(); return applyStatement(m.wallet, rows, m.name);
    }
    e.preventDefault && t.tagName === 'A' && e.preventDefault();
    if (a === 'nav') { var nv = t.getAttribute('data-v'); if (nv === 'publications') { if (canSeePublisherTasks()) location.assign(publicationUrl()); return; } if (nv === 'projects' && S.view !== 'projects') S.anOpen = false; if (nv === 'settings' && S.view !== 'settings') { S.artListOpen = false; S.logOpen = false; } if(nv==='payments')resetPayments(); S.view = nv; if (nv === 'contacts') { render(); return loadContacts(); } if (nv === 'reports'||nv === 'payroll') { render(); return refreshReportHistory(); } if (nv === 'agents') { agentPage.selected = null; agentPage.create = false; agentPage.message = ''; return loadAgentTasks(); } return render(true); }
    if (a === 'calendar-day') {
      calendarDay = t.getAttribute('data-date');
      render();
      var selectedDate = $('.calendar-date.on');
      if (selectedDate) selectedDate.focus();
      return;
    }
    if (a === 'calendar-month') {
      calendarDay = KC.shiftMonth(KC.monthKey(calendarDay || KC.today()), +t.getAttribute('data-n')) + '-01';
      render();
      $('[data-act="calendar-month"][data-n="' + t.getAttribute('data-n') + '"]').focus();
      return;
    }
    if (a === 'adminToggle') return setAdmin(!S.admin);
    if (a === 'artListToggle') { S.artListOpen = !S.artListOpen; return render(); }
    if (a === 'logToggle') { S.logOpen = !S.logOpen; return render(); }
    if (a === 'anToggle') { S.anOpen = !S.anOpen; return render(); }
    if (a === 'anper') { var mode = t.getAttribute('data-v'); if (mode === 'custom') { var pr = KC.periodRange('month'); S.anPeriod = { mode: 'custom', from: S.anPeriod.from || pr.from, to: S.anPeriod.to || KC.today() }; } else S.anPeriod = { mode: mode, from: '', to: '' }; return render(); }
    if (a === 'gocopies') { S.view = 'settings'; S.settingsTab = 'data'; return render(); }
    if (a === 'theme') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; lsSet('kc.theme', S.theme); return render(); }
    if (a === 'month') { S.month = KC.shiftMonth(S.month, +t.getAttribute('data-n')); return render(); }
    if (a === 'type') { S.type = t.getAttribute('data-v'); return render(); }
    if (a === 'unfilled') { S.unfilled = !S.unfilled; return render(); }
    if (a === 'walletstoggle') { S.walletsOpen = !S.walletsOpen; return render(); }
    if (a === 'newrec') return openForm(null);
    if (a === 'edit') { var rec = byId(t.getAttribute('data-id')); if (rec) openForm(rec); return; }
    if (a === 'project-trash-toggle') { S.projectTrashOpen = !S.projectTrashOpen; render(); $('[data-act="project-trash-toggle"]').focus(); return; }
    if (a === 'project-trash-open') return openProjectCard(t.getAttribute('data-p'), true);
    if (a === 'project-restore') return setProjectTrash(t.getAttribute('data-p'), false);
    if (a === 'doneall') { S.doneAll = !S.doneAll; return render(); }
    if (a === 'project-bulk-toggle') {
      projectSelecting = !projectSelecting;
      projectSelection.clear();
      projectBlockedMove = null;
      render();
      $('[data-act="project-bulk-toggle"]').focus();
      return;
    }
    if (a === 'project-bulk-force' && projectBlockedMove) {
      if (confirm('Перенести заблокированные карточки (' + projectBlockedMove.keys.length + ') без проверки обязательных полей?')) {
        return runProjectBulk('move:' + projectBlockedMove.stage, true);
      }
      return;
    }
    if (a === 'project-focus-toggle') {
      var focusKey = t.getAttribute('data-p'), project = S.meta.projects[focusKey];
      var focus = project && project.focus;
      if (updateProjectFocus(focusKey, !(focus && focus.marked), focus && focus.note || '')) { persist(); render(); }
      return;
    }
    if (a === 'projmode') { S.projMode = t.getAttribute('data-v'); return render(); }
    if (a === 'project-new') return toggleProjectForm($('#project-new-form').hidden);
    if (a === 'project-new-cancel') return toggleProjectForm(false);
    if (a === 'openproject') return openProjectCard(t.getAttribute('data-p'));
    if (a === 'clearproject') { S.project = ''; return render(); }
    if (a === 'stab') { S.settingsTab = t.getAttribute('data-v'); return render(); }
    if (a === 'seedcat') { var have = {}; S.meta.articles.forEach(function (x) { have[x.name.toLowerCase()] = 1; }); var sc = KC.sampleCatalog().filter(function (x) { return !have[x.name.toLowerCase()]; }); S.meta.articles = S.meta.articles.concat(sc); addLog('catalog', 'Добавлен тестовый список статей (' + sc.length + ')'); persist(); render(); return toast('Добавлен тестовый список статей'); }
    if (a === 'seed') { var hv = {}; S.meta.articles.forEach(function (x) { hv[x.name.toLowerCase()] = 1; }); S.meta.articles = S.meta.articles.concat(KC.sampleCatalog().filter(function (x) { return !hv[x.name.toLowerCase()]; })); var smp = KC.sampleRecords(); commit({ newRecords: smp }, 'import', 'Добавлены тестовые данные (' + smp.length + ' записей)'); render(); return toast('Добавлены выдуманные тестовые данные'); }
    if (a === 'resetTest') return resetTest();
    if (a === 'datefix') return doDateFix();
    if (a === 'stmsync') return syncStatements();
    if (a === 'stmdiag') return stmDiag();
    if (a === 'stmurlsave') return saveStmUrl();
    if (a === 'stmurlclear') { S.meta.stmUrl = ''; S.meta.stmUrlAt = KC.nowISO(); persist(); render(); toast('Ссылка скрипта удалена'); return; }
    if (a === 'backup') return doBackupJson();
    if (a === 'backupxlsx') return doBackupXlsx();
    if (a === 'teststm') return applyStatement(t.getAttribute('data-w'), KC.sampleStatement(t.getAttribute('data-w')), 'тестовая выписка');
    if (a === 'resolve') return resolveDec(t.getAttribute('data-id'), t.getAttribute('data-c'));
    if (a === 'signin') return remoteSignIn();
    if (a === 'switchmode') {
      var to = S.mode === 'test' ? 'prod' : 'test';
      if (to === 'prod' && !confirm('Перейти на РАБОЧУЮ базу? Все записи будут настоящими.')) return;
      closeContactPicker();
      contactPage.rows=[];contactPage.mode='';contactPage.error='';contactImport=null;report.channelName='';report.lockNames.clear();report.matchProject='';report.savedList=null;report.preview=null;report.dateReview=null;report.operation='';report.history=[];report.historyScope='';
      lsSet('kc.mode', to); load(); watchReports(); render();
      if (Remote.ready) syncNow(); else remoteInit();
      return;
    }
    if (a === 'theme' ) return;
  }
  function onInput(e) {
    if(e.target.id==='cash-filter-article'&&cash?.edit){
      const q=KCContacts.nameKey(e.target.value);
      const matches=cashArticles().filter(a=>KCContacts.nameKey(a).includes(q));
      const selected=cash.edit.article;
      if(selected&&!matches.includes(selected))matches.unshift(selected);
      $('[data-cash-field="article"]').innerHTML=reportOptions([['','Выберите статью'],...matches.map(a=>[a,a])],selected);
      return;
    }
    if(e.target.id==='cash-search'&&cash&&canUseReports()){
      cash.query=e.target.value;$('#cash-templates').innerHTML=cashTemplates(cash.query);return;
    }
    if(e.target.dataset.cashField==='party'&&cash?.edit){
      delete cash.edit.contactId;cash.edit.party=e.target.value;return cashPartyHints(e.target);
    }
    if(e.target.dataset.cashField&&cash?.edit){cash.edit[e.target.dataset.cashField]=e.target.value;return;}
    if(e.target.matches('input:not([type=checkbox])[data-cost],input[data-line]'))return editCost(e.target);
    if (e.target.id==='agent-response' && $('[data-profile-part]')) {
      var parsed=KCContacts.parseProfile(e.target.value);
      if (parsed) {
        document.querySelectorAll('[data-profile-part]').forEach(el=>{el.value=parsed[el.dataset.profilePart];});
        e.target.value='';
      }
      return;
    }
    if (['lp-client','lp-phone'].includes(e.target.id)&&S.lcard) S.lcard.contact=null;
    if (e.target.id!=='f-cp') contactHints(e.target);
    if(e.target.id==='sales-value' && salesEdit){salesEdit.value=e.target.value;$('#sales-error').textContent='';return;}
    if(['year','person','month'].includes(e.target.dataset.payFilter)&&canUseReports()){
      payState[e.target.dataset.payFilter]=e.target.value;
      payState.limit=30;return render();
    }
    var dateField=e.target.dataset.reportDate;
    if (dateField&&report.dateReview&&!e.target.readOnly) {
      report.dateReview.rows[Number(e.target.dataset.row)][dateField]=e.target.value;
      return;
    }
    if (e.target.id==='report-merge-search' && contactImport?.purpose==='reports') {
      contactImport.query=e.target.value;contactImport.page=0;
      var cursor=e.target.selectionStart;
      render();
      var search=$('#report-merge-search');
      search?.focus();search?.setSelectionRange(cursor,cursor);
      return;
    }
    if (e.target.dataset.yearPolicy && canUseReports()) {
      var name=e.target.dataset.yearPolicy,value=e.target.value;
      if (!value) return;
      var base=reportSettings.years[KCReports.policyId(name)]||'';
      stageReportItem({kind:'year-policy',name:name,value:value,base:base,label:name+' · '+(value==='split'?'Разделить по годам':value)});
      return render();
    }
    var facet=e.target.dataset.reportFacet;
    if (facet) {reportFilters[facet]=e.target.value;return render();}
    if (e.target.matches('[data-lock-name]')) {
      if (e.target.checked) report.lockNames.add(e.target.value);
      else report.lockNames.delete(e.target.value);
      return;
    }
    if (e.target.id==='lock-search') {
      const query=KCContacts.nameKey(e.target.value);
      document.querySelectorAll('[data-lock-name]').forEach(box=>{
        box.parentElement.style.display=box.value.includes(query)?'':'none';
      });
      return;
    }
    var reportField=e.target.dataset.reportField;
    if (reportField) {
      report[reportField]=e.target.value;
      if (reportField==='article') return;
      if (reportField==='kind') {report.article='';report.lockNames.clear();}
      if (['year','period','filter','query'].includes(reportField)) report.page=0;
      render();
      if (reportField==='queueSearch') {report.queuePage=0;}
      if (reportField==='query'||reportField==='queueSearch') {
        var search=$('[data-report-field="'+reportField+'"]');search?.focus();search?.setSelectionRange(report[reportField].length,report[reportField].length);
      }
      return;
    }

    var field=e.target.dataset.contactImport;
    if (field && contactImport) {
      var group=contactImport.groups[Number(e.target.dataset.group)];
      var row=group.rows[Number(e.target.dataset.row)];
      if (field==='pickName') { if (e.target.value) {group.name=e.target.value;group.target='';} saveReportReview();return render(); }
      (row||group)[field]=field==='selected'?e.target.checked:e.target.value;
      var count=$('#report-merge-count');
      if (field==='selected' && count) count.textContent=' · '+contactImport.groups.reduce(function (sum,item) {
        return sum+item.rows.filter(function (entry) {return entry.selected&&!entry.excluded;}).length;
      },0);
      saveReportReview();
      if (field==='target') render();
      return;
    }
    if (e.target.dataset.contactField && contactPage.draft) {
      contactPage.draft[e.target.dataset.contactField]=e.target.value;
      return;
    }
    if (e.target.id==='contacts-search') {
      contactPage.query=e.target.value; $('#contact-list').innerHTML=contactCardList(); return;
    }
    if (e.target.id==='contact-picker-search' && contactPicker) {
      contactPicker.query=e.target.value; $('#contact-picker-results').innerHTML=pickerResults(); return;
    }
    var id = e.target.id;
    if (id === 'project-focus-note' && S.pcard) {
      var key = pkey(), project = S.meta.projects[key], focus = project && project.focus;
      var note = e.target.value.trim();
      if (note !== (focus && focus.note || '') && updateProjectFocus(key, !!(focus && focus.marked), note)) scheduleProjectSave();
      return;
    }
    if (['catalog-supplier', 'catalog-unit', 'catalog-variant', 'catalog-date'].includes(id) ||
        (e.target.dataset.catalogExtra != null && e.target.dataset.field === 'variant')) return catalogDraftChange(e.target);
    if (id === 'catalog-query') {
      var state = catalogState();
      state.query = e.target.value;
      requestCatalogSearch(state, state.query);
      state.page = 0;
      $('#catalog-results').innerHTML = catalogResults(state);
      return;
    }
    if (S.pcard && S.pcard.shipmentDraft && (id === 'shipment-name' || id === 'shipment-quantity')) {
      S.pcard.shipmentDraft[id.slice(9)] = e.target.value;
      return;
    }
    if (S.pcard && S.pcard.estimateDraft && e.target.hasAttribute('data-estimate-field')) {
      var draft = S.pcard.estimateDraft, field = e.target.getAttribute('data-estimate-field');
      if (field==='supplier' && draft.supplier!==e.target.value) draft.supplierContactId='';
      draft[field] = e.target.value;
      if (field !== 'quantity') draft.catalogItem = null;
      if (field === 'name' || field === 'article') {
        draft.catalogQuery = e.target.value;
        requestCatalogSearch(catalogState(), draft.catalogQuery);
        renderEstimateCatalogSuggestions();
      }
      return;
    }
    if (id === 'estimate-search' && S.pcard) {
      S.pcard.estimateQuery = e.target.value;
      return filterEstimate(e.target.value);
    }
    if (id && id.indexOf('cf-') === 0 && S.pcard) { cfInput(id.slice(3), e.target); return; }
    if (id && id.indexOf('lf-') === 0 && S.lcard) { ldInput(id.slice(3), e.target); return; }
    if (id && id.indexOf('tf-') === 0 && id !== 'tf-owner' && S.tcard) { tkInput({ 'title': 'title', 'desc': 'desc', 'zone': 'zone', 'due': 'due', 'remind': 'remind', 'comment': 'comment' }[id.slice(3)] || id.slice(3), e.target); return; }
    if (id === 'tq') { S.taskQuery = e.target.value; if ($('#tasklist')) { var keepT = S.taskQuery; render(); var elT = $('#tq'); if (elT) { elT.focus(); elT.setSelectionRange(keepT.length, keepT.length); } } return; }
    if (id === 'lq') { S.leadQuery = e.target.value; if ($('#leadlist')) { var keepL = S.leadQuery; render(); var elL = $('#lq'); if (elL) { elL.focus(); elL.setSelectionRange(keepL.length, keepL.length); } } return; }
    if (id === 'a-name' && S.artSheet) { S.artSheet.name = e.target.value; return; }
    if (id === 'q') { S.query = e.target.value; return refreshOpsParts(); }
    if (id === 'pq') { S.projQuery = e.target.value; var l = $('#projlist'); if (l) { var keep = S.projQuery; render(); var el = $('#pq'); if (el) { el.focus(); el.setSelectionRange(keep.length, keep.length); } } return; }
    if (S.form) onFormInput(e);
  }
  function onChange(e) {
    if(e.target.dataset.cashField&&cash?.edit){cash.edit[e.target.dataset.cashField]=e.target.value;return;}
    if(e.target.dataset.cashFilter&&cash){cash[e.target.dataset.cashFilter]=e.target.value;return render();}
    if(['f-material','f-every','f-until'].includes(e.target.id))return onFormInput(e);
    if(e.target.id==='cost-file'){const file=e.target.files[0];if(file)uploadCost(file);return;}
    if(e.target.matches('select[data-cost],select[data-line],input[type=checkbox][data-cost]'))return editCost(e.target);
    if(e.target.id==='sales-year'||e.target.id==='sales-month'){
      salesPeriod=$('#sales-year').value+'-'+$('#sales-month').value;
      salesEdit=null;return render();
    }
    var t = e.target;
    if (t.id === 'project-focus-note') return cfFlush();
    if (t.hasAttribute('data-project-select')) {
      var key = t.getAttribute('data-project-select');
      if (t.checked) projectSelection.add(key);
      else projectSelection.delete(key);
      projectBlockedMove = null;
      $('#project-bulk-tools').innerHTML = projectBulkHtml();
      return;
    }
    if (t.id === 'project-bulk-action') {
      var action = t.value;
      t.value = '';
      if (action) runProjectBulk(action, false);
      return;
    }
    if (t.id === 'catalog-file') return catalogOpenFile(t.files[0]);
    if (t.id === 'catalog-filter-kind' || t.id === 'catalog-filter-supplier') {
      var state = catalogState();
      state[t.id.slice(15)] = t.value;
      state.page = 0;
      $('#catalog-results').innerHTML = catalogResults(state);
      return;
    }
    if (t.id === 'catalog-query') return;
    if (t.id.indexOf('catalog-') === 0 || t.hasAttribute('data-catalog-extra')) return catalogDraftChange(t);
    if (S.pcard && t.hasAttribute('data-shipment-kind') && !KC.projectInTrash(S.meta.projects[pkey()])) return changeShipmentItem(t, false);
    if (t.hasAttribute('data-invoice-supplier')) {
      var invoice = t.files[0];
      t.value = '';
      if (invoice) pickEstimateInvoice(t, invoice);
      return;
    }
    if (t.hasAttribute('data-estimate-photo-file')) {
      var photo = t.files[0];
      t.value = '';
      if (photo) saveEstimatePhoto(photo, +t.getAttribute('data-estimate-photo-file'));
      return;
    }
    if (t.id === 'project-estimate-file') { var file = t.files[0]; t.value = ''; if (file) loadProjectEstimate(file); return; }
    if (S.pcard && t.hasAttribute('data-estimate-supplier') && !KC.projectInTrash(S.meta.projects[pkey()])) return changeEstimateSupplier(t);
    if (S.pcard && t.hasAttribute('data-estimate-row') && !KC.projectInTrash(S.meta.projects[pkey()])) {
      changeEstimateStatus(t);
      return;
    }
    if (t.id === 'dashfile') { var f4 = t.files[0]; t.value = ''; if (f4) openDImp(f4); return; }
    if (t.id && t.id.indexOf('dimp-sel-') === 0 && S.dimp) { S.dimp.over[+t.id.slice(9)] = t.value; return renderDImp(); }
    if (t.id === 'tf-owner') return tkOwnerChange(t);
    if (t.id && t.id.indexOf('tf-') === 0 && S.tcard) return tkInput(t.id.slice(3), t);
    if (t.getAttribute && t.getAttribute('data-stm')) { var f = t.files[0]; t.value = ''; if (f) openStatementFile(t.getAttribute('data-stm'), f); return; }
    if (t.id === 'an-from' || t.id === 'an-to') { S.anPeriod = { mode: 'custom', from: ($('#an-from') || {}).value || '', to: ($('#an-to') || {}).value || '' }; return render(); }
    if (t.id === 'restorefile') { var f2 = t.files[0]; t.value = ''; if (f2) doRestore(f2); return; }
    if (t.id === 'summaryfile') { var f3 = t.files[0]; t.value = ''; if (f3) doImportSummary(f3); return; }
    if (t.getAttribute && t.getAttribute('data-map') && S.modal) { var v = t.value; S.modal.map[t.getAttribute('data-map')] = v === '' ? undefined : +v; renderModal(); return; }
    if (t.id === 'hdr' && S.modal) { var n = parseInt(t.value, 10); if (n > 0 && n <= S.modal.table.length) { S.modal.header = n - 1; S.modal.map = KC.detectColumns(S.modal.table[n - 1] || []); renderModal(); } return; }
    if (t.id === 'f-cp' && S.form) { setOperationCounterparty(t.value); autoArticle(); }
    if (t.id === 'pc-from' && S.pcard) S.pcard.from = t.value;
    if (t.id === 'pc-to' && S.pcard) S.pcard.to = t.value;
  }
  function onFocusOut(e) {
    if (S.pcard && !e.target.value?.trim() && (e.target.id==='cf-workDays' || e.target.id==='cf-due')) {
      var pm=S.meta.projects[pkey()];
      e.target.value=e.target.id==='cf-workDays'?KC.crmField(pm,'workDays'):KC.crmScheduledDue(pm,projectPaymentData(pkey()).start);
    }
    // Автодата вычисляется заново, в f.prepay остаётся только ручное значение.
    if (e.target.id==='cf-prepay' && S.pcard && !e.target.value)
      e.target.value=projectPaymentData(pkey()).start;
    if (e.target.id==='cf-sum' && S.pcard) e.target.value=contractText(projectPaymentData(pkey()),e.target.value);
    if (S.pcard && S.pcard.estimateRefresh && e.target.closest('#pcard')) {
      var card = S.pcard;
      setTimeout(function () { if (S.pcard === card && card.estimateRefresh) refreshEstimateCard(projectEstimateKey()); }, 180);
    }
    var id = e.target && e.target.id; if (id && (id === 'f-cp' || id === 'f-art' || id === 'f-proj')) setTimeout(function () { hideSug(id); if (id === 'f-art' && S.form) { var el = $('#f-art'); if (el && document.activeElement !== el) {el.value = S.form.article; refreshMaterial();} } }, 150); }
  function onFocusIn(e) {
    if (!e.target.closest('#inline-contacts')) $('#inline-contacts')?.remove();
    if (e.target.id!=='f-cp') contactHints(e.target);
    var id = e.target && e.target.id; if (id && (id === 'f-cp' || id === 'f-art' || id === 'f-proj')) showSug(id); }

  function init() {
    var view = new URLSearchParams(location.search).get('view');
    if (['ops','projects','leads','contacts','tasks','agents','calendar','payments','catalog','reports','payroll','settings'].includes(view)) S.view = view;
    storageInit().then(start);
  }
  function start() {
    load();
    watchReports();
    if (!CFG.firebase && ['reports','payroll'].includes(S.view)) refreshReportHistory();
    if (!CFG.firebase && S.view==='contacts') loadContacts();
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onProjectSubmit);
    if (teamEnabled) document.addEventListener('submit', onTeamSubmit);
    document.addEventListener('dragstart', onDragStart); document.addEventListener('dragend', onDragEnd); document.addEventListener('dragover', onDragOver); document.addEventListener('dragleave', onDragLeave); document.addEventListener('drop', onDrop);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', onFormKey);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', function (e) { if (e.target.closest && e.target.closest('.sug')) e.preventDefault(); });
    // iOS Safari игнорирует user-scalable=no, поэтому щипок и двойное касание гасим отдельно
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (ev) { document.addEventListener(ev, function (e) { e.preventDefault(); }); });
    document.addEventListener('touchmove', function (e) { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
    window.addEventListener('online', function () { S.online = true; render(); scheduleSync(); });
    window.addEventListener('offline', function () { S.online = false; render(); });
    if (CFG.firebase) { setSync('connecting', 'Облако: подключение…'); remoteInit(); } else setSync('local', '');
    if (CFG.sw && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (registration) {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible' && navigator.onLine) registration.update().catch(function () {});
        });
      }).catch(function () {});
    }
    tkSig = tkAlarmSig(); setInterval(tkAlarmTick, 30000);
    render();
    window.KCApp = { S: S, commit: commit, render: render, setAdmin: setAdmin, syncStatements: syncStatements, parseStatementBytes: parseStatementBytes };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
