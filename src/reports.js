(function () {
  'use strict';
  const key = value => KCContacts.nameKey(value);
  function nameAfter(value, names) {
    const seen=new Set();
    while (value && Object.hasOwn(names,key(value)) && !seen.has(key(value))) {
      const current=key(value), next=names[current];
      if (key(next)===current) return next;
      seen.add(current);value=next;
    }
    return value;
  }
  function articleFor(record, settings, articles) {
    const name=key(nameAfter(record.counterparty,settings.names));
    const direction=record.amount<0?'expense':'income';
    const id=settings.locks[JSON.stringify([name,direction])];
    return articles.find(article=>article.id===id && article.kind===direction && !article.system && !article.archived);
  }
  function unclassified(article) {
    return !article || /^нераспредел[её]нные (расходы|приходы|доходы)$/.test(key(article));
  }
  function yearRows(records, from, to) {
    return records.filter(record=>!record.deleted && !KC.isTransfer(record) && record.date>=from && record.date<=to);
  }
  function canonicalChanges(records, names) {
    return records.filter(r=>!r.deleted&&!KC.isTransfer(r)&&r.counterparty)
      .map(row=>({row,value:nameAfter(row.counterparty,names)})).filter(item=>item.value!==item.row.counterparty)
      .map(item=>({row:item.row,patch:{counterparty:item.value}}));
  }
  function lockedChanges(records, settings, articles, selection) {
    return records.flatMap(row=>{
      if (row.deleted||KC.isTransfer(row)||!row.amount||!unclassified(row.article)) return [];
      const name=key(nameAfter(row.counterparty,settings.names));
      if (!name||selection && !selection.has(JSON.stringify([name,row.amount<0?'expense':'income']))) return [];
      const article=articleFor(row,settings,articles);
      return article ? [{row,patch:{article:article.name}}] : [];
    });
  }
  function projectMatches(records,name,card,settings,pending) {
    const linked=records.filter(r=>r.project===name&&!r.deleted&&!KC.isTransfer(r)&&KC.validDate(r.date));
    const period=KC.projectPeriod(card,KC.projectOperationBounds(linked).get(name));
    const party=r=>key(nameAfter(r.counterparty,settings.names));
    const parties=new Map(), dates=new Set(), orders=new Set();
    for (const r of linked) {
      const cp=party(r);
      if (cp) {
        if (!parties.has(cp)) parties.set(cp,[]);
        parties.get(cp).push(r);
      }
      dates.add(r.date);
      if (key(r.order)) orders.add(key(r.order));
    }
    const normalize=s=>key(s).replace(/[^а-яёa-z0-9]+/gi,' ').trim();
    const title=normalize(name);
    for (const number of name.match(/\d{3,}/g)||[]) orders.add(number);
    const nearby=new Set();
    for (const date of dates) for (let d=-5;d<=5;d++) nearby.add(Date.parse(date)+d*86400000);
    return records.flatMap(row=>{
      if (row.project||row.deleted||KC.isTransfer(row)||!row.amount||pending.has(row.id)||!KC.validDate(row.date)) return [];
      const reasons=[];
      let score=0;
      function add(label,points) { reasons.push(label);score+=points; }
      const text=' '+normalize([row.order,row.docNo,row.description,row.comment,row.purpose].join(' '))+' ';
      if (title.length>=3&&text.includes(' '+title+' ')) add('Название проекта',5);
      if (orders.has(key(row.order))||[...orders].some(n=>n.length>=3&&text.includes(' '+normalize(n)+' '))) add('Номер заказа',5);
      const similar=parties.get(party(row));
      if (!score&&!similar) return [];
      if (period.valid&&row.date>=period.from&&row.date<=period.to) add('В период проекта',1);
      if (similar) {
        add('Тот же контрагент',2);
        if (similar.some(r=>r.amount===row.amount||r.amount*row.amount>0&&!unclassified(row.article)&&r.article===row.article)) add('Похожая операция',2);
      }
      if (nearby.has(Date.parse(row.date))) add('До 5 дней от платежа',2);
      return score>=3?[{row,reasons,score}]:[];
    }).sort((a,b)=>b.score-a.score||b.row.date.localeCompare(a.row.date));
  }
  function projectHints(row, candidates, records) {
    const text=key([row.order,row.docNo,row.description].filter(Boolean).join(' '));
    const related=records.filter(other=>other.id!==row.id && other.date?.slice(0,7)===row.date?.slice(0,7) &&
      key(other.counterparty)===key(row.counterparty) && row.counterparty);
    const names=new Set(related.map(item=>item.project));
    return candidates.filter(name=>key(name).length>=4&&text.includes(key(name))||names.has(name));
  }
  const sections=['names','locks','years','reviewed','management'];
  const equal=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
  function configDiff(before,after) {
    return sections.flatMap(section=>[...new Set([...Object.keys(before[section]||{}),...Object.keys(after[section]||{})])]
      .filter(id=>!equal(before[section]?.[id],after[section]?.[id]))
      .map(id=>({section,id,before:before[section]?.[id]??null,after:after[section]?.[id]??null})));
  }
  function applyConfig(settings,changes) {
    const next=structuredClone(settings);
    for (const change of changes) {
      if (!sections.includes(change.section)) throw new Error('Неизвестный параметр редактора.');
      const map=next[change.section] ||= {};
      const current=Object.hasOwn(map,change.id)?map[change.id]:null;
      if (!equal(current,change.before)) throw new Error('Настройки изменились. Обновите предпросмотр.');
      if (change.after===null) delete map[change.id];
      else Object.defineProperty(map,change.id,{value:change.after,writable:true,enumerable:true,configurable:true});
    }
    return next;
  }
  function projectDateSuggestions(records,projects,selected) {
    const bounds=KC.projectOperationBounds(records.filter(r=>!KC.isSalesAdvance(r)));
    return selected.flatMap(name=>{
      const project=projects[name];
      if (!project||KC.projectInTrash(project)) return [];
      const start=KC.crmField(project,'start'), due=KC.crmField(project,'due');
      if (start&&due) return [];
      const [first,last]=bounds.get(name)||['',''];
      return [{name,start,due,first,last,
        proposedStart:start||(due&&first>due?'':first),
        proposedDue:due||(start&&last&&last<start?'':last)}];
    });
  }
  function projectDateRows(draft,projects) {
    const values=new Map();
    for (const item of draft.filter(entry=>entry.kind==='project-date')) {
      const current=projects[item.name];
      if (!current||KC.projectInTrash(current)) throw new Error('Проект недоступен: '+item.name);
      const before={},after={};
      for (const [field,value] of Object.entries(item.fields)) {
        const date=KC.crmField(current,field);
        if (date===value) continue;
        if (date) throw new Error('В проекте уже заполнена дата: '+item.name+'. Проверьте черновик.');
        if (!KC.validDate(value)) throw new Error('Проверьте даты проекта «'+item.name+'».');
        before[field]='';after[field]=value;
      }
      const start=after.start||KC.crmField(current,'start'), due=after.due||KC.crmField(current,'due');
      if (start&&due&&start>due) throw new Error('Дата окончания раньше начала: '+item.name);
      if (after.due) {
        before.dueFromOperations=KC.crmField(current,'dueFromOperations');
        after.dueFromOperations='yes';
      }
      if (Object.keys(after).length) values.set(item.name,{kind:'project',id:item.name,date:'',before,after});
    }
    return [...values.values()];
  }
  function updateProjectDates(project,item,at) {
    if (!project||KC.projectInTrash(project)||Object.keys(item.before).some(field=>!equal(KC.crmField(project,field),item.before[field]))) {
      throw new Error('Даты проекта изменились: '+item.id+'. Повторите предпросмотр.');
    }
    const next={...project,f:{...project.f,...item.after},updatedAt:at};
    const start=KC.crmField(next,'start'), due=KC.crmField(next,'due');
    if (start&&due&&start>due) throw new Error('Дата окончания раньше начала: '+item.id);
    return next;
  }
  function calendarDuration(project,bounds) {
    return KC.projectPeriod(project,bounds).days;
  }
  // Решения по годам сосуществуют с прежними списками years[YYYY].
  const policyId=name=>'policy:'+name;
  function reportingYears(records,cards,years) {
    const bounds=KC.projectOperationBounds(records), legacy=new Map();
    for (const [year,names] of Object.entries(years)) {
      if (!/^\d{4}$/.test(year)||!Array.isArray(names)) continue;
      for (const name of new Set(names)) {
        if (!legacy.has(name)) legacy.set(name,[]);
        legacy.get(name).push(year);
      }
    }
    const result=new Map();
    for (const name of new Set([...Object.keys(cards),...bounds.keys()])) {
      const dates=KC.projectPeriod(cards[name],bounds.get(name));
      const span=[dates.first,dates.last,dates.from,dates.to].filter(Boolean).sort();
      if (!span.length) continue;
      const prior=legacy.get(name)||[], explicit=years[policyId(name)]||'';
      const choice=explicit||(prior.length===1?prior[0]:'');
      const first=span[0].slice(0,4), last=span.at(-1).slice(0,4);
      const options=new Set([...prior,first,last]);
      if (choice && choice!=='split') options.add(choice);
      let longYears=0;
      for (let y=Number(first);y<=Number(last);y++) {
        const year=String(y);
        options.add(year);
        const start=dates.from>year+'-01-01'?dates.from:year+'-01-01';
        const end=dates.to<year+'-12-31'?dates.to:year+'-12-31';
        if (end>=start && KC.diffDays(end,start)+1>90) longYears++;
      }
      result.set(name,{name,dates,first,last,years:[...options].sort(),choice,explicit,
        crossing:options.size>1||!!explicit,recommendSplit:longYears>=2});
    }
    return result;
  }
  function annualRows(records,year,policies) {
    return records.filter(row=>{
      if (!row.project||row.deleted||KC.isOffReport(row)||!KC.validDate(row.date)) return false;
      const choice=policies.get(row.project)?.choice;
      return (choice && choice!=='split'?choice:row.date.slice(0,4))===year;
    });
  }
  function buildPackage(draft,records,settings,articles,projects={}) {
    const next=structuredClone(settings), original=new Map(records.map(row=>[row.id,row]));
    const work=new Map(records.map(row=>[row.id,row])), changes=new Map();
    function patch(row,fields) {
      const current=work.get(row.id);
      work.set(row.id,{...current,...fields});
      changes.set(row.id,{...changes.get(row.id),...fields});
    }
    const fill=new Set(), all=draft.some(item=>item.kind==='fill');
    for (const item of draft) {
      if (item.kind==='management') {
        next.management ||= {};
        if (!equal(next.management[item.field],item.base)) throw new Error('Настройки учёта изменились. Обновите черновик.');
        if (item.value===null) delete next.management[item.field];
        else next.management[item.field]=item.value;
      } else if (item.kind==='names') {
        const aliases=Object.fromEntries(item.entries);
        const targets=new Set(item.entries.map(entry=>key(entry[1])));
        for (const entry of item.entries) {
          if (targets.has(entry[0])&&key(entry[1])!==entry[0]) throw new Error('Одно имя выбрано итоговым и исходным в разных группах.');
        }
        next.names={...next.names,...aliases};
        targets.forEach(name=>{delete next.names[name];});
        for (const [lock,article] of Object.entries(next.locks)) {
          const [name,direction]=JSON.parse(lock), moved=JSON.stringify([key(nameAfter(name,next.names)),direction]);
          if (moved===lock) continue;
          if (next.locks[moved]&&next.locks[moved]!==article) throw new Error('У объединяемых имён разные закреплённые статьи.');
          next.locks[moved]=article;delete next.locks[lock];
        }
        canonicalChanges([...work.values()],aliases).forEach(entry=>patch(entry.row,entry.patch));
        for (const [name,canonical] of item.entries) {
          Object.defineProperty(next.reviewed,name,{value:true,writable:true,enumerable:true,configurable:true});
          Object.defineProperty(next.reviewed,key(canonical),{value:true,writable:true,enumerable:true,configurable:true});
        }
      } else if (item.kind==='lock'||item.kind==='unlock') {
        const name=key(nameAfter(item.name,next.names)), lock=JSON.stringify([name,item.direction]);
        if (item.kind==='unlock') {delete next.locks[lock];continue;}
        if (!articles.some(a=>a.id===item.article && a.kind===item.direction&&!a.archived&&!a.system)) throw new Error('Закрепляемая статья недоступна.');
        next.locks[lock]=item.article;
        Object.defineProperty(next.reviewed,name,{value:true,writable:true,enumerable:true,configurable:true});
        fill.add(lock);
      } else if (item.kind==='match') {
        const row=work.get(item.record);
        if (!row||row.deleted||row.project||KC.isTransfer(row)||row.updatedAt!==item.base||KC.projectInTrash(projects[item.project]))
          throw new Error('Операция или проект изменились. Повторите подбор.');
        patch(row,{project:item.project});
      } else if (item.kind==='year-policy') {
        const id=policyId(item.name);
        if ((settings.years[id]||'')!==item.base) throw new Error('Решение по году изменилось. Обновите черновик для проекта «'+item.name+'».');
        if (item.value!=='split'&&!/^\d{4}$/.test(item.value)) throw new Error('Укажите год или разделение.');
        next.years[id]=item.value;
      } else if (item.kind==='projects') next.years[item.year]=item.projects;
      else if (item.kind==='review') Object.defineProperty(next.reviewed,item.name,{value:true,writable:true,enumerable:true,configurable:true});
      else if (item.kind==='operation') {
        const row=work.get(item.record);
        if (!row || row.deleted || KC.isTransfer(row)) throw new Error('Операция из черновика недоступна.');
        if (original.get(row.id).updatedAt!==item.base &&
            !Object.keys(item.fields).every(field=>equal(row[field],item.fields[field]))) throw new Error('Операция из черновика изменилась. Уберите её из правок и откройте заново.');
        patch(row,item.fields);
      }
    }
    if (all||fill.size) lockedChanges([...work.values()],next,articles,all?null:fill).forEach(entry=>patch(entry.row,entry.patch));
    const rows=[...changes].flatMap(([id,fields])=>{
      const row=original.get(id);
      const keys=Object.keys(fields).filter(field=>!equal(row[field],fields[field]));
      return keys.length?[{id,date:row.date,base:row.updatedAt||'',before:Object.fromEntries(keys.map(field=>[field,row[field]??''])),
        after:Object.fromEntries(keys.map(field=>[field,fields[field]]))}]:[];
    });
    return {rows:rows.concat(projectDateRows(draft,projects)),config:configDiff(settings,next)};
  }
  function rollbackPackage(entries,records,settings,projects={}) {
    const rows=new Map(records.map(row=>[row.id,row])), operations=new Map(), config=new Map();
    entries.forEach(entry=>{
      for (const row of entry.rows) {
        const id=JSON.stringify([row.kind||'operation',row.id]);
        const value=operations.get(id)||{id:row.id,...(row.kind?{kind:row.kind}:{}),date:row.date,before:{},after:{}};
        for (const field of Object.keys(row.after)) {
          if (Object.hasOwn(value.after,field)&&!equal(value.after[field],row.after[field])) throw new Error('Между сохранениями это поле менялось вне редактора.');
          if (!Object.hasOwn(value.before,field)) value.before[field]=row.after[field];
          value.after[field]=row.before[field];
        }
        operations.set(id,value);
      }
      for (const setting of entry.config) {
        const id=JSON.stringify([setting.section,setting.id]), previous=config.get(id);
        if (previous&&!equal(previous.after,setting.after)) throw new Error('Между сохранениями правило изменилось.');
        config.set(id,{...setting,before:previous?previous.before:setting.after,after:setting.before});
      }
    });
    const good=[], conflicts=[];
    for (const item of operations.values()) {
      if (item.kind==='project') {
        try {updateProjectDates(projects[item.id],item,'');good.push(item);}
        catch (_) {conflicts.push(item);}
        continue;
      }
      const row=rows.get(item.id);
      if (!row||row.deleted||!Object.keys(item.before).every(field=>equal(row[field]??'',item.before[field]))) conflicts.push(item);
      else good.push({...item,base:row.updatedAt||''});
    }
    const settingsToRestore=[];
    for (const item of config.values()) {
      if (!equal(settings[item.section]?.[item.id],item.before)) conflicts.push(item);
      else if (!equal(item.before,item.after)) settingsToRestore.push(item);
    }
    return {rows:good,config:settingsToRestore,conflicts};
  }
  window.KCReports={projectMatches,reportingYears,annualRows,policyId,nameAfter,articleFor,unclassified,yearRows,canonicalChanges,lockedChanges,projectHints,buildPackage,applyConfig,rollbackPackage,equal,projectDateSuggestions,updateProjectDates,calendarDuration};
}());
