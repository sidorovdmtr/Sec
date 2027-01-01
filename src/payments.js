// Календарь только читает журнал. Суммы в копейках, даты местные календарные.
const KCPayments=(()=>{
  const labels={income:'Приход',design:'Проектирование',materials:'Материалы',production:'Производство',delivery:'Доставка',install:'Монтаж',salary:'Зарплата',fixed:'Регулярные',other:'Остальные'};
  const key=s=>String(s||'').trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');
  const month=s=>s.slice(0,7);
  const end=m=>KC.addDays(KC.shiftMonth(m,1)+'-01',-1);
  function group(r){
    if(r.amount>0)return 'income';
    if(KCCostPlan.materialGroup(r))return 'materials';
    const a=key(r.article),d=key(r.description);
    if(/^зарплата (административного|производственного) персонала$/.test(a))return 'salary';
    if(/проектирован|проектировщик/.test(a)||/^услуги подрядчик/.test(a)&&/^(проектирование|проект|проектировщик)( |$)/.test(d))return 'design';
    if(/монтаж/.test(a+' '+d))return 'install';
    if(/доставк|транспорт/.test(a))return 'delivery';
    if(/производств|распил|сборк/.test(a))return 'production';
    return 'other';
  }
  function candidates(records,projects,leads,today){
    const cards=[];
    for(const [name,p] of KC.contractMap(records,projects,leads,today)){
      const card=projects[name];
      if(!card||!name||KC.projectInTrash(card)||card.status==='done'||!p.total)continue;
      const pre=KC.crmField(card,'prepay'),manual=KC.crmField(card,'start');
      const start=manual||pre||p.start;
      if(!KC.validDate(start)||(!p.start&&p.paid&&!pre))continue;
      cards.push({name,card,start,pre,p});
    }
    return cards;
  }
  function history(records,projects,leads,today,year){
    const contracts=KC.contractMap(records,projects,leads,today);
    let total=0,expenses=0,derived=0,missing=0;
    const groups={},articles=new Map(),sample=new Set(),paid=new Set();
    for(const [name,card] of Object.entries(projects)){
      if(card.status!=='done'||KC.projectInTrash(card)||!String(card.doneAt||'').startsWith(year+'-'))continue;
      const info=contracts.get(name);
      if(!info?.total){missing++;continue;}
      sample.add(name);total+=info.total;
      if(!info.entered||info.total>info.entered)derived++;
    }
    for(const r of records){
      if(r.amount>=0||!sample.has(r.project))continue;
      const id=group(r),article=r.article||'Без статьи';
      paid.add(r.project);expenses-=r.amount;groups[id]=(groups[id]||0)-r.amount;
      articles.set(article,(articles.get(article)||0)-r.amount);
    }
    return {count:sample.size,ratio:total?expenses/total:null,groups,expenses,year,total,
      derived,missing,zero:sample.size-paid.size,articles:[...articles].sort((a,b)=>b[1]-a[1])};
  }
  function calculate({today,selected,records,projects,leads,docs,settings,salaries,days=30,year=String(+today.slice(0,4)-1)}){
    const startMonth=month(today),until=KC.addDays(today,days-1),last=end(selected),from=selected+'-01';
    const upper=last>until?last:until;
    const valid=records.filter(r=>!r.deleted&&KC.validDate(r.date)&&!KC.wallet(r.wallet)?.hidden);
    const fact=valid.filter(r=>!r.planned&&r.date<=today);
    const actual=fact.filter(r=>!KC.isOffReport(r)),events=[],warnings=[],stages=[];
    const basis=String(+today.slice(0,4)-1);
    const stats=history(actual,projects,leads,today,basis);
    const review=year===basis?stats:history(actual,projects,leads,today,year);
    const push=(date,amount,label,kind,source,project='',id='')=>{
      if(!amount||!Number.isSafeInteger(amount)||!KC.validDate(date)||date>upper)return;
      events.push({date,amount,label,kind,source,project,id,fact:source==='Факт'});
    };
    const pool=actual.map(r=>({...r,left:Math.abs(r.amount)}));
    function use(list,test,need){
      for(const r of list)if(need>0&&r.left&&test(r)){
        const n=Math.min(r.left,need);r.left-=n;need-=n;
      }
      return need;
    }
    const manual=[];
    for(const r of actual)if(r.date>=from)push(r.date,r.amount,r.article||'Без статьи',group(r),'Факт',r.project,r.id);
    for(const r of valid.filter(r=>!KC.isOffReport(r)&&(r.planned||r.date>today)).sort((a,b)=>a.date.localeCompare(b.date))){
      const match=x=>Math.sign(x.amount)===Math.sign(r.amount)&&KC.isSalesAdvance(x)===KC.isSalesAdvance(r)&&month(x.date)===month(r.date)&&key(x.project)===key(r.project)&&key(x.counterparty)===key(r.counterparty)&&key(x.article)===key(r.article)&&
        (r.counterparty||r.project||r.date===x.date)&&
        (x.amount===r.amount||r.article&&r.counterparty&&r.date===x.date);
      const left=r.planned&&(r.article||r.counterparty||r.project)?use(pool,match,Math.abs(r.amount)):Math.abs(r.amount);
      if(!left)continue;
      const amount=left*Math.sign(r.amount);
      manual.push({...r,amount,left});
      push(r.date,amount,r.article||'Плановая операция',group(r),left<Math.abs(r.amount)?'Остаток плана':'Операция',r.project,r.id);
    }
    const coverage=[...actual,...manual].map(r=>({...r,left:Math.abs(r.amount)}));
    for(const [field,raw] of Object.entries(settings)){
      if(!field.startsWith('cashRule:')||!raw)continue;
      const rule=JSON.parse(raw);
      if(!KC.validDate(rule.date)||!Number.isSafeInteger(rule.amount)||rule.amount<=0)continue;
      const first=month(rule.date);
      for(let m=first>startMonth?first:startMonth;m<=month(upper);m=KC.shiftMonth(m,1)){
        const months=(+m.slice(0,4)- +first.slice(0,4))*12+Number(m.slice(5))-Number(first.slice(5));
        if(rule.every?months%rule.every:months)continue;
        const date=m+'-'+(rule.date.slice(-2)>end(m).slice(-2)?end(m).slice(-2):rule.date.slice(-2));
        if(rule.until&&date>rule.until)break;
        const need=use(coverage,r=>!r.project&&r.amount<0&&month(r.date)===m&&key(r.article)===key(rule.article)&&(!rule.party||key(r.counterparty)===key(rule.party)),rule.amount);
        push(date,-need,rule.article+(rule.party?' · '+rule.party:''),'fixed','График');
      }
    }
    for(const s of salaries){
      if(!s.date||month(s.date)<startMonth||s.date>upper)continue;
      const need=use(manual,r=>r.amount<0&&group(r)==='salary'&&month(r.date)===month(s.date)&&key(r.counterparty)===key(s.name),s.amount);
      if(s.date.length===7){if(need&&(s.date===selected||s.date===startMonth))warnings.push(s.name+' · зарплата без даты '+need/100+' ₽. Укажите день в ведомости.');continue;}
      push(s.date,-need,s.name+' · '+s.label,'salary','Ведомость');
    }
    for(const {name,card,start,pre,p} of candidates(actual,projects,leads,today)){
      const doc=docs.get(name);
      const due=KC.crmScheduledDue(card,p.start),install=KC.crmField(card,'install')||KC.addWorkDays(due,1);
      const shipped=card.shippingMark?.shipped?card.shippingMark.at?.slice(0,10):'';
      const dates={design:KC.addWorkDays(start,9),materials:KC.addWorkDays(start,10),production:KC.addWorkDays(start,12),delivery:KC.addWorkDays(start,22),install};
      if(start<=last&&install>=from){
        stages.push({name,dates:[
          ['Техническое задание',KC.addWorkDays(start,3)],['Проектирование',dates.design],
          ['Закупка',dates.production],['Производство',dates.delivery],
          ['Отгрузка',shipped||due],['Начало монтажа',install],['Завершение монтажа',KC.addWorkDays(install,2)]
        ]});
      }
      const projectRows=coverage.filter(r=>r.project===name);
      const pending=projectRows.filter(r=>r.amount>0&&!KC.isSalesAdvance(r)).filter(r=>r.planned||r.date>today).reduce((a,r)=>a+r.amount,0);
      const unpaid=Math.max(0,p.total-p.paid-pending);
      const deposit=p.start?0:Math.min(unpaid,Math.max(0,Math.round(p.total*.7)-p.paid-pending));
      push(pre||start,deposit,'Предоплата','income','Договор',name);
      push(shipped||due||install,unpaid-deposit,'Остаток к отгрузке','income','Договор',name);
      if(!doc||doc.failed){warnings.push(name+' · расчёт и смета не загружены, прямые расходы не учтены');continue;}
      const plan=doc.plan,rows=doc.items||[],budget=[];
      const type=plan?.type||(/кухн/i.test(name)?'kitchen':/шкаф/i.test(name)?'wardrobe':'');
      const c=KCCostPlan.calculate(plan?{...plan,type}:{lines:[],areaText:'',type},p.total,KC.parseMoney);
      if(c.errors.length){warnings.push(name+' · проверьте плановый расчёт');continue;}
      if(plan?.file){
        for(const x of c.items){
          const kind=x.key==='design'?'design':Object.hasOwn(KC.materialCategories,x.key)?'materials':group({article:x.article,amount:-1});
          budget.push({key:x.key,amount:x.amount,kind,label:x.article,source:'Excel'});
        }
      }else{
        if(!p.entered)warnings.push(name+' · норматив рассчитан по поступлениям. Проверьте сумму договора.');
        const design=c.design||0;
        if(design)budget.push({amount:design,kind:'design',label:'Проектирование',source:'Норматив'});
        const buy=rows.filter(r=>!r.inStock);
        const known=buy.filter(r=>KC.parseMoney(r.sumText)>0);
        const unknown=buy.filter(r=>!r.status?.[3]&&!(KC.parseMoney(r.sumText)>0));
        if(unknown.length)warnings.push(name+' · позиций сметы без суммы: '+unknown.length);
        for(const r of known)budget.push({amount:KC.parseMoney(r.sumText),kind:'materials',label:r.supplier||r.name,source:'Смета',paid:!!r.status?.[3]});
        const remaining=Math.max(0,c.total-budget.reduce((a,x)=>a+x.amount,0));
        const weights=Object.entries(stats.groups).filter(([id])=>!['design','salary'].includes(id)&&!(id==='materials'&&buy.length&&!unknown.length));
        const all=weights.reduce((a,[,n])=>a+n,0);
        let rest=remaining;
        for(const [i,[kind,n]] of weights.entries()){
          const amount=i===weights.length-1?rest:Math.min(rest,Math.round(remaining*n/all));
          rest-=amount;budget.push({amount,kind,label:labels[kind],source:'По истории'});
        }
        if(rest)budget.push({amount:rest,kind:'other',label:'Прямые расходы',source:'Норматив'});
      }
      const spent=projectRows.filter(r=>r.amount<0);
      function costKind(r){
        const id=plan?.links?.[r.id];
        if(!KC.materialKey(r)&&id){
          if(Object.hasOwn(KC.materialCategories,id))return 'materials';
          if(['design','production','tax','drr'].includes(id))return id;
        }
        return group(r);
      }
      // Оплаченную смету и зарегистрированные платежи за неё учитываем один раз.
      for(const b of budget.filter(b=>b.paid))use(spent,r=>costKind(r)===b.kind,b.amount);
      for(const b of budget.filter(b=>!b.paid)){
        b.left=use(spent,r=>costKind(r)===b.kind&&(key(r.article)===key(b.label)||
          b.kind==='materials'&&(b.key?b.key===(KC.materialKey(r)||plan?.links?.[r.id]||KCCostPlan.materialGroup(r)):key(r.counterparty)===key(b.label))),b.amount);
      }
      for(const b of budget.filter(b=>b.left)){
        b.left=use(spent,r=>costKind(r)===b.kind,b.left);
      }
      for(const b of budget.filter(b=>b.left)){
        if(!plan?.file&&b.kind!=='design')b.left=use(spent,r=>costKind(r)!=='design',b.left);
        push(dates[b.kind]||dates.production,-b.left,b.label,b.kind,b.source,name);
      }
    }
    events.sort((a,b)=>a.date.localeCompare(b.date)||b.amount-a.amount);
    const overdue=events.filter(e=>!e.fact&&e.date<today);
    const shown=events.filter(e=>e.date>=from&&e.date<=last);
    const reserve=settings.cashReserve??10000000;
    const now=KC.balances(fact).total,trend={};
    let incoming=0,outgoing=0,running=now;
    const future=new Map();
    for(const e of events)if(!e.fact&&e.date>=today&&e.date<=until){
      if(e.amount>0)incoming+=e.amount;else outgoing-=e.amount;
      future.set(e.date,(future.get(e.date)||0)+e.amount);
    }
    for(let date=today;date<=until;date=KC.addDays(date,1)){running+=future.get(date)||0;trend[date]=running;}
    let balance=KC.balances(fact.filter(r=>r.date<from)).total;
    const balances={},delta=new Map();
    for(const r of fact)if(r.date>=from)delta.set(r.date,(delta.get(r.date)||0)+r.amount);
    for(const e of events)if(!e.fact&&e.date>=today){
      if(e.date<from)balance+=e.amount;
      else delta.set(e.date,(delta.get(e.date)||0)+e.amount);
    }
    let risk='',low=null;
    for(let date=from;date<=last;date=KC.addDays(date,1)){
      balance+=delta.get(date)||0;balances[date]=balance;
      if(date>=today){
        low=low==null?balance:Math.min(low,balance);
        if(!risk&&balance<reserve)risk=date;
      }
    }
    return {stages,now,trend,incoming,outgoing,events:shown,overdue,warnings,balances,reserve,risk,low,balance,stats:review};
  }
  return {calculate,candidates,labels,end};
})();
