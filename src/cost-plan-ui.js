  function planRepository(name){
    const mode=S.mode, user=Remote.user, key='kc.'+mode+'.costPlan.'+encodeURIComponent(name);
    const fs=CFG.firebase&&Remote.fs;
    const ref=fs&&fs.doc(reportRef(),'cost_plans',encodeURIComponent(name));
    function check(){
      if(mode!==S.mode||user!==Remote.user||!canUseReports())throw Error('Для расчёта требуется доступ владельца.');
    }
    function unpack(doc){
      if(!doc)return null;
      if(doc.project!==name||doc.version!==1)throw Error('Проверьте версию и проект расчёта.');
      return {...JSON.parse(doc.payload),revision:doc.revision,at:doc.at};
    }
    async function read(){
      check();
      const doc=fs?(await fs.getDocFromServer(ref)).data():jparse(lsGet(key),null);
      check();return unpack(doc);
    }
    async function write(plan,revision){
      check();
      const payload=JSON.stringify(plan);
      if(new TextEncoder().encode(payload).length>850000)throw Error('Данные превышают 850 КБ. Уберите лишние листы.');
      const doc={version:1,project:name,revision:revision+1,at:KC.nowISO(),payload};
      function verify(old){
        if((old?.revision||0)!==revision)throw Error('Расчёт уже изменён. Откройте карточку заново.');
      }
      if(fs){
        await fs.runTransaction(Remote.db,async tx=>{
          const old=(await tx.get(ref)).data();check();verify(old);
          if(old)tx.set(fs.doc(ref,'versions',String(old.revision)),old);
          tx.set(ref,doc);
        });
      }else{
        const old=jparse(lsGet(key),null);verify(old);
        if((old&&!lsSet(key+'.v'+revision,JSON.stringify(old)))||!lsSet(key,JSON.stringify(doc)))throw Error('Не хватает места для расчёта.');
      }
      check();return unpack(doc);
    }
    return {read,write};
  }
  function blankCost(type=''){return {type,file:'',lines:[],areaText:'',included:false};}
  function planError(e){
    return e.code==='permission-denied'?'Нет доступа к плановым расчётам. Проверьте права владельца и правила Firestore.':e.message;
  }
  async function openCost(p){
    const state=p.cost={busy:true,scope:agentScope()};
    try{
      state.repo=planRepository(p.project);
      state.saved=await state.repo.read();
      state.draft=structuredClone(state.saved||blankCost());
    }catch(e){state.error=planError(e);}
    finally{state.busy=false;if(S.pcard===p&&p.step==='cost')renderPCard();}
  }
  async function uploadCost(file){
    const p=S.pcard,s=p?.cost;
    if(!s?.draft||s.busy||!canUseReports()||p.fromTrash)return;
    s.busy=true;s.error='';renderPCard();
    try{
      if(!/\.xlsx?$/i.test(file.name)||file.size>8388608)throw Error('Выберите Excel .xlsx или .xls до 8 МБ.');
      const data=KCCostPlan.workbook(window.XLSX,file.name,await file.arrayBuffer());
      const next={...blankCost(s.draft.type),...data};
      KCCostPlan.mapSheet(next);
      s.draft=next;s.dirty=true;
    }catch(e){s.error='Загрузка не выполнена. '+planError(e);}
    finally{s.busy=false;if(S.pcard===p&&p.step==='cost')renderPCard();}
  }
  function planNumbers(d){
    return KCCostPlan.calculate(d,projectPaymentData(pkey()).total,KC.parseMoney);
  }
  function costSummary(d){
    const c=planNumbers(d),contract=projectPaymentData(pkey()),fmt=n=>n==null?'—':money(n);
    const notices=[...c.errors];
    if(!d.file&&!contract.total)notices.push('Для расчёта 50% укажите сумму договора.');
    if(!d.file&&contract.total&&!contract.entered)notices.push('Сумма договора оценена по поступлениям. Проверьте полную цену.');
    if(c.design===null)notices.push('Для оплаты проектировщика укажите площадь или выберите тип изделия.');
    if(c.byArea!==null&&c.explicit!==null&&c.byArea!==c.explicit)notices.push('В файле другая сумма проектирования. В итог вошла сумма строки Excel. Проверьте её перед сохранением.');
    return '<div class="tiny mu">'+(d.file?'По данным Excel':'Норматив · 50% договора')+'</div>'+
      frow('Прямые расходы',fmt(c.total),'',true)+
      (contract.total&&c.total!=null?frow('Доля договора',(c.total/contract.total*100).toLocaleString('ru-RU',{maximumFractionDigits:2})+'%'):'')+
      (c.area!=null&&Number.isFinite(c.area)?frow(c.area.toLocaleString('ru-RU')+' м² × 500 ₽',fmt(c.byArea)):'')+
      frow('Проектировщик',fmt(c.design))+
      '<div class="small mu">'+(c.explicit!==null?'Учтён в строках Excel.':!d.file?'Входит в 50% прямых расходов.':d.included?'Уже входит в суммы файла.':c.design!=null?'Добавлен к статьям файла один раз.':'Сумма проектирования пока не определена.')+'</div>'+
      notices.slice(0,4).map(n=>'<p class="small warn">'+esc(n)+'</p>').join('')+
      (c.items.length&&!c.errors.length?'<details><summary>По статьям · '+c.items.length+'</summary>'+c.items.map(r=>frow(esc(r.article),fmt(r.amount))).join('')+'</details>':'');
  }
  function costSelect(key,label,values,selected){
    return '<label>'+label+'<select class="input" data-cost="'+key+'">'+reportOptions(values,selected)+'</select></label>';
  }
  function costTable(d){
    const sheet=d.sheets[d.index],rows=sheet.rows,head=rows[d.header];
    const cols=head.map((v,i)=>[i,(i+1)+' · '+String(v||'Без названия').slice(0,60)]);
    return '<b>'+esc(d.file)+'</b>'+
      costSelect('index','Лист расходов',d.sheets.map((v,i)=>[i,v.name]),d.index)+
      '<details class="cost-raw"><summary>Все данные Excel · '+d.sheets.length+' л.</summary>'+d.sheets.map((sh,i)=>
        '<details data-cost-sheet="'+i+'"><summary>'+esc(sh.name)+' · '+sh.rows.length+' строк</summary><div class="cost-scroll"></div></details>').join('')+'</details>'+
      '<details '+(d.score<2?'open':'')+'><summary>Настроить столбцы</summary><div class="cost-grid">'+
      costSelect('header','Строка заголовков',rows.map((r,i)=>[i,i+sheet.offset+1]),d.header)+
      costSelect('article','Статья',cols,d.article)+costSelect('amount','Сумма, ₽',cols,d.amount)+
      costSelect('area','Площадь по строкам',[[ -1,'Нет столбца'],...cols],d.area)+'</div></details>'+
      '<p class="small mu">В итог входят только отмеченные расходы выбранного листа. Проверьте итоги, подытоги и проектирование. Смена листа или столбцов заново заполнит строки.</p>'+
      '<details open><summary>Строки расчёта · '+d.lines.length+'</summary><div class="cost-lines">'+d.lines.map((l,i)=>
        '<div class="cost-line" data-cost-index="'+i+'"><small>№ '+l.row+'</small>'+
        '<input class="input" data-line="name" aria-label="Статья" value="'+esc(l.name)+'">'+
        '<input class="input" data-line="value" aria-label="Сумма в рублях" inputmode="decimal" value="'+esc(l.value)+'">'+
        '<select class="input" data-line="kind" aria-label="Назначение строки">'+reportOptions([['cost','Расход'],['design','Проектирование'],['skip','Не учитывать']],l.kind)+'</select></div>').join('')+'</div></details>'+
      '<label class="row gap8"><input type="checkbox" data-cost="included" '+(d.included?'checked':'')+'>Проектирование уже входит в другие строки</label>';
  }
  function costView(p,readOnly){
    const s=p.cost;
    if(!canUseReports()||!s||s.scope!==agentScope())return '<p>Нет доступа к расчёту.</p>';
    if(s.busy)return '<p role="status">Обрабатываем расчёт…</p>';
    const d=s.draft, error=s.error?'<div role="alert" class="banner warn">'+esc(s.error)+'</div>':'';
    if(!d)return error+'<button class="btn" data-act="pc-cost-reload">Повторить загрузку</button>';
    return '<section class="cost-plan glass"><div class="row between wrap gap8"><b>Плановый расчёт</b><small class="pill">'+(s.dirty?'Предпросмотр':s.saved?'Сохранено · v'+s.saved.revision:'Норматив')+'</small></div>'+error+
      '<div id="cost-summary">'+costSummary(d)+'</div>'+
      (!readOnly?'<label class="estimate-upload">Загрузить расчёт Excel<input id="cost-file" type="file" accept=".xlsx,.xls"></label>':'')+
      '<fieldset '+(readOnly?'disabled':'')+'>'+(d.file?costTable(d):'')+
      '<div class="cost-grid">'+costSelect('type','Тип изделия',[['','Не выбран'],['kitchen','Кухня · 25 000 ₽'],['wardrobe','Шкаф · 15 000 ₽']],d.type)+
      '<label>Листовой материал, м²<input class="input" data-cost="areaText" placeholder="По строкам или вручную" inputmode="decimal" value="'+esc(d.areaText)+'"></label></div></fieldset>'+
      (!readOnly?'<div class="row wrap gap8"><button class="btn main" data-act="pc-cost-save" '+(!s.dirty||planNumbers(d).errors.length?'disabled':'')+'>Сохранить расчёт</button>'+
      '<button class="btn" data-act="pc-cost-cancel" '+(s.dirty?'':'hidden')+'>Отменить правки</button>'+
      (d.file?'<button class="btn" data-act="pc-cost-reset">К нормативам</button>':'')+'</div>':'')+'</section>';
  }
  function editCost(t){
    const s=S.pcard?.cost,d=s?.draft;
    if(!d||s.busy||!canUseReports()||S.pcard.fromTrash)return;
    const key=t.dataset.cost;
    if(t.dataset.line)d.lines[+t.closest('[data-cost-index]').dataset.costIndex][t.dataset.line]=t.value;
    else if(['index','header','article','amount','area'].includes(key)){
      d[key]=Number(t.value);KCCostPlan.mapSheet(d,key==='index');
      s.dirty=true;s.error='';renderPCard();
      if(key!=='index')$('[data-cost="header"]').closest('details').open=true;
      return;
    }else d[key]=key==='included'?t.checked:t.value;
    s.dirty=true;s.error='';
    $('#cost-summary').innerHTML=costSummary(d);
    $('[data-act="pc-cost-cancel"]').hidden=false;
    $('.cost-plan .pill').textContent='Предпросмотр';
    $('[data-act="pc-cost-save"]').disabled=!!planNumbers(d).errors.length;
  }
  async function costAction(a,p){
    const s=p.cost;
    if(!s||s.busy||!canUseReports()||p.fromTrash||s.scope!==agentScope())return;
    if(a==='pc-cost-reload')return openCost(p);
    if(a==='pc-cost-reset'){s.draft=blankCost(s.draft.type);s.dirty=true;}
    if(a==='pc-cost-cancel'){s.draft=structuredClone(s.saved||blankCost());s.dirty=false;}
    s.error='';
    if(a==='pc-cost-save'&&s.dirty){
      const summary=planNumbers(s.draft);
      if(summary.errors.length)return;
      s.busy=true;renderPCard();
      try{
        const {revision,at,...values}=s.draft;
        s.saved=await s.repo.write({...values,summary},s.saved?.revision||0);
        s.draft=structuredClone(s.saved);s.dirty=false;
      }catch(e){s.error=planError(e);}
      finally{s.busy=false;}
    }
    if(S.pcard===p)renderPCard();
  }
  document.addEventListener('toggle',function(e){
    const el=e.target;
    if(!el.isConnected||!el.open||!el.hasAttribute('data-cost-sheet')||!canUseReports())return;
    const sh=S.pcard.cost.draft.sheets[+el.dataset.costSheet];
    el.querySelector('div').innerHTML='<table>'+sh.rows.map((r,i)=>'<tr><th>'+(sh.offset+i+1)+'</th>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</table>';
  },true);
