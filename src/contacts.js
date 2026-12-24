(function () {
  'use strict';
  function createRepository(options) {
    const {fs, db, mode, local} = options;
    const contacts = fs && fs.collection(db,'money_'+mode+'_contacts');
    const jobs = fs && fs.collection(db,'money_'+mode+'_contact_jobs');
    const read = key => local.read(key) || {};
    const contactRef = id => fs.doc(contacts,id);
    const jobRef = id => fs.doc(jobs,id);
    const now = () => new Date().toISOString();
    async function list(collection, key) {
      return collection ? (await fs.getDocsFromServer(collection)).docs.map(row => row.data()) : Object.values(read(key));
    }
    function previouslyChanged(current, before) {
      if ((current?.revision || 0) !== (before?.revision || 0)) throw new Error('Контакт изменился. Откройте свежую карточку.');
    }
    async function save(before, values) {
      const row = {...values,id:before?.id || crypto.randomUUID()};
      function next(current) {
        previouslyChanged(current,before);
        if (current && (current.type==='supplier') !== (row.type==='supplier')) {
          throw new Error('Создайте отдельную карточку для поставщика.');
        }
        return {...current,...row,revision:(current?.revision || 0)+1,createdAt:current?.createdAt || now(),updatedAt:now(),
          profiling:current?.profiling || '',profileJobId:current?.profileJobId || '',mentions:current?.mentions || [],
          profileRevision:(current?.profileRevision || 0) + (current?.features === row.features ? 0 : 1)};
      }
      if (!fs) { const data=read('contacts'); data[row.id]=next(data[row.id]); local.write('contacts',data); return data[row.id]; }
      return fs.runTransaction(db,async tx => {
        const ref=contactRef(row.id), result=next((await tx.get(ref)).data());
        tx.set(ref,result);
        return result;
      });
    }
    async function mention(id, project) {
      function next(current) {
        if (!current || current.mentions.some(row=>row.project===project)) return current;
        return {...current,revision:current.revision+1,updatedAt:now(),mentions:[...current.mentions,{project,at:now()}]};
      }
      if (!fs) { const data=read('contacts'); data[id]=next(data[id]); local.write('contacts',data); return data[id]; }
      return fs.runTransaction(db,async tx => {
        const ref=contactRef(id), before=(await tx.get(ref)).data(), result=next(before);
        if (result && result!==before) tx.set(ref,result);
        return result;
      });
    }
    async function requestProfile(contact) {
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([contact.id,contact.profileRevision])));
      const id=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      const job={id,agent:'negotiator',contactId:contact.id,sourceRevision:contact.profileRevision,notes:contact.features,
        title:'Профайлинг контакта',summary:'Подготовить рекомендации по общению на основе заметки менеджера.',
        status:'waiting',createdAt:now(),completedAt:'',response:'',resultState:''};
      function check(current) {
        if (!current || !current.features.trim() || current.profileRevision!==contact.profileRevision ||
            current.features!==contact.features) throw new Error('Заметка изменилась или пуста.');
      }
      if (!fs) {
        check(read('contacts')[contact.id]);
        const data=read('contact_jobs');
        if (data[id]) return data[id];
        data[id]=job; local.write('contact_jobs',data); return job;
      }
      return fs.runTransaction(db,async tx=>{
        const current=(await tx.get(contactRef(contact.id))).data(), ref=jobRef(id);
        const exists=(await tx.get(ref)).data();
        check(current);
        if (exists) return exists;
        tx.set(ref,job);
        return job;
      });
    }
    async function respond(id, response, complete) {
      response=response.trim();
      if (complete && !response) throw new Error('Введите текст рекомендаций.');
      function changed(job,contact) {
        if (!job || job.status!=='waiting') throw new Error('Задание уже завершено или недоступно.');
        const applies=complete && contact?.profileRevision===job.sourceRevision;
        return {applies, job:{...job,response,...(complete ? {status:'completed',completedAt:now(),resultState:applies?'applied':'stale'} : {})}};
      }
      function applied(contact) { return {...contact,profileJobId:id,profiling:response,revision:contact.revision+1,updatedAt:now()}; }
      if (!fs) {
        const queue=read('contact_jobs'), data=read('contacts'), pending=queue[id];
        const contact=data[pending?.contactId], result=changed(pending,contact);
        queue[id]=result.job;
        if (result.applies) { data[contact.id]=applied(contact); local.write('contacts',data); }
        local.write('contact_jobs',queue);
        return result.job;
      }
      return fs.runTransaction(db,async tx=>{
        const ref=jobRef(id), job=(await tx.get(ref)).data();
        if (!job) throw new Error('Задание недоступно.');
        const target=contactRef(job.contactId), contact=(await tx.get(target)).data();
        const result=changed(job,contact);
        if (result.applies) tx.set(target,applied(contact));
        tx.set(ref,result.job);
        return result.job;
      });
    }
    return {list:()=>list(contacts,'contacts'), jobs:()=>list(jobs,'contact_jobs'), save, mention, requestProfile, respond};
  }
  window.KCContacts={createRepository};
}());
