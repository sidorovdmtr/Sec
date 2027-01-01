const assert=require('node:assert/strict');
const test=require('node:test');
global.window={};
require('./contacts');
test('Счётчики учитывают только окончательный исход каждой транзакции',async()=>{
  const counts=[];
  let step=0;
  const fs={
    collection:(_,key)=>key,doc:(_,id)=>id,
    async runTransaction(_,run){
      const tx={get:async id=>({data:()=>id==='old'?{name:'Контакт'}:undefined}),set(){}};
      const index=step++;
      if (index===0) await run(tx); // Повтор Firestore при конфликте
      const result=await run(tx);
      assert.equal(counts.length,index);
      if (index===2) throw new Error('Нет подтверждения');
      return result;
    }
  };
  const repo=window.KCContacts.createRepository({fs,mode:'test'});
  const entries=['new','old','error'].map(name=>({name,keys:[name],target:name==='old'?name:''}));
  const result=await repo.importCounterparties(entries,()=>true,p=>counts.push(p));
  assert.deepEqual(counts,[
    {total:3,created:1,linked:0,failed:0},
    {total:3,created:1,linked:1,failed:0},
    {total:3,created:1,linked:1,failed:1}
  ]);
  assert.deepEqual(result,{created:1,linked:1,failed:1});
});
