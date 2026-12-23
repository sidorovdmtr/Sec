(function () {
  'use strict';
  const drive = 'https://www.googleapis.com/drive/v3/files';
  const scope = 'https://www.googleapis.com/auth/drive.file';
  let identity;

  function loadIdentity() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    if (!identity) identity = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('Не удалось загрузить вход Google.')); };
      document.head.appendChild(script);
    }).catch(error => { identity = null; throw error; });
    return identity;
  }

  window.KCPublicationCloud = async function (config, onAccessLost) {
    if (!config?.firebase?.projectId || !config.teamOwnerEmail) throw new Error('В этой сборке Firestore не настроен.');
    const sdk = 'https://www.gstatic.com/firebasejs/10.12.2/';
    const [appApi, authApi, fs] = await Promise.all([
      import(sdk + 'firebase-app.js'), import(sdk + 'firebase-auth.js'), import(sdk + 'firebase-firestore.js')
    ]);
    const app = appApi.getApps().length ? appApi.getApp() : appApi.initializeApp(config.firebase);
    const auth = authApi.getAuth(app);
    await auth.authStateReady();
    const owner = auth.currentUser;
    if (!owner?.emailVerified || owner.email !== config.teamOwnerEmail) throw new Error('Войдите в Kubcrafter OS под аккаунтом владельца и снова откройте «Публикации».');
    const db = fs.getFirestore(app);
    const projects = fs.collection(db, 'kubcrafter_publication_owners', owner.uid, 'projects');
    const tasks = fs.collection(db, 'kubcrafter_publication_owners', owner.uid, 'agent_tasks');
    let token = '', expires = 0, folder = '', active = true;
    const cached = new Map();
    const driveIds = new Map();
    function requireOwner() {
      if (!active || auth.currentUser?.uid !== owner.uid || !auth.currentUser?.emailVerified ||
          auth.currentUser.email !== config.teamOwnerEmail) throw new Error('Требуется повторный вход владельца.');
    }
    authApi.onAuthStateChanged(auth, () => {
      try { requireOwner(); } catch (_) {
        active = false; token = ''; folder = ''; cached.clear(); driveIds.clear(); onAccessLost();
      }
    });
    function hasDrive() { return !!token && Date.now() < expires; }
    async function request(url, options = {}) {
      requireOwner();
      if (!hasDrive()) throw new Error('Подключите Google Диск, чтобы работать с файлами публикаций.');
      const response = await fetch(url, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token }, cache: 'no-store' });
      requireOwner();
      if (response.status === 401) { token = ''; throw new Error('Сеанс Google Диска истёк. Подключите Диск снова.'); }
      if (!response.ok) {
        const error = new Error('Google Диск вернул ошибку ' + response.status + '. Проверьте доступ к папке публикаций.');
        error.status = response.status;
        throw error;
      }
      return response;
    }

    async function connectDrive() {
      requireOwner();
      if (!config.invoiceDriveClientId) throw new Error('Для Google Диска не настроен OAuth Client ID.');
      await loadIdentity();
      await new Promise((resolve, reject) => {
        const deny = () => reject(new Error('Доступ к Google Диску не предоставлен.'));
        google.accounts.oauth2.initTokenClient({
          client_id: config.invoiceDriveClientId, scope, hint: owner.email,
          callback: response => {
            if (!response.access_token) return deny();
            token = response.access_token;
            expires = Date.now() + Number(response.expires_in || 3600) * 1000 - 30000;
            folder = ''; cached.clear(); driveIds.clear();
            resolve();
          },
          error_callback: deny
        }).requestAccessToken();
      });
      try {
        // Check the Drive identity before using the per-file grant.
        const params = new URLSearchParams({fields:'user(emailAddress)'});
        const who = await request('https://www.googleapis.com/drive/v3/about?' + params).then(response => response.json());
        if (who.user?.emailAddress?.toLowerCase() !== owner.email.toLowerCase()) {
          throw new Error('Выберите на Google Диске тот же аккаунт владельца, что и в Kubcrafter OS.');
        }
      } catch (error) {
        token = '';
        throw error;
      }
    }

    async function find(query) {
      const params = new URLSearchParams({q:query,fields:'files(id),nextPageToken',pageSize:'2'});
      const result = await request(drive + '?' + params).then(response => response.json());
      if (result.files.length > 1 || result.nextPageToken) throw new Error('На Диске найдено несколько файлов с одним идентификатором.');
      return result.files[0]?.id;
    }
    async function getFolder() {
      const marker = "trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='kubcrafter' and value='publications-v1' }";
      if (!folder) folder = await find(marker) || (await request(drive + '?fields=id', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:'Kubcrafter — публикации',mimeType:'application/vnd.google-apps.folder',appProperties:{kubcrafter:'publications-v1'}})
      }).then(response => response.json())).id;
      return folder;
    }
    async function upload(asset, blob, kind) {
      const parent = await getFolder();
      const marker = asset.id + '-' + kind;
      const query = "'" + parent + "' in parents and trashed = false and appProperties has { key='material' and value='" + marker + "' }";
      const existing = await find(query);
      if (existing) return existing;
      if (!driveIds.has(marker)) {
        const generated = await request(drive + '/generateIds?count=1&space=drive').then(response => response.json());
        driveIds.set(marker, generated.ids[0]);
      }
      const driveId = driveIds.get(marker);
      const boundary = 'kc_' + crypto.randomUUID();
      const metadata = {id:driveId, name:kind === 'original' ? asset.name : asset.id + '-preview.jpg',
        parents:[parent], appProperties:{material:marker}};
      const body = new Blob([
        '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata), '\r\n--' + boundary + '\r\nContent-Type: ' + blob.type + '\r\n\r\n',
        blob, '\r\n--' + boundary + '--\r\n'
      ]);
      try {
        await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
          method:'POST', headers:{'Content-Type':'multipart/related; boundary=' + boundary}, body
        });
      } catch (error) {
        if (error.status !== 409 || await find(query) !== driveId) throw error;
      }
      return driveId;
    }
    async function digest(blob) {
      const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    async function storeMaterial(asset, file) {
      if (!/^[a-f0-9-]{36}$/.test(asset.id) || !file?.original || file.original.size !== asset.size ||
          (asset.sha256 && await digest(file.original) !== asset.sha256)) {
        throw new Error('Исходный файл отсутствует или повреждён: ' + asset.name);
      }
      const originalId = await upload(asset,file.original,'original');
      const preview = file.preview && /^data:image\/jpeg;base64,/.test(file.preview) ?
        new Blob([Uint8Array.from(atob(file.preview.split(',')[1]), c => c.charCodeAt(0))], {type:'image/jpeg'}) : null;
      const previewId = preview ? await upload(asset,preview,'preview') : '';
      return { ...asset, driveOriginalId:originalId, drivePreviewId:previewId };
    }
    async function readMaterial(asset, previewOnly) {
      if (!asset || !hasDrive()) return null;
      const id = previewOnly ? asset.drivePreviewId : asset.driveOriginalId;
      if (!id) return null;
      if (previewOnly && cached.has(id)) return {preview:cached.get(id)};
      const blob = await request(drive + '/' + encodeURIComponent(id) + '?alt=media').then(response => response.blob());
      if (!previewOnly) {
        if (asset.sha256 && await digest(blob) !== asset.sha256) throw new Error('Содержимое файла на Диске изменилось.');
        return {original:blob};
      }
      const preview = await new Promise((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (cached.size >= 24) cached.delete(cached.keys().next().value);
      cached.set(id,preview);
      return {preview};
    }
    function assertFiles(files) {
      if (files.length > 10 || files.some(file => !file.size || file.size > 20 * 1024 * 1024)) {
        throw new Error('Можно приложить до 10 файлов размером до 20 МБ каждый.');
      }
    }
    const taskRef = id => fs.doc(tasks,id);
    async function getTask(id) {
      requireOwner();
      const row = (await fs.getDocFromServer(taskRef(id))).data()?.task;
      requireOwner();
      return row;
    }
    async function listTasks() {
      requireOwner();
      const rows = await fs.getDocsFromServer(tasks);
      requireOwner();
      return rows.docs.map(doc => doc.data().task);
    }
    async function putTask(id, change) {
      requireOwner();
      return fs.runTransaction(db, async transaction => {
        requireOwner();
        const ref = taskRef(id);
        const previous = (await transaction.get(ref)).data()?.task;
        const task = change(previous);
        if (task === previous) return previous;
        if (JSON.stringify(task).length > 160000) throw new Error('Задание превышает допустимый размер.');
        transaction.set(ref,{ task, updatedAt:fs.serverTimestamp() });
        return task;
      });
    }
    async function taskFiles(taskId, part, files) {
      assertFiles(files);
      const entries = [];
      for (const [index,file] of files.entries()) {
        // Publication source references already point to verified Drive files.
        if (file.driveId) { entries.push(file); continue; }
        const sha256 = await digest(file);
        const key = await digest(new Blob([JSON.stringify([taskId,part,index,file.name,sha256])]));
        const driveId = await upload({id:key,name:file.name},file,'original');
        entries.push({name:file.name,size:file.size,type:file.type,sha256,driveId});
      }
      return entries;
    }
    async function createTask(input, legacy) {
      const id = input.id || crypto.randomUUID();
      const previous = await getTask(id);
      if (previous) return previous;
      const title = input.title.trim(), summary = input.summary.trim(), prompt = input.prompt || '';
      if (!Object.hasOwn(KCAgentTasks.agents,input.agent) || !title || !summary || !(prompt.trim() || input.files.length)) {
        throw new Error('Заполните название, краткое описание и приложите задание или введите промт.');
      }
      const instruction = KCAgentTasks.instructionUrl(input.instruction);
      const files = await taskFiles(id,'input',input.files);
      const task = {
        id, agent:input.agent,title,summary,prompt,files,instruction,
        createdAt:legacy ? input.createdAt : new Date().toISOString(),
        status:'waiting',completedAt:'',response:'',responseFiles:[],resultState:'',
        target:legacy && !input.target?.cloud ? null : input.target || null,publisherInput:input.publisherInput || null
      };
      return putTask(id,existing => existing || task);
    }
    async function saveTaskResponse(id, response, uploads, complete) {
      const known = await getTask(id);
      if (!known || known.status !== 'waiting') throw new Error('Задание уже выполнено или недоступно.');
      if (complete && !response.trim() && !known.responseFiles.length && !uploads.length) throw new Error('Перед завершением добавьте текст или файл ответа.');
      assertFiles(known.responseFiles.concat(uploads));
      const added = await taskFiles(id,'response',uploads);
      return putTask(id,task => {
        if (!task || task.status !== 'waiting' || task.response !== known.response ||
            JSON.stringify(task.responseFiles) !== JSON.stringify(known.responseFiles)) {
          throw new Error('Ответ изменился в другой вкладке. Откройте карточку заново.');
        }
        return {...task,response,responseFiles:task.responseFiles.concat(added), ...(complete ? {
          status:'completed',completedAt:new Date().toISOString(),resultState:'pending'
        } : {})};
      });
    }
    async function downloadTaskFile(file) {
      const blob = await request(drive + '/' + encodeURIComponent(file.driveId) + '?alt=media').then(response => response.blob());
      if (blob.size !== file.size || file.sha256 && await digest(blob) !== file.sha256) throw new Error('Файл на Диске отсутствует или изменился.');
      return blob;
    }
    async function publisherId(projectId, revision) {
      const hash = await digest(new Blob([JSON.stringify([projectId,revision,'PUB-06'])]));
      return 'WP-' + [hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'8'+hash.slice(17,20),hash.slice(20,32)].join('-');
    }
    return {
      async list() {
        requireOwner();
        const result = await fs.getDocsFromServer(projects);
        requireOwner();
        return result.docs.map(doc => doc.data().project);
      },
      async write(projectId, change) {
        requireOwner();
        return fs.runTransaction(db, async transaction => {
          requireOwner();
          const ref = fs.doc(projects, projectId);
          const old = (await transaction.get(ref)).data()?.project;
          const project = change(old);
          if (project === old) return old;
          if (JSON.stringify(project).length > 160000) throw new Error('Карточка превышает допустимый размер.');
          transaction.set(ref,{project, updatedAt:fs.serverTimestamp()});
          return project;
        });
      },
      hasDrive, connectDrive, loadIdentity, storeMaterial, readMaterial,
      listTasks, getTask, createTask, saveTaskResponse, downloadTaskFile,
      publisherId,
      async findPublisherTask(projectId, revision) { return getTask(await publisherId(projectId,revision)); }
    };
  };
}());
