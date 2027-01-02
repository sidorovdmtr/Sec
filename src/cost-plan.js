// План в копейках. Прогноз не создаёт операции и не изменяет закупочную смету.
const KCCostPlan = (function(){
  const norm=v=>String(v??'').toLowerCase().replace(/ё/g,'е').replace(/²/g,'2').replace(/[^а-яa-z0-9]+/g,' ').trim();
  const areaLabel=v=>/^(общая |суммарная )?площадь( всех)? листов(ого|ых)?( материал[а-я]*)?( м2| кв м)?$/.test(norm(v));
  const metrics={fixed:'Доля постоянных расходов',profit:'Чистая прибыль',tax:'Налог',drr:'ДРР'};
  const direct={...KC.materialCategories,production:'Производство',design:'Проектирование'};
  const materialLabels=KC.materialCategories;
  function materialGroup(op){
    const explicit=KC.materialKey(op);
    if(explicit)return explicit;
    const inferred=category(op.article);
    if(Object.hasOwn(KC.materialCategories,inferred))return inferred;
    return /^(закупка |покупка |приобретение )?(листовы[ех] |листовой |строительные )?материал(ы|а|ов)?( |$)|^(лдсп|мдф|дсп)$/.test(norm(op.article))?'otherMaterials':'';
  }
  function category(name,description=''){
    const a=norm(name);
    if(/^(доля )?постоянн|^косвенные расходы/.test(a))return 'fixed';
    if(/^(чистая )?прибыль/.test(a))return 'profit';
    if(/^налог(и| на| |$)/.test(a))return 'tax';
    if(/^(дрр|доля рекламных расходов)( |$)/.test(a))return 'drr';
    if(/^(проектирование|проектировщик|услуги проектировщика)( |$)/.test(a)||a==='проект'||
       (/^услуги подрядчик(а|ов)$/.test(a)&&/^(проект|проектирование|проектировщик)( |$)/.test(norm(description))))return 'design';
    if(/^(прочие материалы|прочий материал|другие материалы|материалы прочие)$/.test(a))return 'otherMaterials';
    const hits=[['supplies',/расходник|расходны[ехй] материал|расходный материал/],['body',/корпус/],['front',/фасад/],['production',/^производство( |$)/],['hardware',/фурнитур/],['top',/столешниц/]].filter(([,re])=>re.test(a));
    return hits.length===1?hits[0][0]:'article:'+a;
  }
  function compare(d,c,ops,overhead,extraTax){
    const rows=new Map(),assignments=[];
    function line(id,label){
      if(!rows.has(id))rows.set(id,{id,label,plan:null,fact:null});
      return rows.get(id);
    }
    for(const [id,label] of Object.entries(direct))line(id,label);
    for(const item of c.items){
      const id=item.key;
      const r=line(id,materialLabels[id]||item.article);
      r.plan=(r.plan??0)+item.amount;
    }
    if(!d.file)line('design').plan=c.design;
    for(const [id,label] of Object.entries(metrics)){
      const r=line(id,label);
      r.plan=c.indicators[id]??null;
      r.percent=c.percent[id];
    }
    let spent=0,received=0,total=0,count=0;
    for(const op of ops){
      if(op.amount>0){received+=op.amount;continue;}
      if(!op.amount)continue;
      spent-=op.amount;
      const inferred=category(op.article,op.description);
      const link=d.links?.[op.id];
      const assigned=link==='unspecified'?'otherMaterials':link;
      const explicit=KC.materialKey(op);
      const id=explicit?explicit:assigned&&rows.has(assigned)&&assigned!=='profit'&&assigned!=='fixed'?assigned:
        rows.has(inferred)&&!['fixed','profit'].includes(inferred)?inferred:materialGroup(op)||'unmatched';
      const r=line(id,materialLabels[id]||'Требуют сверки');
      r.fact=(r.fact??0)-op.amount;
      if(id!=='tax'&&id!=='drr'){total-=op.amount;count++;}
      if(!explicit)assignments.push({op,id,assigned});
    }
    if(extraTax)line('tax').fact=(line('tax').fact??0)+extraTax;
    line('fixed').fact=overhead;
    if(received&&overhead!=null)line('profit').fact=received-spent-overhead-extraTax;
    const materials=[...rows.values()].filter(r=>Object.hasOwn(materialLabels,r.id));
    const sum=k=>materials.reduce((n,r)=>r[k]==null?n:(n??0)+r[k],null);
    return {rows:[...rows.values()],materials,materialPlan:sum('plan'),materialFact:sum('fact'),assignments,total:count?total:null};
  }
  function locate(rows){
    let best={header:0,article:0,amount:1,area:-1,score:0};
    rows.slice(0,40).forEach((row,header)=>{
      const cells=row.map(norm);
      const article=cells.findIndex(v=>/^(статья|статья затрат|статья расходов|статьи расходов|категория|вид расходов|вид затрат|наименование|расходы|затраты)$/.test(v));
      const amount=cells.findIndex(v=>/^(плановая |общая )?(сумма|стоимость|итого|план|затраты|всего)( по статье| расходов| затрат)?( руб| р| рублей)?$/.test(v));
      const score=Number(article>=0)+Number(amount>=0&&amount!==article);
      if(score>best.score) best={header,article:article<0?0:article,amount:amount<0?1:amount,area:row.findIndex(areaLabel),score};
    });
    return best;
  }
  function workbook(X,file,bytes){
    if (!X) throw Error('Модуль Excel не загрузился. Проверьте соединение и обновите приложение.');
    if(bytes.byteLength>8*1024*1024) throw Error('Файл больше 8 МБ. Выгрузите таблицы без изображений.');
    const book=X.read(bytes,{type:'array',cellNF:true,cellHTML:false,bookVBA:false,sheetRows:2001});
    let cells=0;
    const sheets=[];
    for(const name of book.SheetNames){
      const ws=book.Sheets[name];
      if(!ws?.['!ref'])continue;
      const range=X.utils.decode_range(ws['!fullref']||ws['!ref']);
      const width=range.e.c-range.s.c+1,height=range.e.r-range.s.r+1;
      cells+=width*height;
      if(width>80||height>2000||cells>50000)throw Error('Слишком большая таблица. До 2 000 строк и 80 столбцов на лист, всего до 50 000 ячеек.');
      const rows=Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>{
        const cell=ws[X.utils.encode_cell({r:i+range.s.r,c:j+range.s.c})];
        if(!cell)return '';
        if(typeof cell.v==='number'&&cell.z?.includes('%'))return Number((cell.v*100).toFixed(6))+'%';
        if(cell.t==='e'||(cell.f&&cell.v==null))return '⚠ Нет значения';
        return typeof cell.v==='number'&&!X.SSF.is_date(cell.z||'')?cell.v:String(cell.w??cell.v??'');
      }));
      sheets.push({name,rows,offset:range.s.r});
    }
    if(!sheets.length)throw Error('В файле нет заполненных листов.');
    const index=Math.max(0,sheets.findIndex(s=>locate(s.rows).score===2));
    return {file,sheets,index};
  }
  function mapSheet(d,reset=true){
    const sheet=d.sheets[d.index],rows=sheet.rows;
    if(reset)Object.assign(d,locate(rows));
    const description=rows[d.header].findIndex(x=>/^(описание|комментарий|назначение|примечание)$/.test(norm(x)));
    d.lines=[];d.areaText='';
    for(const [i,row] of rows.entries()){
      const pos=row.findIndex(areaLabel);
      if(pos>=0&&i!==d.header){
        const value=row.slice(pos+1).find(x=>x!=='');
        if(value!=null)d.areaText=String(value);
        continue;
      }
      if(i<=d.header)continue;
      const name=String(row[d.article]??'').trim(),value=String(row[d.amount]??'').trim();
      const area=d.area<0?'':String(row[d.area]??'').trim();
      if(!name&&!value&&!area)continue;
      const total=/^(итог|всего|подытог|общая стоимость|сумма договора|прибыль|наценка|рентабельность|цена продажи)/.test(norm(name));
      const key=category(name,row[description]);
      const kind=Object.hasOwn(metrics,key)||key==='design'?key:total?'skip':'cost';
      d.lines.push({row:i+sheet.offset+1,name,value,area,kind});
    }
    d.included=false;
  }
  function productType(d,name){
    return d?.type||(/кухн|кухон/i.test(name)?'kitchen':/шкаф/i.test(name)?'wardrobe':'other');
  }
  function calculate(d,contract,parse){
    const errors=[],items=[],file=!!d.file;
    let sum=0,explicit=null,area=0,hasArea=false;
    if(file && (d.article===d.amount||[d.article,d.amount].includes(d.area)))errors.push('Выберите разные столбцы.');
    const names=new Map(),indicators={},percent={};
    for(const l of d.lines){
      if(l.kind==='skip')continue;
      if(Object.hasOwn(metrics,l.kind)){
        const pct=l.value.trim().endsWith('%');
        const n=pct?Number(l.value.trim().slice(0,-1).trim().replace(',','.')):parse(l.value);
        if((pct?(!Number.isFinite(n)||!/[0-9]/.test(l.value)):!Number.isSafeInteger(n))||Object.hasOwn(pct?percent:indicators,l.kind))
          errors.push('Строка '+l.row+' — проверьте значение или повтор показателя.');
        else (pct?percent:indicators)[l.kind]=n;
        continue;
      }
      const amount=parse(l.value);
      if(!l.name.trim()||!Number.isSafeInteger(amount)||amount<0){
        errors.push('Строка '+l.row+' — укажите статью и сумму или исключите строку.');continue;
      }
      if(l.kind==='design')explicit=(explicit??0)+amount;
      sum+=amount;
      const article=l.name.trim(),auto=category(article);
      const mapped=Object.hasOwn(metrics,auto)||auto==='design'?'article:'+norm(article):auto;
      const key=l.kind==='design'?'design':materialGroup({article,amount:-1})||mapped;
      const entry=names.get(key)||{article,key,amount:0};
      entry.amount+=amount;
      names.set(key,entry);
      if(!d.areaText.trim()&&l.area.trim()){
        const n=Number(l.area.trim().replace(',','.'));
        if(!Number.isFinite(n)||n<0)errors.push('Строка '+l.row+' — проверьте площадь.');
        else {area+=n;hasArea=true;}
      }
    }
    if(d.areaText.trim()){area=Number(d.areaText.trim().replace(',','.'));hasArea=true;}
    if(hasArea&&(!Number.isFinite(area)||area<0||area>1000000))errors.push('Проверьте площадь листового материала.');
    const manual=!file&&d.designText?.trim()?parse(d.designText):null;
    if(!file&&d.designText?.trim()&&(!Number.isSafeInteger(manual)||manual<0))errors.push('Проверьте сумму проектирования.');
    const design=explicit??(Number.isSafeInteger(manual)&&manual>=0?manual:null)??(d.type==='kitchen'?2500000:d.type==='wardrobe'?1500000:1200000);
    if(file&&!names.size)errors.push('Выберите лист со статьями и суммами.');
    if(!file&&contract)sum=Math.round(contract/2);
    const add=file&&explicit===null&&!d.included;
    if(add&&design!=null){sum+=design;names.set('design',{article:'Проектирование',amount:design,key:'design'});}
    if(!Number.isSafeInteger(sum))errors.push('Проверьте итоговую сумму.');
    if(!file&&sum&&design>sum)errors.push('Проектирование превышает норматив прямых расходов. Проверьте договор.');
    items.push(...names.values());
    return {indicators,percent,total:errors.length||(!file&&!contract)?null:sum,items,design,explicit,area:hasArea?area:null,errors,add};
  }
  return {productType,workbook,mapSheet,calculate,compare,metrics,materialGroup,materialLabels};
})();
