// Управленческий слой. Все суммы до формирования Excel остаются целыми копейками.
const Management = (function(){
  const labels={op:'Операционная',equipment:'Оборудование',tax:'Налоги',loan:'Кредит получен',repay:'Платёж по кредиту',interest:'Только проценты',owner:'Расчёты с собственником',salary:'Выплата директору',other:'Операционная · не зарплата'};
  const article=r=>'article:'+JSON.stringify([Math.sign(r.amount),r.article||'']);
  const norm=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9]+/g,' ').trim();
  const actual=r=>!r.deleted&&!r.planned&&!KC.isOffReport(r)&&KC.validDate(r.date);
  function payrollCandidate(r,p){
    if(r.amount>=0||r.date<'2026-01-01'||!['cash','alfa'].includes(r.wallet)) return false;
    const party=' '+norm(r.counterparty)+' ';
    const payee=r.wallet==='cash'?' '+norm([r.article,r.description,r.note].join(' '))+' ':'';
    return String(p[r.wallet]||'').split(',').some(s=>norm(s)&&(party.includes(' '+norm(s)+' ')||payee.includes(' выплаты '+norm(s)+' ')));
  }
  function classify(r,p){
    const exception=p['row:'+r.id], group=p[article(r)];
    const candidate=payrollCandidate(r,p);
    let code=exception||group||(r.wallet==='credit'?'owner':'op');
    const text=norm([r.article,r.bankPurpose,r.description,r.note].join(' '));
    const salaryText=/(зарплат|заработн|оплата труда|(?:^| )з ?п(?: |$))/.test(text)&&!/(возврат|погашение займа|командиров|подотчет)/.test(text);
    const cashPayment=r.wallet==='cash'&&/выплаты /.test(text)&&String(p.cash||'').split(',').some(s=>norm(s)&&(' '+text+' ').includes(' выплаты '+norm(s)+' '));
    if(!exception&&candidate&&code==='op'&&(salaryText||cashPayment)) code='salary';
    if(code==='salary'&&!candidate) code='op';
    if((r.amount>0&&['equipment','tax','repay','interest','other'].includes(code))||(r.amount<0&&code==='loan'))code='op';
    const split=p['interest:'+r.id];
    const missing=code==='repay'&&(!Number.isSafeInteger(split)||split<0||split> -r.amount);
    return {r,code,candidate,review:candidate&&!exception&&code==='op',missing,
      interest:code==='interest'?-r.amount:code==='repay'&&!missing?split:0,
      unclassified:!group&&!exception&&code==='op'&&r.wallet!=='credit'};
  }
  function salary(p,month){
    if(month<'2026-01')return 0;
    const rate=Object.keys(p).filter(k=>k.startsWith('rate:')&&k.slice(5)<=month).sort().pop();
    return rate?p[rate]:0;
  }
  function calculate(records,p,from,to,today=KC.today()){
    const end=to<today?to:today;
    const history=records.filter(r=>actual(r)&&r.date<=end).map(r=>classify(r,p));
    const lines=history.filter(x=>x.r.date>=from);
    const ops=history.filter(x=>['op','other'].includes(x.code)).map(x=>x.r);
    const paid=new Map();
    for(const {r,code} of history) if(code==='salary'){
      const m=r.date.slice(0,7);
      paid.set(m,(paid.get(m)||0)-r.amount);
    }
    const payroll=[];
    let debt=0;
    for(let m='2026-01';m<=end.slice(0,7);m=KC.shiftMonth(m,1)){
      const accrued=salary(p,m), pay=paid.get(m)||0;
      if(accrued)ops.push({id:'salary:'+m,article:'Начислено директору',amount:-accrued,date:m+'-01',project:'',kind:'expense'});
      debt+=accrued-pay;
      if(m>=from.slice(0,7))payroll.push({m,accrued,pay,debt});
    }
    const months=[];
    for(let m=from.slice(0,7);m<=end.slice(0,7);m=KC.shiftMonth(m,1)){
      const x={m,income:0,direct:0,fixed:salary(p,m),equipment:0,tax:0,interest:0,received:0,spent:0,loan:0,repay:0,owner:0};
      for(const {r,code,interest} of lines){
        if(!r.date.startsWith(m)) continue;
        const a=r.amount;
        if(a>0)x.received+=a;else x.spent-=a;
        if(code==='op'||code==='other'){
          if(a>0)x.income+=a;else if(r.project)x.direct-=a;else x.fixed-=a;
        }else if(code==='equipment'||code==='tax')x[code]-=a;
        else if(['loan','repay','owner'].includes(code))x[code]+=a;
        x.interest+=interest;
      }
      x.gross=x.income-x.direct;x.operating=x.gross-x.fixed;
      x.net=x.operating-x.tax-x.interest-x.equipment;
      x.flow=x.received-x.spent;months.push(x);
    }
    const total={};
    for(const x of months)for(const k of Object.keys(x))if(k!=='m')total[k]=(total[k]||0)+x[k];
    const balances=limit=>KC.balances(records.filter(r=>r.date<=limit)).wallets;
    const closing=balances(end), opening=balances(KC.addDays(from,-1));
    const owed=id=>-closing.find(w=>w.id===id).balance;
    return {lines,history,months,total,payroll,ops,debt,closing,opening,cash:owed('cash'),credit:owed('credit'),end};
  }
  return {salary,calculate,labels,article,actual,classify,payrollCandidate};
})();
