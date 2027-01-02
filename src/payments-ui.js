  function cashChart(d,days){
    const points=Object.entries(d.trend),values=Object.values(d.trend);
    const {min,max,ticks:levels,unit}=KCPayments.balanceAxis(values,d.reserve);
    const y=n=>8+72*(max-n)/(max-min);
    const unitLabel=unit===100?'₽':unit===100000?'тыс. ₽':'млн ₽';
    const axis=levels.map(n=>'<div class="cash-level'+(n===0?' zero':'')+'" style="top:'+100*y(n)/88+'%"><span>'+ (n/unit).toLocaleString('ru-RU',{maximumFractionDigits:2})+'</span></div>').join('');
    let path='M0 '+y(values[0]);
    values.slice(1).forEach((n,i)=>path+=' H'+(320*(i+1)/(values.length-1))+' V'+y(n));
    const intervals=days===7?6:8;
    const ticks=Array.from({length:intervals+1},(_,i)=>{
      const index=Math.round(i*(points.length-1)/intervals);
      const date=points[index][0];
      return '<time datetime="'+date+'" title="'+ruDateFull(date)+'" style="left:'+100*index/(points.length-1)+'%">'+date.slice(8)+'.'+date.slice(5,7)+'</time>';
    }).join('');
    const risk=points.find(([,n])=>n<d.reserve);
    return '<section class="glass cash-box cash-forecast"><div class="row between wrap gap8"><b>Прогноз остатка</b><div class="row gap8">'+[7,30,90].map(n=>cashBtn('range',n+' дн.',String(n),days===n)).join('')+'</div></div>'+
      '<small class="mu">Остаток к '+ruDateFull(points.at(-1)[0])+' · сейчас '+money(d.now)+'</small><strong class="cash-total">'+money(values.at(-1))+'</strong>'+
      '<div class="row between gap8"><b class="pos">'+money(d.incoming,{sign:true})+'</b><b class="neg">'+money(-d.outgoing)+'</b></div>'+
      '<small class="mu">Остаток, '+unitLabel+'</small>'+
      '<div class="cash-trend days-'+days+'">'+ticks+axis+'<svg viewBox="0 0 320 88"  preserveAspectRatio="none" role="img" aria-label="Прогноз остатка по дням"><path d="M0 '+y(d.reserve)+' H320" stroke="var(--warntx)" stroke-dasharray="4 4"/><path d="'+path+'" stroke="var(--acc1)" stroke-width="2.5" fill="none"/></svg></div>'+
      '<div class="row between wrap gap8"><small>Сегодня · '+ruDateFull(points[0][0])+'</small><small style="color:var(--warntx)">Резерв '+money(d.reserve)+'</small></div>'+
      (risk?'<div class="banner warn">Ниже резерва с '+ruDateFull(risk[0])+' · минимум '+money(Math.min(...values))+'</div>':'<small class="pos">Остаток не опускается ниже резерва</small>')+'</section>';
  }
  function cashNorms(s){
    const rates=KCPayments.readRates(cash.ratesBase)||KCPayments.defaults;
    const input=(key,title)=>'<label>'+title+'<input class="input" inputmode="decimal" id="cash-'+key+'" placeholder="Не задано" value="'+String(rates[key]/100).replace('.',',')+'"></label>';
    const pct=n=>(100*n).toLocaleString('ru-RU',{maximumFractionDigits:2})+'%';
    return '<section class="glass cash-box"><b>Норматив прямых расходов · 50% + монтаж</b><small>Проектирование входит в долю. Шкаф — 15 000 ₽, кухня — 25 000 ₽. Остальные изделия — 12 000 ₽. Плановый расчёт Excel имеет приоритет. Если в нём нет строки монтажа, используем ставку от договора.</small>'+
      input('install','Монтаж, % от всего договора')+
      '<b>Производство за проект</b><div class="cash-select">'+input('kitchen','Кухня, ₽')+input('wardrobe','Шкаф, ₽')+input('other','Остальные, ₽')+'</div>'+
      '<small>Материалы = 50% договора − проектирование − производство. Монтаж оплачивается сверх 50%. Пока сумма не определена, резервируем остаток на дату закупки.</small>'+
      cashBtn('rates','Сохранить нормативы','',true)+
      '<div class="row between">'+cashBtn('year','‹','-1')+'<b>Закрытые · '+s.year+'</b>'+cashBtn('year','›','1')+'</div>'+
      (s.count?'<strong class="cash-total">'+pct(s.ratio)+'</strong><span>'+money(s.expenses)+' из '+money(s.total)+'</span><small>Проектов '+s.count+' · договор по поступлениям '+s.derived+' · без расходов '+s.zero+'</small>'+
      s.articles.map(([name,value])=>'<div>'+frow(esc(name),pct(value/s.total))+'<small class="mu">В среднем '+money(Math.round(value/s.count))+' на проект</small><div class="cash-bar" style="width:'+Math.min(100,100*value/s.total)+'%"></div></div>').join(''):'Нет закрытых проектов с известной суммой.')+
      '<small class="mu">Берём год закрытия и операции за весь срок. Без суммы исключено '+s.missing+'. История для сравнения. Она не меняет заданные ставки.</small></section>';
  }
  let cash=null;
  function resetPayments(){
    cash={days:30,year:String(+KC.today().slice(0,4)-1),scope:agentScope(),month:KC.today().slice(0,7),day:'',tab:'month',docs:new Map(),busy:false,filter:'',kind:'',error:'',edit:null};
  }
  async function loadPayments(){
    const state=cash;
    if(!canUseReports()||state.busy)return;
    state.busy=true;state.error='';
    const names=KCPayments.candidates(S.records,S.meta.projects,S.meta.leads,KC.today()).map(x=>x.name);
    const count=names.length;
    const active=()=>S.view==='payments'&&state===cash&&state.scope===agentScope()&&canUseReports();
    const docs=new Map();
    async function readNext(){
      while(active()&&names.length){
        const name=names.shift();
        try{
          const plan=await planRepository(name).read();
          if(!active())return;
          docs.set(name,{plan});
        }catch(e){docs.set(name,{failed:true});}
        const status=$('#cash-load');
        if(active()&&status)status.textContent='Проверено проектов '+docs.size+' из '+count;

      }
    }
    try{
      if(CFG.firebase){
        const settings=await freshlyReadReportSettings();
        if(!active())return;
        reportSettings=settings;
      }
      await Promise.all([readNext(),readNext(),readNext()]);
      if(active()){state.docs=docs;state.loaded=true;}
    }catch(e){state.error='Не удалось обновить настройки платежей. Проверьте подключение.';}
    finally{state.busy=false;if(active()&&S.view==='payments')render();}
  }
  function paymentSalary(settings,month){
    const rows=[],today=KC.today(),first=today.slice(0,7);
    const span=KCPayments.periods(settings,first,month);
    for(let y=+span.first.slice(0,4);y<=+span.last.slice(0,4);y++){
      const data=payrollData(settings,String(y),'','',today);
      const paid=new Map();
      for(const entry of data.entries)paid.set(entry.name+'|'+entry.m,Math.max(0,entry.fact-(entry.opening||0)));
      const planned=data.events.filter(e=>e[3]>0).sort((a,b)=>a[2]==='Аванс'&&b[2]!=='Аванс'?-1:b[2]==='Аванс'&&a[2]!=='Аванс'?1:0);
      for(const [date,name,label,rub] of planned){
        const plan=KCPayments.adjustment(settings,['salary',name,date.slice(0,7),label],date,Math.round(rub*100));
        const id=name+'|'+date.slice(0,7),amount=plan.total,used=Math.min(amount,paid.get(id)||0);
        paid.set(id,(paid.get(id)||0)-used);
        if(amount>used)rows.push({date,name,label,amount:amount-used,plan});
      }
    }
    return rows;
  }
  function cashBtn(action,title,v='',active=false){
    return '<button type="button" class="chip'+(active?' on':'')+'" data-act="cash-'+action+'" data-v="'+esc(v)+'">'+esc(title)+'</button>';
  }
  function cashArticles(){
    return [...new Set(S.meta.articles.filter(a=>a.kind==='expense'&&!a.archived&&!a.system&&!payKeys.has(KCContacts.nameKey(a.name))).map(a=>a.name))].sort((a,b)=>a.localeCompare(b,'ru'));
  }
  function cashTemplates(query){
    const q=KCContacts.nameKey(query);
    if(!q)return '';
    const names=cashArticles().filter(a=>KCContacts.nameKey(a).includes(q));
    const recent=KCPayments.recentExpenses(S.records,names,KC.today());
    return names.map(a=>{
      const rows=recent.get(a);
      return '<div class="cash-item"><b>'+esc(a)+'</b>'+cashBtn('template','Планировать',a)+'</div>'+
        rows.map(r=>'<button type="button" class="cash-item" data-act="cash-from" data-v="'+esc(r.id)+'"><div><b>'+esc(r.counterparty||'Без контрагента')+'</b><small>'+ruDateFull(r.date)+' · Повторять ежемесячно</small></div><b>'+money(-r.amount)+'</b></button>').join('');
    }).join('')||'<small class="mu">Нет подходящих расходных статей</small>';
  }
  async function cashPartyHints(input){
    const q=input.value.trim(),box=$('#cash-hints');
    if(!box)return;
    box.innerHTML='';
    if(!q)return;
    if(contactPage.loading||contactPage.mode!==S.mode||contactPage.error||Date.now()-contactPage.loadedAt>60000){
      box.textContent='Загружаем контакты…';
      await loadContacts();
    }
    if(!input.isConnected||q!==input.value.trim()||!canUseReports())return;
    if(contactPage.error||contactPage.mode!==S.mode){box.textContent='Контакты недоступны. Можно ввести имя вручную.';return;}
    box.innerHTML=KCContacts.nearby(contactPage.rows,contactPage.aliases||{},q).map(c=>
      '<button class="cash-item" type="button" data-act="cash-party" data-v="'+esc(c.id)+'"><div><b>'+esc(c.name)+'</b><small>'+esc(c.phone||'')+'</small></div></button>').join('')||'Совпадений нет. Можно оставить введённое имя.';
  }
  function cashRules(p){
    const r=cash.edit||{},opts=[[0,'Один раз'],[1,'Каждый месяц'],[3,'Каждый квартал'],[6,'Раз в полгода'],[12,'Ежегодно']];
    const articles=cashArticles();
    if(r.article&&!articles.includes(r.article))articles.push(r.article);
    const field=(title,k,type,val)=>'<label>'+title+'<input class="input" type="'+type+'" data-cash-field="'+k+'" value="'+esc(val||'')+'"></label>';
    return '<section class="glass cash-box"><b>Минимальный остаток</b><div class="row gap8"><input class="input" aria-label="Резерв в рублях" id="cash-reserve" inputmode="decimal" value="'+((p.cashReserve??10000000)/100)+'">'+cashBtn('reserve','Сохранить')+'</div></section>'+
      '<section class="glass cash-box"><b>Постоянные платежи</b><small class="mu">Сверяем расходы без проекта по статье и выбранному контрагенту в том же месяце. Зарплата поступает из ведомости.</small>'+
      (!cash.edit?
        '<label>Найти статью<input class="input" id="cash-search" type="search" placeholder="Например, аренда" value="'+esc(cash.query||'')+'"></label><small class="mu">Выберите последний расход по контрагенту, чтобы заполнить ежемесячный платёж.</small><div id="cash-templates">'+cashTemplates(cash.query||'')+'</div>'+cashBtn('edit','+ Добавить платёж'):
        '<label>Поиск статьи<input class="input" type="search" id="cash-filter-article" placeholder="Часть названия"></label>'+
        '<label>Статья<select class="input" data-cash-field="article">'+reportOptions([['','Выберите статью'],...articles.map(a=>[a,a])],r.article)+'</select></label>'+
        field('Контрагент · имя или телефон','party','text',r.party)+'<div id="cash-hints" aria-live="polite"></div>'+field('Сумма, ₽','amount','text',r.amount)+
        field('Первый платёж','date','date',r.date)+'<label>Повторять<select class="input" data-cash-field="every">'+reportOptions(opts.map(([v,t])=>[String(v),t]),String(r.every))+'</select></label>'+
        field('Последний день · необязательно','until','date',r.until)+'<div class="row wrap gap8">'+cashBtn('save','Сохранить',null,true)+cashBtn('cancel','Отменить')+(r.id?cashBtn('remove','Удалить правило'):'')+'</div>')+
      Object.keys(p).filter(k=>k.startsWith('cashRule:')).map(k=>{
        const x=JSON.parse(p[k]);
        return '<div class="cash-item"><div><b>'+esc(x.article)+'</b><small>'+esc(x.party||'Все контрагенты')+' · '+ruDateFull(x.date)+' · '+opts.find(a=>a[0]===x.every)?.[1]+(x.until?' до '+ruDateFull(x.until):'')+'</small></div><b>'+money(x.amount)+'</b>'+cashBtn('edit','Изменить',k)+'</div>';
      }).join('')+
      '</section>';
  }
  async function cashStore(id,after,form=null,original){
    if(cash.saving||report.busy)return;
    const state=cash;
    const before=original!==undefined?original:id==='cashRates'?state.ratesBase:id==='cashReserve'?state.reserveBase:form?null:state.edit.base??null;
    if(before===after){state.edit=null;return render();}
    state.saving=true;report.busy=true;render();
    try{
      await saveReportPackage({id:KC.uid(),scope:reportDraftKey(),label:'Платёжный календарь',rows:[],config:[{section:'management',id,before,after}]});
      if(form){if(form===S.form)closeForm();}else if(original===undefined)state.edit=null;
      toast(form?'Постоянный платёж сохранён':'Сохранено в журнале');
    }catch(e){state.error=e.message;if(form&&S.form===form){form.errors=[e.message];renderErrs();}}
    finally{state.saving=false;report.busy=false;render();}
  }
  function saveCashRule(draft,form=null){
      if(!canUseReports()||!cash||cash.scope!==agentScope()||cash.saving)return;
      const fail=message=>{if(form){form.errors=[message];renderErrs();}else toast(message);};
      const {id,article,party,date,until,every}=draft,amount=KC.parseMoney(draft.amount);
      if(!article||!Number.isSafeInteger(amount)||amount<=0||!KC.validDate(date)||until&&until<date)return fail('Проверьте статью, сумму и даты');
      const rule={article,party:(party||'').trim(),date,until:until||'',every:Number(every),amount};
      if(rule.party&&draft.contactId)rule.contactId=draft.contactId;
      for(const [k,value] of Object.entries(reportSettings.management)){
        if(k===id||!k.startsWith('cashRule:')||!value)continue;
        const old=JSON.parse(value);
        if(old.article===article&&KCContacts.nameKey(old.party)===KCContacts.nameKey(rule.party)&&old.amount===amount&&old.every===rule.every&&old.date===date&&old.until===rule.until)return fail('Такой платёж уже запланирован');
      }
      return cashStore(id||'cashRule:'+KC.uid(),JSON.stringify(rule),form);
  }
  function cashAction(a,b){
    if(!canUseReports()||!cash||cash.scope!==agentScope()||cash.saving)return;
    const v=b.dataset.v;
    cash.error='';
    if(a==='adjust')return adjustPayment(cash.adjustments.get(v));
    if(a==='refresh'){cash.loaded=false;cash.docs.clear();}
    if(a==='tab')cash.tab=v;
    if(a==='shift'){const m=v?KC.shiftMonth(cash.month,+v):KC.today().slice(0,7);if(m>='2000-01'&&m<=KC.shiftMonth(KC.today().slice(0,7),36))cash.month=m;cash.day='';}
    if(a==='kind')cash.kind=cash.kind===v?'':v;
    if(a==='range')cash.days=+v;
    if(a==='year')cash.year=String(Math.max(2000,Math.min(+KC.today().slice(0,4),+cash.year+Number(v))));
    if(a==='day')cash.day=cash.day===v?'':v;
    if(a==='new'){if(contactPage.mode!==S.mode&&!contactPage.loading)loadContacts();S.form={...newForm(),calendar:true,planned:true,date:(cash.tab==='month'&&cash.day)||(cash.month===KC.today().slice(0,7)?KC.today():cash.month+'-01')};return renderForm();}
    if(a==='party'){
      const c=contactPage.rows.find(x=>x.id===v);
      if(!c||!cash.edit||contactPage.mode!==S.mode)return;
      cash.edit.contactId=c.id;cash.edit.party=c.name;
      $('[data-cash-field="party"]').value=c.name;$('#cash-hints').innerHTML='';return;
    }
    if(a==='template'||a==='from'){
      const op=a==='from'?S.records.find(x=>x.id===v):null;
      const article=op?op.article:v;
      if(!cashArticles().includes(article))return;
      if(a==='from'){
        if(!op||!KCPayments.recentExpenses([op],[article],KC.today()).get(article).length)return;
        for(const [id,base] of Object.entries(reportSettings.management)){
          if(!id.startsWith('cashRule:')||!base)continue;
          const rule=JSON.parse(base);
          const same=rule.contactId&&op.contactId?rule.contactId===op.contactId:KCContacts.nameKey(rule.party)===KCContacts.nameKey(op.counterparty);
          if(rule.article===article&&same&&rule.every===1&&(!rule.until||rule.until>=KC.today())){
            cash.edit={...rule,amount:String(rule.amount/100),id,base};cash.query='';
            render();return toast('Платёж уже запланирован. Открыто действующее правило.');
          }
        }
      }
      cash.edit={article,every:'1',date:op?KCPayments.nextPayment(op.date,KC.today()):KC.today(),amount:op?String(-op.amount/100):'',party:op?.counterparty||'',contactId:op?.contactId||''};
      cash.query='';
    }
    if(a==='cancel')cash.edit=null;
    if(a==='edit'){
      const base=reportSettings.management[v];
      cash.edit=v?{...JSON.parse(base),amount:String(JSON.parse(base).amount/100),id:v,base}:{date:KC.today(),every:'1'};
    }
    if(a==='remove'&&confirm('Убрать правило из прогноза? Фактические операции сохранятся.'))return cashStore(cash.edit.id,null);
    if(a==='rates'){
      const percent=id=>{
        const text=$('#cash-'+id).value.trim();
        return /^\d{1,2}([.,]\d{1,2})?$/.test(text)?KC.parseMoney(text):null;
      };
      const amount=id=>KC.parseMoney($('#cash-'+id).value.trim());
      const raw=JSON.stringify({version:2,install:percent('install'),kitchen:amount('kitchen'),wardrobe:amount('wardrobe'),other:amount('other')});
      if(!KCPayments.readRates(raw))return toast('Монтаж от 0 до 50%. Укажите три суммы производства в рублях.');
      return cashStore('cashRates',raw);
    }
    if(a==='limit'||a==='auto-limit'){
      if(v!==cash.month)return;
      const limit=a==='limit'?KC.parseMoney($('#cash-limit').value):null;
      if(a==='limit'&&(!Number.isSafeInteger(limit)||limit<=0))return toast('Укажите максимум больше нуля');
      if(cash.limitBase===limit)return;
      return cashStore('cashScale:'+v,limit,null,cash.limitBase);
    }
    if(a==='reserve'){
      const amount=KC.parseMoney($('#cash-reserve').value);
      if(!Number.isSafeInteger(amount)||amount<0)return toast('Проверьте размер резерва');
      return cashStore('cashReserve',amount);
    }
    if(a==='save'){
      return saveCashRule(cash.edit);
    }
    render();
  }
  function adjustPayment(e){
    if(!e?.plan||e.fact||document.querySelector('#cash-adjust'))return;
    const {plan}=e,state=cash,remaining=Math.abs(e.amount);
    const dialog=document.createElement('dialog');
    dialog.id='cash-adjust';
    dialog.className='contact-picker-dialog';
    dialog.setAttribute('aria-label','Изменить плановый платёж');
    dialog.innerHTML='<form class="cash-box" method="dialog"><b>'+esc([e.project,e.label].filter(Boolean).join(' · '))+'</b>'+
      '<small>Изменения действуют только для этого платежа в календаре. Фактические оплаты учитываются отдельно.</small>'+
      '<label>Дата<input class="input" type="date" name="date" min="2000-01-01" max="'+KCPayments.end(KC.shiftMonth(KC.today().slice(0,7),36))+'" required value="'+e.date+'"></label>'+
      '<label>Осталось '+(e.amount>0?'получить':'оплатить')+', ₽<input class="input" inputmode="decimal" name="amount" required value="'+String(remaining/100).replace('.',',')+'"></label>'+
      '<div class="neg" role="alert"></div><button class="btn main">Сохранить</button>'+
      (plan.base?'<button type="button" class="btn" name="restore">Вернуть автоматический расчёт</button>':'')+
      '<button class="btn" type="button" name="cancel">Отмена</button></form>';
    document.body.appendChild(dialog);
    const form=dialog.querySelector('form');
    dialog.onclose=()=>dialog.remove();
    form.elements.cancel.onclick=()=>dialog.close();
    const save=async after=>{
      if(cash!==state||S.view!=='payments'||state.scope!==agentScope()||!canUseReports())return dialog.close();
      if(cash.saving||report.busy)return;
      form.querySelectorAll('button').forEach(b=>b.disabled=true);
      state.error='';
      await cashStore(plan.ref,after,null,plan.base);
      if(state.error){
        form.querySelector('[role=alert]').textContent=state.error;
        form.querySelectorAll('button').forEach(b=>b.disabled=false);
        return;
      }
      dialog.close();
      if(after&&cash===state){
        const date=JSON.parse(after).date;
        if(date){state.month=date.slice(0,7);if(state.day)state.day=date;render();}
      }
    };
    if(form.elements.restore)form.elements.restore.onclick=()=>save(null);
    form.onsubmit=event=>{
      event.preventDefault();
      const value=KC.parseMoney(form.elements.amount.value),date=form.elements.date.value;
      const total=plan.total-remaining+value;
      if(!KC.validDate(date)||!Number.isSafeInteger(total)||!(value>0)){
        form.querySelector('[role=alert]').textContent='Проверьте дату и сумму больше нуля.';return;
      }
      const change=plan.base?JSON.parse(plan.base):{};
      if(value!==remaining)change.amount=total;
      if(date!==e.date)change.date=date;
      if(value===remaining&&date===e.date)return dialog.close();
      save(JSON.stringify(change));
    };
    dialog.showModal();
  }
  function cashLine(e){
    const label=e.project?[e.project,e.label]:[e.label,''];
    const action=e.id?'data-act="edit" data-id="'+esc(e.id)+'"':e.project?'data-act="openproject" data-p="'+esc(e.project)+'"':'';
    const tag=action?'button':'div';
    const line='<'+tag+' class="cash-item" '+action+'><div><b><i class="cash-dot c-'+e.kind+'"></i>'+esc(label[0])+'</b><small>'+esc([label[1],e.source,e.plan?.base?'Вручную':'',ruDateFull(e.date)].filter(Boolean).join(' · '))+'</small></div><b class="'+(e.amount>0?'pos':'neg')+'">'+money(e.amount,{sign:true})+'</b></'+tag+'>';
    if(!e.plan)return line;
    cash.adjustments.set(e.plan.ref,e);
    return '<div class="row gap8"><div style="flex:1;min-width:0">'+line+'</div><button class="iconbtn" type="button" data-act="cash-adjust" data-v="'+esc(e.plan.ref)+'" aria-label="Изменить план · '+esc(e.label)+'">'+svg('pencil',18)+'</button></div>';
  }
  function cashScale(month,limit,manual){
    const summary=limit?'100% = '+money(limit):'Задать максимум';
    return '<details class="cash-limit"><summary>'+summary+' · '+(manual?'Вручную':'Авто')+' '+svg('pencil',15)+'</summary>'+
      '<div class="cash-box"><label>Максимум на '+esc(KC.monthLabel(month))+', ₽<input class="input" id="cash-limit" inputmode="decimal" value="'+(limit?String(limit/100).replace('.',','):'')+'"></label>'+
      '<small class="mu">Один масштаб для прихода и расхода. Другие месяцы не изменятся.</small>'+
      '<div class="row wrap gap8">'+cashBtn('limit','Закрепить',month,true)+(manual?cashBtn('auto-limit','Вернуть авто',month):'')+'</div></div></details>';
  }
  function cashColumns(dates,days,selected){
    const active=days.get(selected);
    let top=0,bottom=0;
    for(const day of days.values()){
      top=Math.max(top,day.income);
      bottom=Math.max(bottom,day.expense);
    }
    const header='<section class="glass cash-box cash-columns"><div class="row between wrap gap8"><b>Платежи по дням</b><small class="mu">'+KC.monthLabel(dates[0].slice(0,7))+'</small></div>';
    if(!top&&!bottom)return header+'<small class="mu">Нет платежей по выбранным фильтрам</small></section>';
    // One linear scale for both directions, with whole-kopeck ticks.
    const raw=(top+bottom)/5;
    const power=10**Math.floor(Math.log10(raw));
    const step=Math.max(1,Math.round(power*[1,2,2.5,5,10].find(n=>n*power>=raw)));
    const up=Math.ceil(top/step),down=Math.ceil(bottom/step),range=(up+down)*step;
    const unit=step>=100000000?100000000:step>=100000?100000:100;
    const label=unit===100?'₽':unit===100000?'тыс. ₽':'млн ₽';
    const kinds=Object.keys(KCPayments.labels).filter(k=>[...days.values()].some(d=>d.kinds.has(k)));
    const key=k=>'<i class="cash-dot c-'+k+'"></i>'+KCPayments.labels[k];
    const stack=(day,side,max)=>'<span class="cash-stack '+side+'">'+kinds.map(k=>{
      const value=day?.[side].get(k);
      return value?'<i class="c-'+k+'" style="height:'+100*value/max+'%"></i>':'';
    }).join('')+'</span>';
    let ticks='';
    for(let n=up;n>=-down;n--){
      ticks+='<div class="cash-tick'+(n===0?' zero':'')+'" style="top:'+100*(up-n)*step/range+'%"><span>'+(n*step/unit).toLocaleString('ru-RU')+'</span></div>';
    }
    const columns=dates.map((date,i)=>{
      const near=selected&&Math.abs(Number(selected.slice(-2))-i-1)<3;
      const minor=near?date!==selected:i!==0&&(i+1)%5;
      const day=days.get(date),summary=ruDateFull(date)+', приход '+money(day?.income||0)+', расход '+money(day?.expense||0);
      return '<button type="button" class="cash-column" data-act="cash-day" data-v="'+date+'" aria-pressed="'+(date===selected)+'" aria-label="'+summary+'" title="'+summary+'">'+
        stack(day,'inflow',up*step)+stack(day,'outflow',down*step)+
        '<small'+(minor?' class="cash-minor"':'')+'>'+(i+1)+'</small></button>';
    }).join('');
    const detail=selected?'<div class="cash-breakdown"><b>'+ruDateFull(selected)+'</b>'+
      (active?kinds.filter(k=>active.kinds.has(k)).map(k=>'<div class="row between gap8"><span>'+key(k)+'</span><b>'+money((active.inflow.get(k)||0)-(active.outflow.get(k)||0),{sign:true})+'</b></div>').join(''):' · Нет платежей')+'</div>':'';
    return header+'<small class="mu">'+label+' · Приход выше нуля, расход ниже</small>'+
      '<div class="cash-plot" style="--above:'+100*up*step/range+'%">'+ticks+columns+'</div>'+
      '<div class="row wrap gap8">'+kinds.map(k=>'<button class="cash-key" data-act="cash-kind" data-v="'+k+'">'+key(k)+'</button>').join('')+'</div>'+
      (detail||'<small class="mu">Нажмите на день, чтобы увидеть суммы по категориям</small>')+'</section>';
  }
  function cashLegend(){
    const row=(kind,title)=>'<div class="cash-shades '+kind+'"><small>'+title+'</small>'+
      [1,2,3,4].map(level=>'<div class="tone-'+level+'"></div>').join('')+'</div>';
    return '<div class="cash-legend"><div class="cash-shades"><small>Шкала</small><small>×1</small><small>×2</small><small>×3</small><small>×4+</small></div>'+
      row('in','Приход')+row('out','Расход')+'</div>';
  }
  function cashBar(kind,value,limit){
    let layers='';
    for(let level=1,left=value;limit>0&&left>0&&level<=4;level++,left-=limit){
      const width=100*Math.min(left,limit)/limit;
      layers+='<div class="tone-'+level+'" style="width:'+width+'%"></div>';
    }
    return '<div aria-hidden="true" class="cash-track '+kind+'">'+layers+'</div>';
  }
  function viewPayments(){
    if(!canUseReports())return '';
    if(!cash||cash.scope!==agentScope())resetPayments();
    const c=cash,m=c.month,today=KC.today(),p=reportSettings.management||{};
    let h='<div class="cash-view"><div class="row between wrap gap8"><div class="row gap8"><h2 class="h2" style="margin:0">Платёжный календарь</h2><button class="iconbtn task-add" type="button" aria-label="Добавить операцию" data-act="cash-new">'+svg('plus',22)+'</button></div>'+cashBtn('refresh','Обновить')+'</div>';
    if(c.error)h+='<div class="banner warn">'+esc(c.error)+'</div>';
    if(!c.loaded){
      if(!c.busy&&!c.error)queueMicrotask(()=>{if(c===cash&&S.view==='payments')loadPayments()});
      return h+(c.error?'':'<p id="cash-load" role="status">Загружаем расчёты активных проектов…</p>')+'</div>';
    }
    h+='<div class="row wrap gap8">'+[['month','Месяц'],['list','Список'],['norms','Нормативы'],['rules','Правила']].map(([k,t])=>cashBtn('tab',t,k,c.tab===k)).join('')+'</div>';
    if(c.saving)return h+'Сохраняем…</div>';
    if(c.tab==='rules'){c.reserveBase=p.cashReserve??null;return h+cashRules(p)+'</div>';}
    const horizon=KC.addDays(today,c.days-1).slice(0,7);
    const d=KCPayments.calculate({today,selected:m,records:S.records,projects:S.meta.projects,leads:S.meta.leads,docs:c.docs,settings:p,days:c.days,year:c.year,salaries:paymentSalary(p,m>horizon?m:horizon)});
    if(d.warnings.length&&c.tab!=='norms')h+='<details class="glass cash-note"><summary>Уточнить прогноз · '+d.warnings.length+'</summary>'+d.warnings.map(x=>'<p>'+esc(x)+'</p>').join('')+'</details>';
    if(c.tab==='norms'){c.ratesBase=p.cashRates??null;return h+cashNorms(d.stats)+'</div>';}
    c.adjustments=new Map();
    h+=cashChart(d,c.days);
    const shown=d.events.filter(e=>(!c.filter||(c.filter==='fact')===e.fact)&&(!c.kind||e.kind===c.kind));
    const sum=(sign,fact)=>shown.reduce((a,e)=>a+(e.fact===fact&&Math.sign(e.amount)===sign?Math.abs(e.amount):0),0);
    h+='<div class="row between gap8">'+cashBtn('shift','‹','-1')+'<strong>'+KC.monthLabel(m)+'</strong>'+cashBtn('shift','›','1')+cashBtn('shift','Сегодня')+'</div>'+
      '<details class="glass cash-note"><summary>К концу месяца · '+money(d.balance)+'</summary>'+
      (d.low!=null?'<p class="small">Минимум '+money(d.low)+(d.risk?' · ниже резерва с '+ruDateFull(d.risk):'')+'</p>':'')+
      '<div class="cash-stats"><span>По фильтру</span><span>Приход</span><span>Расход</span><b>Факт</b><b class="pos">'+money(sum(1,true))+'</b><b class="neg">'+money(sum(-1,true))+'</b><b>План</b><b>'+money(sum(1,false))+'</b><b>'+money(sum(-1,false))+'</b></div></details>';
    if(d.overdue.length&&m>=today.slice(0,7))h+='<details class="glass cash-note"><summary>Срок прошёл · '+d.overdue.length+'</summary><small>Нет подтверждения оплаты. Эти суммы не меняют будущий остаток.</small>'+d.overdue.map(cashLine).join('')+'</details>';
    h+='<div class="cash-select"><select class="input" aria-label="Вид платежа" data-cash-filter="filter">'+reportOptions([['','Все платежи'],['plan','План'],['fact','Факт']],c.filter)+'</select><select class="input" aria-label="Группа" data-cash-filter="kind">'+reportOptions([['','Все группы'],...Object.entries(KCPayments.labels)],c.kind)+'</select></div>';
    const {days,peak}=KCPayments.dailyVolumes(shown);
    if(c.tab==='month'){
      c.limitBase=p['cashScale:'+m]??null;
      const manual=Number.isSafeInteger(c.limitBase)&&c.limitBase>0,limit=manual?c.limitBase:peak;
      h+='<section class="glass cash-box">'+cashScale(m,limit,manual)+cashLegend()+
        '<div class="cash-grid">'+'Пн Вт Ср Чт Пт Сб Вс'.split(' ').map(x=>'<small>'+x+'</small>').join('');
      for(const [date,balance] of Object.entries(d.balances)){
        const {income,expense,kinds}=days.get(date)||{income:0,expense:0,kinds:[]};
        const summary=ruDateFull(date)+', приход '+money(income)+', расход '+money(expense);
        h+='<button class="cash-day '+(date===today?'today ':'')+(date>=today&&balance<d.reserve?'low ':'')+(date===c.day?'chosen':'')+'" data-act="cash-day" data-v="'+date+'" aria-pressed="'+(date===c.day)+'" aria-label="'+summary+'" title="'+summary+'" style="grid-column:'+((new Date(date).getUTCDay()+6)%7+1)+'">'+Number(date.slice(-2))+
          cashBar('in',income,limit)+cashBar('out',expense,limit)+'<span>'+[...kinds].map(k=>'<i class="cash-dot c-'+k+'"></i>').join('')+'</span></button>';
      }
      h+='</div></section>'+cashColumns(Object.keys(d.balances),days,c.day);
    }
    const day=c.tab==='month'?c.day:'';
    const list=shown.filter(e=>!day||e.date===day);
    h+='<section class="glass cash-box"><div class="row between wrap gap8"><b>'+(day?ruDateFull(day):'Платежи месяца')+'</b>'+cashBtn('new','+ Запланировать')+'</div>'+
      (day?'<div class="row between wrap gap8"><b class="pos">Приход '+money(days.get(day)?.income||0)+'</b><b class="neg">Расход '+money(days.get(day)?.expense||0)+'</b></div><small>К концу дня · '+money(d.balances[day])+'</small>':'')+(list.map(cashLine).join('')||'<small class="mu">Нет платежей</small>')+'</section>';

    if(d.stages.length)h+='<details class="glass cash-note"><summary>Сроки проектов · '+d.stages.length+'</summary><small>Плановые даты завершения этапов по рабочим дням. Отгрузка по отметке или сроку договора.</small>'+
      d.stages.map(x=>'<details class="report-article"><summary>'+esc(x.name)+'</summary>'+x.dates.map(([title,date])=>frow(title,esc(ruDateFull(date)))).join('')+'</details>').join('')+'</details>';
    return h+'<details class="glass cash-note"><summary>Как рассчитан прогноз</summary><p>Остаток учитывает все группы, балансы Альфы, наличных и Промос. Наличные включены по учётному остатку. Личный кредитный счёт исключён. График всегда начинается сегодня. Плановые расчёты перечитываются при открытии или по кнопке «Обновить». План месяца включает и неподтверждённые суммы с прошедшим сроком.</p><p>Договор 70/30 с учётом поступлений. Проектирование на 9-й рабочий день, закупка на 10-й, производство на 12-й, доставка на 22-й. Остаток к отгрузке. Монтаж с 36-го рабочего дня при стандартном сроке, на три рабочих дня. Дата монтажа из карточки приоритетна.</p><p>Приоритет у Excel. Без файла материалы равны 50% договора за вычетом проектирования и производства. Монтаж добавляется сверх этих 50% по отдельной ставке от договора. Налог, прибыль, ДРР и доля постоянных из Excel не добавляются.</p>'+
      '</details></div>';
  }
