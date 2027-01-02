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
  // Монтаж в сотых долях процента, производство в копейках за проект.
  const defaults=Object.freeze({version:2,install:1000,kitchen:4000000,wardrobe:3000000,other:2500000});
  function readRates(raw){
    try{
      const r=JSON.parse(raw);
      if(r.version===2&&Number.isInteger(r.install)&&r.install>=0&&r.install<=5000&&
        [r.kitchen,r.wardrobe,r.other].every(n=>Number.isSafeInteger(n)&&n>=0))return r;
    }catch{}
    return null;
  }
  function splitBudget(total,design,rates,type){
    const limit=Math.round(total/2);
    const install=Number((BigInt(total)*BigInt(rates.install)+5000n)/10000n);
    const production=type==='kitchen'?rates.kitchen:type==='wardrobe'?rates.wardrobe:rates.other;
    const remaining=limit-(design??0)-production;
    const ready=design!=null&&remaining>=0;
    return {limit,install,production,design,materials:ready?remaining:null,unassigned:ready?0:Math.max(0,remaining),excess:Math.max(0,-remaining)};
  }
  function recentExpenses(records,names,today){
    const rows=new Map(names.map(a=>[a,new Map()]));
    for(const r of records){
      const parties=rows.get(r.article);
      if(!parties||r.project||r.deleted||r.planned||!(r.amount<0)||!KC.validDate(r.date)||r.date>today||KC.wallet(r.wallet)?.hidden||KC.isOffReport(r))continue;
      const id=r.contactId||key(r.counterparty);
      if(!parties.has(id)||parties.get(id).date<r.date)parties.set(id,r);
    }
    return new Map([...rows].map(([a,m])=>[a,[...m.values()].sort((x,y)=>y.date.localeCompare(x.date))]));
  }
  function nextPayment(date,today){
    let m=month(today);
    const day=date.slice(-2);
    const at=()=>m+'-'+(day>end(m).slice(-2)?end(m).slice(-2):day);
    if(month(date)===m||at()<today)m=KC.shiftMonth(m,1);
    return at();
  }
  // The key describes the source occurrence, independent of its revised date.
  function adjustment(settings,parts,date,total){
    const ref='cashChange:'+JSON.stringify(parts),base=settings[ref]??null;
    let change;
    try{change=JSON.parse(base);}catch{}
    const amount=Number.isSafeInteger(change?.amount)&&change.amount>0?change.amount:total;
    return {ref,base,date:KC.validDate(change?.date)?change.date:date,total:amount};
  }
  function periods(settings,first,last){
    for(const k of Object.keys(settings)){
      if(!k.startsWith('cashChange:')||!settings[k])continue;
      try{
        const [type,,m]=JSON.parse(k.slice(11));
        if(!['salary','rule'].includes(type)||!KC.validDate(m+'-01'))continue;
        if(m<first)first=m;
        if(m>last)last=m;
      }catch{}
    }
    return {first,last};
  }
  function balanceAxis(values,reserve){
    const low=Math.min(reserve,...values),high=Math.max(reserve,...values);
    const target=Math.max(1,(high-low||Math.abs(high)||400)/4);
    const power=10**Math.floor(Math.log10(target));
    const step=Math.ceil([1,2,2.5,5,10].find(n=>n*power>=target)*power);
    let bottom=Math.floor(low/step),top=Math.ceil(high/step);
    if(low===high){bottom--;top++;}
    const ticks=Array.from({length:top-bottom+1},(_,i)=>(top-i)*step);
    const unit=step>=100000000?100000000:step>=10000?100000:100;
    return {ticks,unit,min:bottom*step,max:top*step};
  }
  function dailyVolumes(events){
    const days=new Map();
    let peak=0;
    for(const {date,amount,kind} of events){
      if(!days.has(date))days.set(date,{income:0,expense:0,kinds:new Set(),inflow:new Map(),outflow:new Map()});
      const day=days.get(date);
      day[amount>0?'income':'expense']+=Math.abs(amount);
      const stack=amount>0?day.inflow:day.outflow;
      stack.set(kind,(stack.get(kind)||0)+Math.abs(amount));
      day.kinds.add(kind);
      peak=Math.max(peak,day.income,day.expense);
    }
    return {days,peak};
  }
  function calculate({today,selected,records,projects,leads,docs,settings,salaries,days=30,year=String(+today.slice(0,4)-1)}){
    const startMonth=month(today),until=KC.addDays(today,days-1),last=end(selected),from=selected+'-01';
    const upper=last>until?last:until;
    const valid=records.filter(r=>!r.deleted&&KC.validDate(r.date)&&!KC.wallet(r.wallet)?.hidden);
    const fact=valid.filter(r=>!r.planned&&r.date<=today);
    const actual=fact.filter(r=>!KC.isOffReport(r)),events=[],warnings=[],stages=[];
    const review=history(actual,projects,leads,today,year);
    const rates=readRates(settings.cashRates)||defaults;
    const span=periods(settings,startMonth,month(upper));
    const push=(date,amount,label,kind,source,project='',id='',plan=null)=>{
      if(!amount||!Number.isSafeInteger(amount)||!KC.validDate(date)||date>upper)return;
      events.push({date,amount,label,kind,source,project,id,fact:source==='Факт',plan});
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
      const plan=adjustment(settings,['op',r.id],r.date,Math.abs(r.amount));
      const match=x=>Math.sign(x.amount)===Math.sign(r.amount)&&KC.isSalesAdvance(x)===KC.isSalesAdvance(r)&&month(x.date)===month(plan.date)&&key(x.project)===key(r.project)&&key(x.counterparty)===key(r.counterparty)&&key(x.article)===key(r.article)&&
        (r.counterparty||r.project||plan.date===x.date)&&
        (x.amount===Math.sign(r.amount)*plan.total||r.article&&r.counterparty&&plan.date===x.date);
      const left=r.planned&&(r.article||r.counterparty||r.project)?use(pool,match,plan.total):plan.total;
      if(!left)continue;
      const amount=left*Math.sign(r.amount);
      manual.push({...r,date:plan.date,amount,left});
      push(plan.date,amount,r.article||'Плановая операция',group(r),left<plan.total?'Остаток плана':'Операция',r.project,r.id,plan);
    }
    const coverage=[...actual,...manual].map(r=>({...r,left:Math.abs(r.amount)}));
    for(const [field,raw] of Object.entries(settings)){
      if(!field.startsWith('cashRule:')||!raw)continue;
      const rule=JSON.parse(raw);
      if(!KC.validDate(rule.date)||!Number.isSafeInteger(rule.amount)||rule.amount<=0)continue;
      const first=month(rule.date);
      for(let m=first>span.first?first:span.first;m<=span.last;m=KC.shiftMonth(m,1)){
        const months=(+m.slice(0,4)- +first.slice(0,4))*12+Number(m.slice(5))-Number(first.slice(5));
        if(rule.every?months%rule.every:months)continue;
        const date=m+'-'+(rule.date.slice(-2)>end(m).slice(-2)?end(m).slice(-2):rule.date.slice(-2));
        if(rule.until&&date>rule.until)break;
        const plan=adjustment(settings,['rule',field,m],date,rule.amount);
        if(m<startMonth&&!plan.base)continue;
        const need=use(coverage,r=>!r.project&&r.amount<0&&month(r.date)===month(plan.date)&&key(r.article)===key(rule.article)&&(!rule.party||(rule.contactId&&r.contactId?rule.contactId===r.contactId:key(r.counterparty)===key(rule.party))),plan.total);
        push(plan.date,-need,rule.article+(rule.party?' · '+rule.party:''),'fixed','График','','',plan);
      }
    }
    for(const s of salaries){
      if(!s.date)continue;
      const plan=s.plan||adjustment(settings,['salary',s.name,month(s.date),s.label],s.date,s.amount);
      if(month(s.date)<startMonth&&!plan.base||plan.date>upper)continue;
      const need=use(manual,r=>r.amount<0&&group(r)==='salary'&&month(r.date)===month(plan.date)&&key(r.counterparty)===key(s.name),s.plan?s.amount:plan.total);
      if(s.date.length===7){if(need&&(s.date===selected||s.date===startMonth))warnings.push(s.name+' · зарплата без даты '+need/100+' ₽. Укажите день в ведомости.');continue;}
      push(plan.date,-need,s.name+' · '+s.label,'salary','Ведомость','','',plan);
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
      const projectRef=card.id||name;
      const prePlan=adjustment(settings,['income',projectRef,'deposit'],pre||start,deposit);
      const advance=deposit?prePlan.total:0;
      push(prePlan.date,advance,'Предоплата','income','Договор',name,'',prePlan);
      const finalPlan=adjustment(settings,['income',projectRef,'final'],shipped||due||install,Math.max(0,unpaid-advance));
      if(unpaid)push(finalPlan.date,finalPlan.total,'Остаток к отгрузке','income','Договор',name,'',finalPlan);
      if(!doc||doc.failed){warnings.push(name+' · плановый расчёт не загружен, прямые расходы не учтены');continue;}
      const plan=doc.plan,budget=[];
      const type=KCCostPlan.productType(plan,name);
      const c=KCCostPlan.calculate(plan?{...plan,type}:{lines:[],areaText:'',type},0,KC.parseMoney);
      if(c.errors.length){warnings.push(name+' · проверьте плановый расчёт');continue;}
      const split=splitBudget(p.total,c.design,rates,type);
      if(plan?.file){
        for(const x of c.items){
          const kind=x.key==='design'?'design':Object.hasOwn(KC.materialCategories,x.key)?'materials':group({article:x.article,amount:-1});
          budget.push({key:x.key,amount:x.amount,kind,label:x.article,source:'Excel'});
        }
      }else{
        if(!p.entered)warnings.push(name+' · норматив рассчитан по поступлениям. Проверьте сумму договора.');
        if(split.excess)warnings.push(name+' · проектирование и производство превышают 50% договора. Материалы не рассчитаны.');
        for(const kind of ['design','materials','production']){
          budget.push({amount:split[kind]||0,kind,label:labels[kind],source:'Норматив'});
        }
        if(split.unassigned)budget.push({amount:split.unassigned,kind:'other',label:'Нераспределённые прямые расходы',source:'Резерв на дату закупки',date:dates.materials});
      }
      if(!budget.some(b=>b.kind==='install')){
        budget.push({amount:split.install,kind:'install',label:labels.install,source:'Норматив'});
      }
      const counts=new Map();
      for(const b of budget)counts.set(b.kind,(counts.get(b.kind)||0)+1);
      for(const b of budget){
        const part=counts.get(b.kind)===1&&['design','install','production'].includes(b.kind)?b.kind:b.key||b.kind;
        b.plan=adjustment(settings,['cost',projectRef,b.kind,part],b.date||dates[b.kind]||dates.production,b.amount);
        b.amount=b.plan.total;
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
      for(const b of budget){
        b.left=use(spent,r=>costKind(r)===b.kind&&(key(r.article)===key(b.label)||
          b.kind==='materials'&&b.key&&b.key===(KC.materialKey(r)||plan?.links?.[r.id]||KCCostPlan.materialGroup(r))),b.amount);
      }
      for(const b of budget.filter(b=>b.left)){
        b.left=use(spent,r=>costKind(r)===b.kind,b.left);
      }
      for(const b of budget.filter(b=>b.left)){
        if(b.date)b.left=use(spent,r=>['materials','design'].includes(costKind(r)),b.left);
        push(b.plan.date,-b.left,b.label,b.kind,b.source,name,'',b.plan);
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
  return {balanceAxis,dailyVolumes,adjustment,periods,recentExpenses,nextPayment,calculate,candidates,labels,end,defaults,readRates,splitBudget};
})();
