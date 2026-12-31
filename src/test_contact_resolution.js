const assert=require('node:assert/strict');
const test=require('node:test');
global.window={};
require('./contacts');
const {createRepository,nearby}=window.KCContacts;
function repository() {
  const values={};
  return createRepository({local:{read:key=>values[key],write:(key,data)=>values[key]=data}});
}
const ready=()=>true;
test('Повтор и разные варианты номера не дублируют карточку',async()=>{
  const repo=repository();
  const person={type:'lead',phone:'+7 000 111-22-33'};
  const a=await repo.ensure([],{},person,ready);
  const b=await repo.ensure([],{},person,ready);
  assert.equal(a.id,b.id);
  const named=await repo.ensure([a],{},{type:'client',phone:'80001112233',name:'Тест'},ready);
  assert.equal(named.id,a.id);
  assert.equal(named.name,'Тест');
  assert.equal((await repo.list()).length,1);
});
test('Разные номера, однофамильцы и конфликт имени с телефоном требуют выбора',async()=>{
  const repo=repository(), a={name:'Иванов',phone:'70001111111',id:'a'}, b={...a,id:'b',phone:'70002222222'};
  for (const query of [{name:a.name},{phone:b.phone,name:'Другой'},{name:a.name,phone:'70003333333'}]) {
    await assert.rejects(repo.ensure([a,b],{},query,ready),/Проверьте/);
  }
  assert.equal((await repo.ensure([a,b],{},b,ready)).id,b.id);
  assert.equal((await repo.list()).length,0);
});
test('Алиасы, похожие имена, ограничения сметы и отмена',async()=>{
  const repo=repository(), a={name:'ООО ТБМ',id:'id',type:'client'};
  assert.equal(nearby([a],{},'TBM')[0].id,a.id);
  assert.equal((await repo.ensure([a],{tbm:'id'},{name:'TBM'},ready)).id,a.id);
  await assert.rejects(repo.ensure([a],{},{name:a.name,type:'supplierOnly'},ready),/поставщика/);
  await assert.rejects(repo.ensure([],{},a,()=>false),/изменилась/);
  assert.equal((await repo.list()).length,0);
});
