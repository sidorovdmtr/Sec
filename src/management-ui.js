  var renderOps;
  function managedOps(){
    const p=reportSettings?.management||{};
    if(renderOps?.rows)return renderOps.rows;
    const rows=!Object.keys(p).some(k=>!k.startsWith('cashScale:')&&!k.startsWith('cashChange:')&&!k.startsWith('cashRule:')&&k!=='cashReserve'&&k!=='cashRates')?S.records.filter(r=>r.wallet!=='credit'):Management.calculate(S.records,p,KC.today(),KC.today()).ops;
    if(renderOps)renderOps.rows=rows;
    return rows;
  }
  function mgmtTitle(k){
    if(k.startsWith('cashScale:'))return 'Масштаб календаря · '+KC.monthLabel(k.slice(10));
    if(k.startsWith('cashChange:'))return 'Корректировка платежа';
    if(k==='cashRates'||k==='cashReserve'||k.startsWith('cashRule:'))return 'Платёжный календарь';
    if(/^(staff|payrow|bonus|schedule):/.test(k))return payTitle(k);
    if(k.startsWith('channel:'))return 'Источник · '+k.slice(8);
    if(k.startsWith('budget:'))return 'Бюджет · '+k.slice(7,14)+' · '+k.slice(15);
    if(k.startsWith('article:')){
      const [sign,a]=JSON.parse(k.slice(8));
      return (sign>0?'Приход · ':'Расход · ')+(a||'Без статьи');
    }
    if(k.startsWith('rate:'))return 'Ставка с '+k.slice(5);
    if(k==='alfa'||k==='cash')return 'Зарплата · '+KC.wallet(k).name;
    const r=byId(k.slice(k.indexOf(':')+1));
    return (k.startsWith('interest:')?'Проценты · ':'Операция · ')+(r?mgmtLine(r):'нет записи');
  }
  function mgmtLine(r){
    return [ruDateFull(r.date),money(r.amount,{sign:true}),r.counterparty,r.article,r.project].filter(Boolean).join(' · ');
  }
  function mgmtValue(k,v){
    if(v==null)return '—';
    if(k.startsWith('cashChange:')){const r=JSON.parse(v);return [r.date,r.amount?money(r.amount):''].filter(Boolean).join(' · ');}
    if(k==='cashRates'){const r=JSON.parse(v);if(r.version===2)return 'Монтаж '+r.install/100+'%, кухня '+money(r.kitchen)+', шкаф '+money(r.wardrobe)+', остальные '+money(r.other);return 'Монтаж '+r.install/100+'%, производство '+r.production/100+'%';}
    if(k.startsWith('cashScale:'))return money(v);
    if(k==='cashReserve')return 'Резерв '+money(v);
    if(k.startsWith('cashRule:')){const r=JSON.parse(v);return r.article+' · '+money(r.amount)+' · '+r.date;}
    if(/^(staff|payrow|bonus|schedule):/.test(k))return payValue(k,v);
    if(k.startsWith('channel:'))return v;
    return /^(interest|rate|budget):/.test(k)?money(v):Management.labels[v]||v;
  }
  function mgmtDraft(){
    const p={...reportSettings.management};
    for(const i of reportDraft().items)if(i.kind==='management')p[i.field]=i.value;
    return p;
  }
  function mgmtStage(changes){
    const pending=reportDraft().items.filter(i=>i.kind==='management');
    stageReportItems(changes.map(([field,value])=>{
      const prior=pending.find(i=>i.field===field);
      return {kind:'management',field,value,base:prior?prior.base:(reportSettings.management[field]??null),
        label:mgmtTitle(field)+' → '+mgmtValue(field,value)};
    }));
  }
  function mgmtAction(action,b){
    function amount(v){
      const n=KC.parseMoney(v);
      if(!Number.isSafeInteger(n)||n<0||!String(v).trim())throw Error('Проверьте сумму в рублях.');
      return n;
    }
    if(action==='report-mgmt-clear')mgmtStage([[b.dataset.id,null]]);
    else if(['report-mgmt-lock','report-mgmt-unlock','report-mgmt-budget'].includes(action)){
      const name=Channels.clean($('#channel-name').value);
      if(!name&&action!=='report-mgmt-unlock')throw Error('Укажите источник.');
      report.channelName=name;
      if(action==='report-mgmt-budget'){
        const month=$('#channel-month').value;
        if(!KC.validDate(month+'-01'))throw Error('Укажите месяц.');
        report.budgetMonth=month;
        mgmtStage([[Channels.budget(name,month),amount($('#channel-amount').value)]]);
      }else{
        const boxes=[...document.querySelectorAll('[data-channel-article]:checked')];
        if(!boxes.length)throw Error('Отметьте статьи расходов.');
        mgmtStage(boxes.map(input=>[input.value,action==='report-mgmt-lock'?name:null]));
      }
    }else if(action==='report-mgmt-setup'){
      const parts=$('#mgmt-setup').value.split('|').map(v=>v.trim());
      if(parts.length!==3||!parts.every(Boolean)||!amount(parts[0]))throw Error('Укажите ставку и два списка фамилий через |');
      mgmtStage([['rate:2026-01',amount(parts[0])],['alfa',parts[1]],['cash',parts[2]]]);
    }else if(action==='report-mgmt-rate'){
      const m=$('#mgmt-month').value;
      if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)||m<'2026-01')throw Error('Выберите месяц с января 2026 г.');
      mgmtStage([['rate:'+m,amount($('#mgmt-rate').value)]]);
    }else if(action==='report-mgmt-group'){
      const keys=[...document.querySelectorAll('[data-mgmt-article]:checked')].map(e=>e.value);
      if(!keys.length)throw Error('Отметьте статьи.');
      const code=$('#mgmt-code').value;
      if(keys.some(k=>!mgmtCodes(JSON.parse(k.slice(8))[0]).includes(code)))throw Error('Категория не подходит для направления выбранных статей.');
      mgmtStage(keys.map(k=>[k,code||null]));
    }else if(action==='report-mgmt-row'){
      const r=byId(b.dataset.id),box=b.closest('[data-mgmt-box]'),code=box.querySelector('select').value;
      const changes=[['row:'+r.id,code||null]];
      const input=box.querySelector('input');
      if(input){
        const n=input.value.trim()?amount(input.value):null;
        if(n> -r.amount)throw Error('Проценты превышают платёж.');
        changes.push(['interest:'+r.id,n]);
      }
      mgmtStage(changes);
    }else if(action==='report-mgmt-export')exportExcel('Управленческий отчёт '+reportRange().join(' — '),mgmtSheets(reportsProjectData()));
    else if(action==='report-mgmt-print')window.print();
    else if(action==='report-mgmt-find'){report.findOp=$('#mgmt-search').value;report.opLimit=40;}
    else if(action==='report-mgmt-more')report.opLimit=(report.opLimit||40)+40;
    else if(action==='report-mgmt-audit')report.book='audit';
    else if(action==='report-mgmt-settings'){report.tab=report.book==='channels'?'channels':'management';report.workspace='editor';}
  }
  function mgmtCodes(sign){
    return sign>0?['','op','loan','owner']:['','op','equipment','tax','repay','interest','owner','other'];
  }
  function mgmtOptions(codes,value){
    return reportOptions(codes.map(k=>[k,Management.labels[k]||'По умолчанию']),value||'');
  }
  function mgmtEditor(){
    const p=mgmtDraft(),[from,to]=reportRange(), rows=S.records.filter(Management.actual);
    const groups=new Map();
    for(const r of rows){
      const k=Management.article(r);
      groups.set(k,(groups.get(k)||0)+1);
    }
    const items=rows.filter(r=>r.date>=from&&r.date<=to).map(r=>Management.classify(r,p))
      .filter(x=>report.findOp?KCContacts.nameKey([mgmtLine(x.r),x.r.description,x.r.bankPurpose].join(' ')).includes(KCContacts.nameKey(report.findOp)):
        x.candidate||x.code==='repay'||p['row:'+x.r.id])
      .sort((a,b)=>b.r.date.localeCompare(a.r.date));
    const limit=report.opLimit||40;
    return '<section class="glass report-panel"><h3>Зарплата директора</h3>'+
      '<small>С января 2026 г. · на руки. Укажите ставку в рублях и фамилии для Альфы и наличных через |. Несколько фамилий разделяйте запятой.</small>'+
      '<input class="input" id="mgmt-setup" aria-label="Правило зарплаты" placeholder="Ставка | Альфа | Наличные" value="'+esc(p['rate:2026-01']?[p['rate:2026-01']/100,p.alfa,p.cash].join(' | '):'')+'">'+
      '<button class="btn main" data-act="report-mgmt-setup">В черновик · правило зарплаты</button>'+
      Object.keys(p).filter(k=>k.startsWith('rate:')).sort().map(k=>frow(mgmtTitle(k),money(p[k]))).join('')+
      '<details><summary>Изменить ставку с месяца</summary><input class="input" type="month" id="mgmt-month" min="2026-01"><input class="input" inputmode="decimal" id="mgmt-rate" placeholder="На руки, ₽"><button class="btn" data-act="report-mgmt-rate">В черновик · ставка</button></details></section>'+
      '<section class="glass report-panel"><h3>Классификация статей</h3><small>За все годы. Без назначения считаем операционной, кроме счёта расчётов с ФЛ. Для смешанных статей задайте исключения ниже.</small>'+
      '<div class="mgmt-scroll">'+[...groups.keys()].sort((a,b)=>mgmtTitle(a).localeCompare(mgmtTitle(b),'ru')).map(k=>
        '<label class="report-article"><span><input type="checkbox" data-mgmt-article value="'+esc(k)+'"> '+esc(mgmtTitle(k))+' · '+groups.get(k)+'</span><small>'+esc(mgmtValue(k,p[k]))+'</small></label>').join('')+'</div>'+
      '<select class="input" id="mgmt-code">'+mgmtOptions([...new Set([...mgmtCodes(-1),...mgmtCodes(1)])],'op')+'</select><button class="btn main" data-act="report-mgmt-group">В черновик · выбранные статьи</button></section>'+
      '<section class="glass report-panel"><h3>Кредиты и исключения · '+items.length+'</h3><small>За выбранный период. Без поиска показаны платежи по кредитам, возможные выплаты директору и исключения. Для исключения из зарплаты выберите «Операционная · не зарплата». Проценты укажите по выписке. Ноль означает погашение только основного долга.</small>'+
      '<input class="input" id="mgmt-search" value="'+esc(report.findOp||'')+'" placeholder="Найти операцию по имени, дате или назначению"><button class="btn" data-act="report-mgmt-find">Найти операции</button>'+
      items.slice(0,limit).map(({r,code,candidate,review})=>'<div class="report-article" data-mgmt-box><b>'+esc(mgmtLine(r))+'</b><small>'+esc([KC.wallet(r.wallet)?.name,r.description,r.bankPurpose,Management.labels[code],review?'Проверить зарплату':''].filter(Boolean).join(' · '))+'</small>'+
      '<select class="input">'+mgmtOptions(mgmtCodes(r.amount).concat(candidate?['salary']:[]),p['row:'+r.id])+'</select>'+
      (code==='repay'?'<label>В том числе проценты, ₽<input class="input" inputmode="decimal" value="'+(p['interest:'+r.id]!=null?p['interest:'+r.id]/100:'')+'"></label>':'')+
      '<button class="btn" data-act="report-mgmt-row" data-id="'+esc(r.id)+'">В черновик · операцию</button></div>').join('')+
      (items.length>limit?'<button class="btn" data-act="report-mgmt-more">Показать ещё</button>':'')+'</section>';
  }
  function mgmtData(projects){
    const [from,to]=reportRange(), p=reportSettings.management||{};
    const d=Management.calculate(S.records,p,from,to), t=d.total;
    const period=KC.allocationPeriod(managedOps(),from,to,S.meta.projects);
    const breakdown=reportProjectBreakdown(projectReportSource([],projects).filter(r=>Management.actual(r)&&r.date<=KC.today()),period,projects.policies);
    const checks=[];
    const issue=(title,rows)=>rows.forEach(x=>checks.push([title,typeof x==='string'?x:mgmtLine(x.r)]));
    if(!p['rate:2026-01']&&to>='2026-01-01')issue('Не настроена зарплата',['Редактор базы → Управленческий учёт']);
    issue('Проверить выплату директору',d.history.filter(x=>x.review));
    issue('Нет разбивки кредита',d.lines.filter(x=>x.missing));
    issue('Без статьи',d.lines.filter(x=>!x.r.article));
    issue('Без контрагента',d.lines.filter(x=>!x.r.counterparty));
    issue('Вероятно прямой расход',d.lines.filter(x=>x.code==='op'&&x.r.amount<0&&!x.r.project&&x.r.order));
    issue('Не проверена категория',[...new Set(d.lines.filter(x=>x.unclassified).map(x=>mgmtTitle(Management.article(x.r))))]);
    issue('Нет срока',breakdown.filter(r=>!r.period.valid).map(r=>r.name));
    issue('Нет поступлений',breakdown.filter(r=>!r.income).map(r=>r.name));
    issue('Нет расходов',breakdown.filter(r=>!r.direct).map(r=>r.name));
    issue('Переходящий проект без решения',breakdown.filter(r=>r.span&&!projects.policies.get(r.name)?.choice).map(r=>r.name));
    if(period.unallocated)issue('Не распределено',[money(period.unallocated)]);
    const difference=KC.expenseCheck(managedOps(),S.meta.projects,period).difference;
    if(difference)issue('Расхождение распределения',[money(difference)]);
    const sheets=[];
    const push=(id,name,rows)=>sheets.push({id,name,rows});
    const rub=n=>Number.isFinite(n)?n/100:'—';
    const ratio=(n,v)=>v?Number((n*100/v).toFixed(2)):'—';
    const dictionary={income:'Операционные поступления',direct:'Прямые расходы',gross:'Валовый результат',fixed:'Постоянные расходы',operating:'Операционный результат',equipment:'Оборудование',interest:'Проценты',tax:'Налоги',net:'Управленческая прибыль',received:'Все поступления',spent:'Все выплаты',flow:'Денежный поток',loan:'Получено кредитов',repay:'Кредитные платежи со знаком',owner:'Расчёты с собственником'};
    const timeline=[...d.months,t];
    const byMonth=(keys)=>[['Показатель, ₽',...d.months.map(m=>m.m),'Итого'],...keys.map(k=>[dictionary[k],...timeline.map(x=>rub(x[k]))])];
    push('profit','Финансовый результат',[...byMonth(Object.keys(dictionary).slice(0,9)),['Рентабельность, %',...timeline.map(x=>ratio(x.net,x.income))]]);
    const detail=new Map();
    for(const {r,code,interest} of d.lines){
      const label=code==='op'||code==='other'?(r.amount>0?'Поступления':r.project?'Прямые':'Постоянные'):Management.labels[code];
      if(['loan','repay','salary','owner'].includes(code))continue;
      const name=label+' · '+(r.article||'Без статьи');
      if(!detail.has(name))detail.set(name,new Map());
      const m=r.date.slice(0,7),line=detail.get(name);
      line.set(m,(line.get(m)||0)+r.amount);
    }
    const byArticle=[['Статья со знаком, ₽',...d.months.map(x=>x.m),'Итого']];
    for(const [name,values] of detail){
      byArticle.push([name,...d.months.map(x=>rub(values.get(x.m)||0)),rub([...values.values()].reduce((a,b)=>a+b,0))]);
    }
    const accrual=d.months.map(x=>-(d.payroll.find(v=>v.m===x.m)?.accrued||0));
    const interest=d.months.map(x=>-d.lines.filter(v=>v.code==='repay'&&v.r.date.startsWith(x.m)).reduce((a,b)=>a+b.interest,0));
    for(const [label,values] of [['Начисление директору',accrual],['Проценты в составе платежа',interest]])byArticle.push([label,...values.map(rub),rub(values.reduce((a,b)=>a+b,0))]);
    push('profit','Расшифровка по статьям',byArticle);
    push('owner','Собственник',[['Основание','Долг компании, ₽'],['Расчёты с ФЛ',rub(d.credit)],['Наличные',rub(d.cash)],['Зарплата с января 2026',p['rate:2026-01']?rub(d.debt):'—'],['Сальдо',p['rate:2026-01']?rub(d.credit+d.cash+d.debt):'—']]);
    push('owner','Генеральный директор',[['Месяц','Начислено, ₽','Выплачено, ₽','Долг накопительно, ₽'],...d.payroll.map(x=>[x.m,rub(x.accrued),rub(x.pay),rub(x.debt)])]);
    push('owner','Проверка зарплаты',[['Дата','Счёт','Контрагент','Статья','Выплата, ₽','Решение'],...d.history.filter(x=>x.candidate).map(({r,review,code})=>[r.date,KC.wallet(r.wallet).name,r.counterparty,r.article,rub(-r.amount),review?'Проверить':code==='salary'?'Учтена':'Исключена'])]);
    push('cash','ДДС по операциям',byMonth(Object.keys(dictionary).slice(9)));
    push('cash','Остатки с переводами',[['Счёт','На начало, ₽','Изменение, ₽','На конец, ₽'],...d.closing.map((w,i)=>[w.name,rub(d.opening[i].balance),rub(w.balance-d.opening[i].balance),rub(w.balance)])]);
    push('cash','Кредиты',[['Дата','Контрагент','Платёж, ₽','Проценты, ₽','Основной долг, ₽'],...d.lines.filter(x=>x.code==='repay').map(({r,missing,interest})=>[r.date,r.counterparty,rub(-r.amount),missing?'Уточнить':rub(interest),missing?'—':rub(-r.amount-interest)])]);
    const receipts=new Map();
    managedOps().forEach(r=>{if(Management.actual(r)&&r.amount>0&&r.project)receipts.set(r.project,(receipts.get(r.project)||0)+r.amount);});
    const economics=breakdown.map(x=>{
      const contract=KC.parseMoney(KC.crmField(S.meta.projects[x.name],'sum'));
      const received=receipts.get(x.name)||0;
      return [x.name,x.mode,x.status,rub(contract),rub(x.income),rub(x.direct),rub(x.income-x.direct),rub(x.overhead),rub(x.net),ratio(x.net,x.income),x.period.days||'—',x.period.days?rub(Math.round(x.net/x.period.days)):'—',rub(contract-received)];
    });
    const sort=Number(report.sortProjects||8);
    economics.sort((a,b)=>(sort===-8?-1:1)*((Number(b[Math.abs(sort)])||0)-(Number(a[Math.abs(sort)])||0)));
    push('projects','Экономика проектов',[['Проект','Период','Статус','Договор, ₽','Приход, ₽','Прямые, ₽','Валовый, ₽','Постоянные, ₽','Результат, ₽','Маржа, %','Дни','За день, ₽','Остаток договора, ₽'],...economics]);
    const cost=d.lines.filter(x=>x.r.amount<0).map(x=>x.r);
    const materialGroups=new Map(Object.keys(KCCostPlan.materialLabels).map(id=>[id,{sum:0,count:0}]));
    const materialDetails=[];
    let materialsTotal=0;
    for(const r of cost){
      const id=KCCostPlan.materialGroup(r);
      if(!id)continue;
      const group=materialGroups.get(id);
      group.sum-=r.amount;group.count++;materialsTotal-=r.amount;
      materialDetails.push([r.date,r.project||'Без проекта',KCCostPlan.materialLabels[id],r.article||'—',r.counterparty||'—',rub(-r.amount)]);
    }
    push('materials','Материалы',[['Категория','Сумма, ₽','Платежи'],
      ...[...materialGroups].map(([id,g])=>[KCCostPlan.materialLabels[id],rub(g.sum),g.count]),
      ['Итого',rub(materialsTotal),materialDetails.length]]);
    push('materials','Платежи за материалы',[['Дата','Проект','Категория','Статья','Контрагент','Сумма, ₽'],...materialDetails]);
    for(const [field,title] of [['article','Расходы по статьям'],['counterparty','Контрагенты'],['project','Выплаты по проектам']]){
      const group=new Map();
      for(const r of cost){
        const name=r[field]||'—';
        if(!group.has(name))group.set(name,{sum:0,count:0,months:{},projects:new Set(),articles:new Set()});
        const g=group.get(name),m=r.date.slice(0,7);
        g.sum-=r.amount;g.count++;g.months[m]=(g.months[m]||0)-r.amount;
        if(r.project)g.projects.add(r.project);if(r.article)g.articles.add(r.article);
      }
      push(field==='counterparty'?'parties':'cost',title,[[title,'Сумма, ₽','Доля, %','Платежи','Средний, ₽','В месяц, ₽',...d.months.map(m=>m.m),'Проекты','Статьи'],
        ...[...group].sort((a,b)=>b[1].sum-a[1].sum).map(([name,g])=>[name,rub(g.sum),ratio(g.sum,t.spent),g.count,rub(Math.round(g.sum/g.count)),rub(Math.round(g.sum/d.months.length)),...d.months.map(m=>rub(g.months[m.m]||0)),[...g.projects].join(', '),[...g.articles].join(', ')])]);
    }
    const fixedRow=x=>[x.m,rub(x.fixed),rub(Math.round(x.fixed/new Date(Number(x.m.slice(0,4)),Number(x.m.slice(5)),0).getDate())),ratio(x.gross,x.income),x.gross>0&&x.income?rub(Math.round(x.fixed/(x.gross/x.income))):'—',rub(period.months.find(m=>m.month===x.m)?.unallocated)];
    push('fixed','Постоянные и безубыточность',[['Месяц','Постоянные, ₽','В день, ₽','Валовая маржа, %','Порог поступлений, ₽','Не распределено, ₽'],...d.months.map(fixedRow)]);
    push('fixed','Состав постоянных',[['Статья','Сумма, ₽'],...period.articles.filter(a=>a.fixed).map(a=>[a.name,rub(a.fixed)])]);
    push('audit','Проверка данных',[['Проверка','Детали'],...checks]);
    push('audit','Детализация учёта',[['Дата','Контрагент','Статья','Проект','Сумма, ₽','Категория'],...d.lines.map(({r,code})=>[r.date,r.counterparty,r.article,r.project,rub(r.amount),Management.labels[code]])]);
    const channels=Channels.report(S.meta,p,d);
    push('channels','Каналы заказов',channels.summary);
    push('channels','Каналы по месяцам',channels.detail);
    push('channels','Заказы по каналам',channels.orders);
    return {d,sheets,checks,channels};
  }
  function mgmtSheets(projects){return mgmtData(projects).sheets;}
  function mgmtTable(sheet){
    const [head,...rows]=sheet.rows;
    const fmt=v=>typeof v==='number'?v.toLocaleString('ru-RU',{maximumFractionDigits:2}):esc(v);
    return '<section class="glass report-panel"><h3>'+esc(sheet.name)+'</h3><div class="mgmt-scroll"><table class="mgmt-table"><thead><tr>'+head.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+
      rows.map(row=>'<tr>'+row.map(v=>'<td>'+fmt(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></section>';
  }
  function mgmtReader(projects){
    const book=report.book||'overview';
    const menu=[['overview','Обзор бизнеса'],['profit','Финансовый результат'],['owner','Собственник и зарплата'],['cash','Деньги и кредиты'],['projects','Экономика проектов'],['channels','Каналы заказов'],['materials','Материалы'],['cost','Аналитика выплат'],['parties','Контрагенты'],['fixed','Постоянные расходы'],['audit','Контроль данных'],['operations','Операции с фильтрами']];
    let h='<section class="glass report-panel"><label>Вид отчёта<select class="input" data-report-field="book">'+reportOptions(menu,book)+'</select></label>';
    if(book==='operations')return h+'</section>';
    const {d,sheets,checks,channels}=mgmtData(projects),t=d.total;
    if(!d.months.length)return h+'Период ещё не наступил.</section>';
    const warn=checks.length?'<button class="btn" data-act="report-mgmt-audit">Предварительно · проверить '+checks.length+'</button>':'';
    h+='<small>Вся компания · по '+esc(ruDateFull(d.end))+' · начисление зарплаты за начавшийся месяц целиком</small>'+warn+
      '<div class="row wrap gap8"><button class="btn" data-act="report-mgmt-settings">Настроить учёт</button><button class="btn" data-act="report-mgmt-export">Excel · все разделы</button><button class="btn" data-act="report-mgmt-print">Печать / PDF</button></div></section>';
    if(book==='materials')h+='<p class="small mu">Фактические расходы за период, включая покупки без проекта. Категорию можно изменить в операции. Для старых записей используется название статьи.</p>';
    if(book==='channels')h+=channelChart(channels);
    if(book==='overview'){
      const contracts=sheets.find(s=>s.id==='projects').rows.slice(1).filter(r=>r[2]==='Закрыт'&&typeof r[3]==='number'&&r[3]>0);
      const average=contracts.length?money(Math.round(contracts.reduce((sum,r)=>sum+Math.round(r[3]*100),0)/contracts.length)):'—';
      const max=Math.max(1,...d.months.flatMap(x=>[x.income,x.direct+x.fixed+x.equipment+x.tax+x.interest,Math.abs(x.net)]));
      h+='<section class="glass report-panel"><h3>Управленческий результат</h3><div class="report-form">'+
        [['Поступления',money(t.income)],['Расходы',money(t.income-t.net)],['Прибыль',money(t.net)],['Рентабельность',pct(t.income?t.net/t.income:null)],['Проекты закрыты',sheets.find(s=>s.id==='projects').rows.filter(r=>r[2]==='Закрыт').length],['Средний договор закрытых',average],['Долг по зарплате',reportSettings.management?.['rate:2026-01']?money(d.debt):'Не настроено']].map(([label,v])=>'<div>'+label+'<br><b>'+v+'</b></div>').join('')+'</div>'+
        '<small>Поступления · расходы · результат</small>'+d.months.map(x=>'<details><summary>'+x.m+' · '+money(x.net)+'</summary>'+frow('Поступления',money(x.income))+frow('Расходы',money(x.income-x.net))+frow('Рентабельность',pct(x.income?x.net/x.income:null))+'</details>'+
          '<div>'+[x.income,x.income-x.net,x.net].map((v,i)=>'<div style="height:5px;margin:2px 0;border-radius:4px;background:'+(['#589bf9','#f3ab53',v<0?'#eb6262':'#33b885'][i])+';width:'+Math.abs(v)/max*100+'%"></div>').join('')+'</div>').join('')+'</section>';
    }
    if(book==='profit')h+='<small>Прибыль по поступлениям с начислением зарплаты. Платежи по кредиту без разбивки не уменьшают результат до уточнения процентов.</small>';
    if(book==='owner')h+='<p class="small">Плюс — компания должна вам, минус — вы компании. Выплаты с января 2026 г. включены в накопительный итог. Исправить распознавание можно в настройках учёта.</p>';
    if(book==='projects')h+='<label>Сначала<select class="input" data-report-field="sortProjects">'+reportOptions([['8','Самые прибыльные'],['-8','Самые убыточные'],['9','Высокая маржа'],['10','Самые долгие'],['11','Высокая прибыль в день']],report.sortProjects||'8')+'</select></label>';
    if(book==='audit')h+='<button class="btn" data-act="report-mgmt-settings">Перейти к исправлениям</button>';
    h+=sheets.filter(s=>s.id===book).map(mgmtTable).join('');
    if(book==='projects'){
      const rows=sheets.find(s=>s.id===book).rows.slice(1);
      h+='<section class="glass report-panel"><h3>Точность расчётов</h3>'+rows.map(r=>'<article class="report-article"><b>'+esc(r[0])+'</b>'+reportPlan(r[0])+'</article>').join('')+'</section>';
    }
    return h;
  }
  function channelList(id,p){
    const names=[...Channels.names(S.meta,p).values()].sort((a,b)=>a.localeCompare(b,'ru'));
    return '<datalist id="'+id+'">'+names.map(v=>'<option value="'+esc(v)+'"></option>').join('')+'</datalist>';
  }
  function channelEditor(p){
    const articles=new Map();
    function add(a){if(Channels.key(a))articles.set(Channels.lock(a),Channels.clean(a));}
    S.meta.articles.filter(a=>a.kind==='expense'&&!a.system&&!a.archived).forEach(a=>add(a.name));
    S.records.filter(r=>Management.actual(r)&&r.amount<0).forEach(r=>add(r.article));
    for(const k of Object.keys(p))if(k.startsWith('channel:')&&!articles.has(k))add(k.slice(8));
    const m=report.budgetMonth||reportRange()[0].slice(0,7);
    return '<section class="glass report-panel"><h3>Каналы заказов</h3>'+
      '<label>Источник<input id="channel-name" class="input" list="budget-channels" value="'+esc(report.channelName||'')+'" placeholder="Выберите или введите канал"></label>'+channelList('budget-channels',p)+
      '<small>Выберите статьи расходов. Замок действует за все годы. Каждая статья относится к одному каналу. Смена замка переносит расходы в новый канал.</small>'+
      '<div class="mgmt-scroll">'+[...articles].sort((a,b)=>a[1].localeCompare(b[1],'ru')).map(([k,a])=>
        '<label class="report-article"><span><input type="checkbox" data-channel-article value="'+esc(k)+'"> '+esc(a)+'</span>'+(p[k]?'<small>🔒 '+esc(p[k])+'</small>':'')+'</label>').join('')+'</div>'+
      '<div class="row wrap gap8"><button class="btn main" data-act="report-mgmt-lock">🔒 Закрепить за источником</button><button class="btn" data-act="report-mgmt-unlock">Снять замок</button></div>'+
      '<details><summary>Фактические расходы вручную</summary><p class="small">Сумма заменяет расходы по статьям только для этого канала и месяца. На прибыль и операции не влияет. Для бесплатного канала укажите 0.</p>'+
      '<label>Месяц<input type="month" class="input" id="channel-month" value="'+esc(m)+'"></label><label>Потрачено, ₽<input class="input" id="channel-amount" inputmode="decimal"></label>'+
      '<button class="btn main" data-act="report-mgmt-budget">В черновик · бюджет</button>'+
      Object.keys(p).filter(k=>k.startsWith('budget:')&&p[k]!=null).sort().reverse().map(k=>'<div class="report-article">'+esc(mgmtTitle(k))+' · '+money(p[k])+'<button class="btn" data-act="report-mgmt-clear" data-id="'+esc(k)+'">Убрать сумму</button></div>').join('')+'</details></section>';
  }
  function channelChart(data){
    const metric=report.channelMetric||'income';
    const colors=['#508cff','#ffb254','#1abc9c','#ab82ff','#ed749b','#7cb6c5'];
    const color=i=>colors[i]||'hsl('+Math.round(i*137.5%360)+' 65% 58%)';
    const format=v=>metric==='orders'||metric==='leads'?String(v):money(v);
    return '<section class="glass report-panel"><h3>Распределение по месяцам</h3>'+
      '<select aria-label="Показатель каналов" class="input" data-report-field="channelMetric">'+reportOptions([['income','Поступления'],['orders','Заказы'],['leads','Заявки'],['spend','Расходы на канал']],metric)+'</select>'+
      '<div class="row wrap gap8 small">'+data.rows.map((r,i)=>'<span><b style="color:'+color(i)+'">●</b> '+esc(r.name)+'</span>').join('')+'</div>'+
      data.months.map(m=>{
        const values=data.rows.map(r=>r.series.get(m)[metric]);
        const total=values.reduce((a,b)=>a+(b||0),0);
        const bar=values.map((v,i)=>v?'<span style="background:'+color(i)+';width:'+(v/total*100)+'%"></span>':'').join('');
        return '<details><summary>'+m+' · '+(values.some(v=>v!=null)?format(total):'—')+
          '<span class="channel-bar">'+bar+'</span></summary>'+values.map((v,i)=>v==null?'':frow(esc(data.rows[i].name),format(v)+' · '+pct(total?v/total:null))).join('')+'</details>';
      }).join('')+
      '<small>Заявка — лид в месяце создания. Заказ — один проект по дате договора, затем предоплаты, старта, первой операции или создания. Поступления — по дате оплаты. Цена заявки и заказа равна расходам канала за период, делённым на количество лидов или заказов. При неполном бюджете цена не рассчитывается.</small></section>';
  }
