// Атрибуция по календарным событиям. Бюджет — аналитика, не дополнительное списание.
const Channels=(()=>{
  const clean=v=>String(v||'').trim().replace(/\s+/g,' ');
  const key=v=>clean(v).toLocaleLowerCase('ru').replace(/ё/g,'е');
  const source=card=>clean(card?.f?.source??card?.lead?.f?.source);
  const lock=a=>'channel:'+key(a);
  const budget=(name,m)=>'budget:'+m+':'+key(name);
  function names(meta,p={}){
    const map=new Map();
    function add(v){if(key(v)&&!map.has(key(v)))map.set(key(v),clean(v));}
    Object.values(meta.projects||{}).forEach(c=>add(source(c)));
    Object.values(meta.leads||{}).forEach(l=>add(l.f?.source));
    for(const [k,v] of Object.entries(p)){
      if(k.startsWith('channel:'))add(v);
      if(k.startsWith('budget:')&&v!=null)add(k.slice(15));
    }
    return map;
  }
  function report(meta,p,d){
    const labels=names(meta,p), months=d.months.map(x=>x.m);
    const table=new Map(), orders=[],bounds=KC.projectOperationBounds(d.history.map(x=>x.r));
    const contracts=KC.contractMap(d.history.map(x=>x.r),meta.projects,meta.leads,d.end);
    const blank=()=>({orders:0,leads:0,income:0,contracts:0,auto:0,spend:null});
    const group=v=>{
      const id=key(v);
      if(!table.has(id))table.set(id,{id,name:labels.get(id)||clean(v)||'Без источника',series:new Map(months.map(m=>[m,blank()])),...blank()});
      return table.get(id);
    };
    const locked=new Set();
    for(const [k,v] of Object.entries(p))if(k.startsWith('channel:')&&v)locked.add(key(v));
    const inScope=date=>KC.validDate(date)&&months.includes(date.slice(0,7))&&date<=d.end;
    for(const lead of Object.values(meta.leads||{})){
      const date=lead.createdAt?.slice(0,10);
      if(!lead.deleted&&!lead.trash?.deleted&&inScope(date))group(lead.f?.source).series.get(date.slice(0,7)).leads++;
    }
    for(const [name,card] of Object.entries(meta.projects||{})){
      if(KC.projectInTrash(card))continue;
      const f=card.f||{};
      const date=[f.contractDate,f.prepay,f.start,bounds.get(name)?.[0],card.createdAt?.slice(0,10),card.hist?.find(e=>/^(Карточка создана|Создан из лида)/.test(e.t))?.at?.slice(0,10)].find(KC.validDate);
      if(!inScope(date))continue;
      const ch=group(source(card)), x=ch.series.get(date.slice(0,7)), sum=contracts.get(name)?.total;
      x.orders++;
      if(Number.isFinite(sum))x.contracts+=sum;
      orders.push([ch.name,name,date,Number.isFinite(sum)?sum/100:'—']);
    }
    for(const {r,code} of d.lines){
      const m=r.date.slice(0,7);
      if(r.amount>0&&code==='op')group(r.project?source(meta.projects[r.project]):'').series.get(m).income+=r.amount;
      const name=p[lock(r.article)];
      if(r.amount<0&&name)group(name).series.get(m).auto-=r.amount;
    }
    for(const name of labels.values()){
      if(locked.has(key(name))||months.some(m=>p[budget(name,m)]!=null))group(name);
    }
    const rows=[...table.values()];
    for(const ch of rows){
      for(const [m,x] of ch.series){
        x.manual=p[budget(ch.name,m)]??null;
        x.spend=x.manual??(locked.has(ch.id)?x.auto:null);
        for(const k of ['orders','leads','contracts','income','auto'])ch[k]+=x[k];
        if(x.spend!==null)ch.spend=(ch.spend||0)+x.spend;
      }
      ch.partial=ch.spend!==null&&[...ch.series.values()].some(x=>x.spend===null);
    }
    const total=k=>rows.reduce((n,r)=>n+(r[k]||0),0);
    const share=(n,den)=>den?Number((n*100/den).toFixed(2)):'—';
    const cost=(x,k)=>x.spend==null||x.partial||!x[k]?'—':Math.round(x.spend/x[k])/100;
    const rub=n=>n==null?'—':n/100;
    rows.sort((a,b)=>b.income-a.income||b.orders-a.orders||a.name.localeCompare(b.name,'ru'));
    const summary=[['Канал','Заказы','Заказы, %','Заявки','Заявки, %','Договоры, ₽','Поступления, ₽','Доля денег, %','Расход, ₽','Цена заявки, ₽','Цена заказа, ₽','Бюджет']];
    const detail=[['Месяц','Канал','Заказы','Заявки','Поступления, ₽','По статьям, ₽','Вручную, ₽','Учтено, ₽','Цена заявки, ₽','Цена заказа, ₽']];
    for(const ch of rows){
      summary.push([ch.name,ch.orders,share(ch.orders,total('orders')),ch.leads,share(ch.leads,total('leads')),rub(ch.contracts),rub(ch.income),share(ch.income,total('income')),rub(ch.spend),cost(ch,'leads'),cost(ch,'orders'),ch.partial?'Неполный':ch.spend==null?'Не задан':'Учтён']);
      for(const [m,x] of ch.series)detail.push([m,ch.name,x.orders,x.leads,rub(x.income),rub(x.auto),rub(x.manual),rub(x.spend),cost(x,'leads'),cost(x,'orders')]);
    }
    return {rows,months,summary,detail,orders:[['Канал','Проект','Дата заказа','Договор, ₽'],...orders]};
  }
  return {key,clean,names,source,lock,budget,report};
})();
