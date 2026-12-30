  // Правила хранятся в закрытой части журнала. Начисления ведомости не создают операций.
  const payState={tab:'staff',month:'',year:KC.today().slice(0,4),person:'',query:'',scope:'',limit:30};
  function payTitle(field){
    if(field.startsWith('staff:'))return 'Сотрудник';
    if(field.startsWith('schedule:'))return 'График с '+field.slice(-7);
    if(field.startsWith('bonus:'))return 'Корректировка за '+field.slice(-7);
    const r=byId(field.slice(7));
    return 'Выплата · '+(r?mgmtLine(r):'нет записи');
  }
  function payValue(field,v){
    if(field.startsWith('staff:'))return v;
    if(field.startsWith('payrow:'))return v==='skip'?'Исключена':mgmtDraft()['staff:'+v]||'Сотрудник';
    const x=JSON.parse(v);
    if(field.startsWith('bonus:'))return x.name+' · '+money(x.amount)+' · '+x.note;
    return x.name+' · '+(x.amount==null?'По ставке директора':money(x.amount))+
      (x.advance?' · аванс '+money(x.advance)+' ('+x.first+' числа)':'')+' · выплата '+(x.day?x.day+' числа':'без даты');
  }
  function payName(value){
    return String(KCReports.nameAfter(value,reportSettings.names||{})||'').trim().replace(/\s+/g,' ');
  }
  const payArticles=['Зарплата административного персонала','Зарплата производственного персонала'];
  const payKeys=new Set(payArticles.map(a=>KCContacts.nameKey(a)));
  // Единый отбор до любых назначений, включая ручные привязки и директора.
  function payEligible(r,today=KC.today()){
    return r&&Management.actual(r)&&r.amount<0&&r.date<=today&&payKeys.has(KCContacts.nameKey(r.article));
  }
  function payPeople(p,today=KC.today()){
    const people=new Map([['director','Генеральный директор']]);
    const used=new Set();
    function add(id,name){
      const key=KCContacts.nameKey(payName(name));
      if(!key||used.has(key))return;
      used.add(key);people.set(id,name);
    }
    for(const [k,v] of Object.entries(p))if(k.startsWith('staff:')&&v)add(k.slice(6),v);
    for(const r of S.records){
      if(!payEligible(r,today)||!r.counterparty||p['payrow:'+r.id])continue;
      if(Management.classify(r,p).code==='salary')continue;
      const name=payName(r.counterparty),key=KCContacts.nameKey(name);
      if(!key||used.has(key))continue;
      add('auto-'+encodeURIComponent(key),name);
    }
    return people;
  }
  function payrollData(p,year,person,month=payState.month,today=KC.today()){
    const period=month?year+'-'+month:year;
    const contains=m=>m.startsWith(period);
    const people=payPeople(p,today), names=new Map(),paid=new Map(),payments=[],review=[];
    const selected=id=>!person||person===id;
    const monthly=Array.from({length:12},(_,i)=>({month:year+'-'+String(i+1).padStart(2,'0'),plan:0,fact:0}));
    const entries=[],events=[];
    const firstMonth=new Map();
    function start(id,m){if(!firstMonth.has(id)||m<firstMonth.get(id))firstMonth.set(id,m);}
    start('director','2026-01');
    for(const [id,name] of people)if(id!=='director')names.set(KCContacts.nameKey(payName(name)),id);
    for(const k of Object.keys(p))if(p[k]&&/^(schedule|bonus):/.test(k))start(k.split(':')[1],k.slice(-7));

    for(const r of S.records){
      if(!payEligible(r,today)||r.date.slice(0,4)>year)continue;
      const x=Management.classify(r,p),choice=p['payrow:'+r.id];
      const match=names.get(KCContacts.nameKey(payName(r.counterparty)));
      const id=x.code==='salary'?'director':choice||match;
      const m=r.date.slice(0,7);
      if(people.has(id)){
        start(id,m);
        const k=id+':'+m;
        paid.set(k,(paid.get(k)||0)-r.amount);
        if(contains(m)&&selected(id))payments.push({r,id,name:people.get(id)});
      }
      if(contains(m)&&selected(id))review.push({r,id});
    }
    for(const [id,name] of people){
      if(!selected(id))continue;
      let balance=0,schedule={amount:null,day:0,advance:0};
      for(let m=firstMonth.get(id);m&&m<=year+'-12';m=KC.shiftMonth(m,1)){
        const k=id+':'+m;
        if(p['schedule:'+k])schedule=JSON.parse(p['schedule:'+k]);
        const rate=id==='director'?(p['rate:2026-01']!=null?Management.salary(p,m):null):schedule.amount;
        const correction=JSON.parse(p['bonus:'+k]||'null');
        const fact=paid.get(k)||0;
        if(rate===null){
          if(contains(m)&&fact){
            monthly[Number(m.slice(-2))-1].fact+=fact;
            entries.push({name,m,opening:null,rate:null,correction:null,plan:null,fact,balance:null});
          }
          continue;
        }
        const plan=rate+(correction?.amount||0);
        const opening=balance,future=m>today.slice(0,7);
        if(!future)balance+=plan-fact;
        if(!contains(m))continue;
        const month=monthly[Number(m.slice(-2))-1];
        month.plan+=plan;month.fact+=fact;
        if(!plan&&!fact&&!opening&&!correction)continue;
        entries.push({name,m,opening:future?null:opening,rate,correction,plan,fact,balance:future?null:balance});
        const advance=Math.min(schedule.advance,Math.max(0,plan));
        function installment(day,amount,label,threshold){
          if(!amount)return;
          const date=day?m+'-'+String(Math.min(day,new Date(Number(year),Number(m.slice(-2)),0).getDate())).padStart(2,'0'):m;
          const covered=Math.max(0,fact-opening);
          const status=future?'План':covered>=threshold?'Выплачено':!day?'Без даты':date<today?'Просрочено':date===today?'Сегодня':'Ожидается';
          events.push([date,name,label,amount/100,0,status]);
        }
        installment(schedule.first,advance,'Аванс',advance);
        installment(schedule.day,plan-advance,'Расчёт',plan);
      }
    }
    for(const {r,name} of payments)events.push([r.date,name,KC.wallet(r.wallet)?.name||r.wallet,0,-r.amount/100,'Факт']);
    events.sort((a,b)=>a[0].localeCompare(b[0]));
    entries.sort((a,b)=>a.m.localeCompare(b.m)||a.name.localeCompare(b.name,'ru'));
    const last=new Map();
    for(const e of entries)if(e.balance!=null)last.set(e.name,e.balance);
    const balances=[...last.values()];
    const summary=new Map();
    for(const e of entries){
      const line=summary.get(e.name)||{name:e.name,opening:e.opening,plan:0,fact:0,accrued:0,balance:null};
      if(e.plan!=null){line.plan+=e.plan;line.scheduled=true;}
      line.fact+=e.fact;
      if(e.balance!=null){line.accrued+=e.plan;line.balance=e.balance;}
      summary.set(e.name,line);
    }
    payments.sort((a,b)=>a.r.date.localeCompare(b.r.date));
    return {people,monthly:monthly.filter(x=>contains(x.month)),entries,events,review,payments,summary,
      owed:balances.reduce((n,v)=>n+Math.max(0,v),0),over:balances.reduce((n,v)=>n+Math.max(0,-v),0)};
  }
  function paySheets(d){
    return [{name:'Зарплатная ведомость',rows:[['Месяц','Сотрудник','Долг на начало, ₽','Ставка, ₽','Поправка, ₽','План, ₽','Факт, ₽','Долг на конец, ₽','Примечание'],
      ...d.entries.map(e=>[e.m,e.name,e.opening==null?'—':e.opening/100,e.rate==null?'—':e.rate/100,(e.correction?.amount||0)/100,e.plan==null?'—':e.plan/100,e.fact/100,e.balance==null?'—':e.balance/100,e.correction?.note||''])]},
      {name:'График выплат',rows:[['Дата','Сотрудник','Назначение','План, ₽','Факт, ₽','Статус'],...d.events]},
      {name:'План и факт',rows:[['Месяц','План, ₽','Факт, ₽'],...d.monthly.map(x=>[x.month,x.plan/100,x.fact/100])]},
      {name:'Выплаты по операциям',rows:[['Дата','Сотрудник','Выплачено, ₽','Контрагент','Статья','Счёт','Проект'],...d.payments.map(({r,name})=>[r.date,name,-r.amount/100,r.counterparty,r.article,KC.wallet(r.wallet)?.name,r.project])]},
      {name:'Итоги по сотрудникам',rows:[['Сотрудник','Долг на начало, ₽','План периода, ₽','Начислено, ₽','Факт, ₽','Остаток долга, ₽'],
        ...[...d.summary.values()].map(e=>[e.name,e.opening==null?'—':e.opening/100,e.scheduled?e.plan/100:'—',e.balance==null?'—':e.accrued/100,e.fact/100,e.balance==null?'—':e.balance/100])]}];
  }
  function payForm(p,people){
    const choices=reportOptions([['','Новый сотрудник'],...[...people]],payState.person);
    const month=payState.year+'-'+(payState.month||KC.today().slice(5,7));
    return '<section class="glass report-panel"><details><summary>Сотрудники и график выплат</summary>'+
      '<div class="report-panel"><label>Сотрудник<select class="input" id="pay-id">'+choices+'</select></label>'+
      '<label>ФИО нового сотрудника<input class="input" id="pay-name" placeholder="Как в операциях"></label>'+
      '<label>Действует с месяца<input class="input" type="month" id="pay-month" value="'+month+'"></label>'+
      '<label>На руки за месяц, ₽<input class="input" inputmode="decimal" id="pay-rate" placeholder="0 для прекращения начислений"></label>'+
      '<label>День выплаты<input class="input" id="pay-day" type="number" min="1" max="31"></label>'+
      '<label>Аванс, ₽<input class="input" id="pay-advance" inputmode="decimal" placeholder="Необязательно"></label>'+
      '<label>День аванса<input class="input" id="pay-first" type="number" min="1" max="31"></label>'+
      '<small>График повторяется ежемесячно до новой записи. Если такого дня нет, выплата переносится на последнее число месяца. Для директора оставьте ставку пустой — она берётся из управленческого учёта.</small>'+
      '<button class="btn main" data-act="pay-schedule">В черновик · график</button>'+
      '<label>Премия (+) или удержание (−) за выбранный месяц, ₽<input class="input" id="pay-bonus" inputmode="text"></label>'+
      '<label>Причина<input id="pay-note" class="input"></label><small>Одна итоговая поправка за месяц. Для отмены укажите 0.</small>'+
      '<button class="btn" data-act="pay-bonus">В черновик · поправка</button>'+
      Object.keys(p).filter(k=>k.startsWith('schedule:')||k.startsWith('bonus:')).sort().map(k=>'<div class="report-article">'+esc(payTitle(k)+' · '+payValue(k,p[k]))+'</div>').join('')+'</div></details>'+
      '<button class="btn" data-act="pay-director">Настройки зарплаты директора</button></section>';
  }
  function payAction(action,b){
    if(!canUseReports()||report.busy)return;
    const value=id=>$('#pay-'+id)?.value.trim()||'';
    const p=mgmtDraft(),people=payPeople(p);
    report.error='';report.notice='';
    try{
      if(action==='pay-tab'){payState.tab=b.dataset.tab;return render();}
      if(action==='pay-director'){report.workspace='editor';report.tab='management';S.view='reports';return render();}
      if(action==='pay-export')return exportExcel('Зарплатная ведомость '+payState.year+(payState.month?'-'+payState.month:''),paySheets(payrollData(reportSettings.management,payState.year,payState.person)));
      if(action==='pay-search'){payState.query=value('query');payState.limit=30;}
      if(action==='pay-more')payState.limit+=30;
      if(action==='pay-link'){
        const id=b.dataset.id,target=b.closest('article').querySelector('select').value;
        const row=byId(id);
        if(!payEligible(row)||Management.classify(row,p).code==='salary')throw Error('Проверьте операцию и настройки директора.');
        mgmtStage([...(target.startsWith('auto-')&&!p['staff:'+target]?[['staff:'+target,people.get(target)]]:[]),['payrow:'+id,target||null]]);
      }
      if(action==='pay-schedule'||action==='pay-bonus'){
        const name=people.get(value('id'))||value('name'),m=value('month');
        const id=value('id')||[...people].find(([key,n])=>key.startsWith('auto-')&&KCContacts.nameKey(n)===KCContacts.nameKey(name))?.[0];
        if(!name||!/^20\d\d-(0[1-9]|1[0-2])$/.test(m))throw Error('Нужны имя и месяц.');
        if(action==='pay-schedule'){
          const day=Number(value('day')),first=Number(value('first')),director=id==='director';
          const amount=director?null:KC.parseMoney(value('rate')),advance=KC.parseMoney(value('advance')||'0');
          if(!id&&[...people.values()].some(n=>KCContacts.nameKey(n)===KCContacts.nameKey(name)))throw Error('Сотрудник уже есть в списке.');
          if(director&&(value('rate')||!p['rate:2026-01']||m<'2026-01'))throw Error('Ставку директора настройте в управленческом учёте. В графике оставьте сумму пустой.');
          if(!director&&(!Number.isSafeInteger(amount)||amount<0))throw Error('Проверьте ставку.');
          if(!Number.isInteger(day)||day<1||day>31||!Number.isSafeInteger(advance)||advance<0||advance>(director?Management.salary(p,m):amount)||
            (advance&&(!Number.isInteger(first)||first<1||first>=day)))throw Error('Проверьте сумму и день аванса. Аванс должен предшествовать расчёту.');
          const uid=id||KC.uid();
          const until=Object.keys(p).filter(k=>k.startsWith('schedule:'+uid+':')&&k.slice(-7)>m).sort()[0]?.slice(-7);
          for(const [k,v] of Object.entries(p)){
            if(v&&k.startsWith('bonus:'+uid+':')&&k.slice(-7)>=m&&(!until||k.slice(-7)<until)&&amount+JSON.parse(v).amount<0)
              throw Error('Ставка меньше удержания за '+k.slice(-7)+'. Сначала измените удержание.');
          }
          mgmtStage([...(!director&&!p['staff:'+uid]?[['staff:'+uid,name]]:[]),['schedule:'+uid+':'+m,JSON.stringify({name,amount,day,first,advance})]]);
        }else{
          const amount=KC.parseMoney(value('bonus')),note=value('note');
          if(!id||!p['staff:'+id]||id==='director'||!Number.isSafeInteger(amount)||(!note&&amount))throw Error('Выберите сотрудника, сумму и причину. Для директора используйте изменение ставки.');
          const k='bonus:'+id+':'+m;
          const rule=Object.keys(p).filter(a=>a.startsWith('schedule:'+id+':')&&a.slice(-7)<=m).sort().pop();
          if(amount< -(rule?JSON.parse(p[rule]).amount:0))throw Error('Удержание превышает начисление.');
          mgmtStage([[k,amount?JSON.stringify({name,amount,note}):null]]);
        }
      }
    }catch(error){report.error=error.message;toast(error.message);}
    render();
  }
  function viewPayroll(){
    const title='<h1 class="h2">Зарплатная ведомость</h1>';
    if(!canUseReports())return title+'Доступно владельцу';
    if(payState.scope!==reportDraftKey())Object.assign(payState,{scope:reportDraftKey(),person:'',query:'',limit:30,tab:'staff',month:''});
    const head=title+(report.error?'<div class="banner warn">'+esc(report.error)+'</div>':'')+(report.notice?'<div class="banner info">'+esc(report.notice)+'</div>':'');
    if(report.busy)return head+'Обработка…';
    if(report.preview)return head+renderReportPreview();
    const p=reportSettings.management||{},draft=mgmtDraft();
    if(!payPeople(p).has(payState.person))payState.person='';
    const d=payrollData(p,payState.year,payState.person);
    const hasPlan=d.entries.some(e=>e.rate!=null);
    const totals=k=>d.monthly.reduce((n,x)=>n+x[k],0), peak=Math.max(1,...d.monthly.flatMap(x=>[x.plan,x.fact]));
    const years=new Set([payState.year,'2026',KC.today().slice(0,4)]);
    years.add(String(Number(KC.today().slice(0,4))+1));
    S.records.forEach(r=>{if(KC.validDate(r.date))years.add(r.date.slice(0,4));});
    Object.keys(p).filter(k=>k.startsWith('schedule:')||k.startsWith('rate:')).forEach(k=>years.add(k.slice(-7,-3)));
    const months=Array.from({length:12},(_,i)=>{const n=String(i+1).padStart(2,'0');return [n,KC.monthLabel(payState.year+'-'+n).split(' ')[0]];});
    const filters='<div class="pay-filters"><select aria-label="Год" class="input" data-pay-filter="year">'+reportOptions([...years].sort().reverse().map(y=>[y,y]),payState.year)+'</select>'+
      '<select aria-label="Месяц" class="input" data-pay-filter="month">'+reportOptions([['','Весь год'],...months],payState.month)+'</select>'+
      '<select aria-label="Сотрудник" class="input" data-pay-filter="person">'+reportOptions([['','Все сотрудники'],...d.people],payState.person)+'</select></div>';
    const tabs='<div class="pay-tabs">'+[['staff','Сотрудники'],['chart','График'],['settings','Настройки']].map(([key,title])=>
      '<button data-act="pay-tab" data-tab="'+key+'" aria-pressed="'+(payState.tab===key)+'">'+title+'</button>').join('')+'</div>';
    const top=head+'<div class="pay-view">'+tabs;
    if(payState.tab==='settings'){
      const search=KCContacts.nameKey(payState.query);
      const list=d.review.filter(({r})=>!search||KCContacts.nameKey([mgmtLine(r),r.description,r.bankPurpose].join(' ')).includes(search));
      return top+filters+reportDraftPanel()+payForm(draft,payPeople(draft))+
      '<details class="glass report-panel"><summary>Проверить привязки выплат</summary><small>Сотрудники и выплаты определяются по контрагенту и зарплатной статье. Для остальных выберите сотрудника. Директор учитывается по правилам управленческого учёта. Отрицательный остаток означает переплату. Изменения вступят в силу после сохранения общего черновика.</small>'+
      '<input class="input" id="pay-query" placeholder="Поиск по выплатам периода" value="'+esc(payState.query)+'"><button class="btn" data-act="pay-search">Найти выплаты</button>'+
      list.slice(0,payState.limit).map(({r,id})=>'<article class="report-article"><b>'+esc(mgmtLine(r))+'</b><small>'+esc([KC.wallet(r.wallet)?.name,r.description,r.bankPurpose].filter(Boolean).join(' · '))+'</small>'+
      (id==='director'?'Директор':('<small>'+esc(d.people.get(id)||(id==='skip'?'Исключена':'Не распределена'))+'</small><select class="input">'+reportOptions([['','Автоматически'],['skip','Исключить'],...[...d.people].filter(([key])=>key!=='director')],draft['payrow:'+r.id])+'</select><button class="btn" data-act="pay-link" data-id="'+esc(r.id)+'">В черновик · выплату</button>'))+'</article>').join('')+
      (list.length>payState.limit?'<button class="btn" data-act="pay-more">Показать ещё</button>':'')+'</details>'+reportHistoryPanel()+'</div>';
  }
    const missing=d.review.filter(x=>x.id!=='skip'&&!d.people.has(x.id));
    const byName=new Map(),parts=[0,0];
    for(const {name,r} of d.payments){
      if(!byName.has(name))byName.set(name,[]);
      byName.get(name).push(r);
      parts[KCContacts.nameKey(r.article)===KCContacts.nameKey(payArticles[0])?0:1]-=r.amount;
    }
    const stat=(label,value)=>'<div><small>'+label+'</small><b>'+value+'</b></div>';
    const hero='<section class="glass pay-total"><span>Выплачено за период</span><strong>'+money(totals('fact'))+'</strong>'+
      '<div class="pay-split">'+stat('Администрация',money(parts[0]))+stat('Производство',money(parts[1]))+'</div>'+
      (hasPlan?'<div class="pay-split">'+stat('План',money(totals('plan')))+stat('Долг',money(d.owed))+(d.over?stat('Переплата',money(d.over)):'')+'</div><small>План и долг только по заданным ставкам</small>':'')+'</section>';
    const base=top+filters+hero+(missing.length?'<button class="btn" data-act="pay-tab" data-tab="settings">Без сотрудника · '+missing.length+' выплат вне итога</button>':'');
    const end='<button class="btn" data-act="pay-export">Скачать Excel</button></div>';
    if(payState.tab==='chart'){
      return base+'<section class="glass report-panel"><h3>План и факт</h3><small>Синий — план, зелёный — выплачено. Нажмите на месяц для детализации.</small>'+
        d.monthly.map(x=>{
          const events=d.events.filter(e=>e[0].startsWith(x.month));
          const known=d.entries.some(e=>e.m===x.month&&e.rate!=null);
          return '<details class="pay-expand"><summary class="pay-month"><span>'+KC.monthLabel(x.month).slice(0,3)+'</span><span><i style="width:'+100*x.plan/peak+'%"></i><i style="width:'+100*x.fact/peak+'%"></i></span><small>'+(known?money(x.plan):'—')+'<br><b>'+money(x.fact)+'</b></small></summary>'+
            (events.map(([date,name,label,plan,paid,status])=>'<div class="pay-line"><b>'+esc(name)+'</b><strong>'+money((plan||paid)*100)+'</strong><small>'+esc([date.length===10?ruDateFull(date):'Без даты',label,status].join(' · '))+'</small></div>').join('')||'<small>Выплат нет</small>')+'</details>';
        }).join('')+'</section>'+end;
    }
    const staff=[...d.summary.values()].sort((a,b)=>b.fact-a.fact||a.name.localeCompare(b.name,'ru'));
    return base+'<div class="row between"><b>Сотрудники · '+staff.length+'</b><small>Выплачено</small></div>'+
      (staff.map(s=>{
        const rows=byName.get(s.name)||[];
        const balance=s.balance==null?'':s.balance===0?'Расчёт закрыт':(s.balance>0?'Долг ':'Переплата ')+money(Math.abs(s.balance));
        return '<details class="glass pay-actual pay-expand"><summary><span>'+esc(s.name)+'</span><strong>'+money(s.fact)+'</strong><small>'+
          (rows.length?'Выплат · '+rows.length+' · последняя '+ruDateFull(rows.at(-1).date):'Нет выплат')+'</small>'+
          (balance?'<small class="'+(s.balance>0?'neg':'mu')+'">'+balance+'</small>':'')+'</summary>'+
          (s.scheduled?'<div class="pay-split">'+stat('План',money(s.plan))+stat('Начислено',money(s.accrued))+'</div>':'')+
          rows.slice().reverse().map(r=>'<div class="pay-line"><span>'+ruDateFull(r.date)+'</span><b>'+money(-r.amount)+'</b><small>'+esc([r.article,KC.wallet(r.wallet)?.name,r.project].filter(Boolean).join(' · '))+'</small></div>').join('')+
          (s.scheduled?'<details><summary>Начисления по месяцам</summary>'+d.entries.filter(e=>e.name===s.name&&e.rate!=null).map(e=>'<div class="pay-line"><span>'+KC.monthLabel(e.m)+'</span><b>'+money(e.plan)+'</b><small>Ставка '+money(e.rate)+(e.correction?' · '+esc(e.correction.note)+' '+money(e.correction.amount,{sign:true}):'')+'</small></div>').join('')+'</details>':'')+'</details>';
      }).join('')||'<p class="mu">За этот период выплат и начислений нет.</p>')+
      '<small>Учитываются только статьи «'+payArticles.join('» и «')+'».</small>'+end;
  }
