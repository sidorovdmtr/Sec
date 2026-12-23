(function () {
  'use strict';
  const agents = Object.freeze({ publication: 'Публикация', estimate: 'Расчёт', documents: 'Документы' });
  const maxFile = 20 * 1024 * 1024;
  let database;

  function open() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open('kc-agent-tasks', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('tasks', { keyPath: ['scope', 'id'] });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }).catch(error => { database = null; throw error; });
    }
    return database;
  }

  async function access(mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('tasks', mode);
      const result = operation(transaction.objectStore('tasks'));
      transaction.oncomplete = () => resolve(result.value);
      transaction.onabort = () => reject(result.error || transaction.error || new Error('Не удалось сохранить задачу.'));
    });
  }

  function query(scope, id) {
    return access('readonly', store => {
      const result = {};
      const request = id ? store.get([scope, id]) : store.getAll(IDBKeyRange.bound([scope, ''], [scope, '\uffff']));
      request.onsuccess = () => { result.value = request.result; };
      return result;
    });
  }

  function change(scope, id, update) {
    return access('readwrite', store => {
      const result = {};
      const request = store.get([scope, id]);
      request.onsuccess = () => {
        try {
          result.value = update(request.result);
          store.put(result.value);
        } catch (error) {
          result.error = error;
          store.transaction.abort();
        }
      };
      return result;
    });
  }

  function instructionUrl(value) {
    if (!value) return '';
    let url;
    try { url = new URL(value); } catch (_) { throw new Error('Укажите HTTPS-ссылку на инструкцию.'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Укажите HTTPS-ссылку на инструкцию.');
    return url.href;
  }

  function files(value) {
    if (value.length > 10 || value.some(file => !file.size || file.size > maxFile)) {
      throw new Error('Можно приложить до 10 файлов размером до 20 МБ каждый.');
    }
    return value;
  }

  function create(scope, input) {
    const id = input.id || crypto.randomUUID();
    if (!Object.hasOwn(agents, input.agent) || !input.title.trim() || !input.summary.trim() ||
        !(input.prompt.trim() || input.files.length)) throw new Error('Заполните название, краткое описание и приложите задание или введите промт.');
    const task = {
      scope, id, agent: input.agent, title: input.title.trim(), summary: input.summary.trim(),
      prompt: input.prompt, files: files(input.files), instruction: instructionUrl(input.instruction),
      createdAt: new Date().toISOString(), completedAt: '', status: 'waiting',
      response: '', responseFiles: [], target: input.target || null, resultState: ''
    };
    return change(scope, id, existing => existing || task);
  }

  function saveResponse(scope, id, response, uploads, complete) {
    return change(scope, id, task => {
      if (!task || task.status === 'completed') throw new Error('Ответ по этой задаче уже зафиксирован или задача недоступна.');
      const responseFiles = files(task.responseFiles.concat(uploads));
      if (complete && !response.trim() && !responseFiles.length) throw new Error('Перед завершением добавьте текст или файл ответа.');
      return Object.assign(task, { response, responseFiles }, complete ? {
        status: 'completed', completedAt: new Date().toISOString(), resultState: 'pending'
      } : {});
    });
  }

  window.KCAgentTasks = { agents, create, get: query, saveResponse, instructionUrl };
}());
