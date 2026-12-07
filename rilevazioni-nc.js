(() => {
  const prefix = 'todoapp-nc-local-v1:';
  const form = document.getElementById('nc-form');
  const status = document.getElementById('nc-status');
  const rate = document.getElementById('nc-rate');
  const number = document.getElementById('nc-number');
  const history = document.getElementById('nc-history');
  const formatter = new Intl.NumberFormat('it-IT', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const preview = document.getElementById('nc-preview');
  const dialog = document.getElementById('nc-share-dialog');
  const cloudStatus = document.getElementById('nc-cloud-status');
  const defect = document.getElementById('nc-share-defect');
  const quantities = document.getElementById('nc-share-quantities');
  const confirmShare = document.getElementById('nc-share-confirm');
  const origins = new Map([['Interna','interna'],['Cliente','cliente'],['Fornitore','fornitore']]);
  let remote = new Map();
  let subscription;
  let gateway;
  let review;

  function projection() {
    const data = {origin: origins.get(review.fields.origin) || 'non-specificata', defect: defect.value};
    if (quantities.checked) {
      for (const key of ['total','checked','failed']) {
        const value = Number(review.fields[key]);
        if (review.fields[key] !== '' && Number.isSafeInteger(value) && value >= 0) data[key] = value;
      }
    }
    return data;
  }

  function showProjection() {
    const data = projection();
    const optional = [['total','Lotto (quantità)'],['checked','Controllati'],['failed','Non conformi']]
      .filter(([key]) => Object.hasOwn(data,key)).map(([key,label]) => label + ': ' + data[key]);
    document.getElementById('nc-share-summary').textContent = [
      'NC-' + review.id.toUpperCase(), 'Origine: ' + data.origin,
      'Categoria: ' + defect.selectedOptions[0].textContent, ...optional,
      'Firestore registra la data della prima condivisione.'
    ].join(' · ');
  }

  function updatePreview() {
    preview.disabled = !gateway || !savedVersion;
  }

  function disconnect() {
    subscription?.();
    subscription = undefined;
    gateway = undefined;
    remote = new Map();
    cloudStatus.textContent = 'Condivisione disponibile dopo l’accesso a Firebase.';
    updatePreview();
    window.renderBoard?.();
  }

  function connect(db, account, fieldValue) {
    disconnect();
    const uid = account();
    if (!uid) return;
    const collection = db.collection('rilevazioni_nc');
    const active = {db, collection, account, uid, fieldValue};
    subscription = collection.onSnapshot({includeMetadataChanges:true}, snapshot => {
      if (account() !== uid || snapshot.metadata.fromCache) return;
      if (gateway !== active) cloudStatus.textContent = '';
      gateway = active;
      remote = new Map(snapshot.docs.filter(doc => validId.test(doc.id)).map(doc => [doc.id,doc.data()]));
      updatePreview();
      window.renderBoard?.();
    }, () => {
      if (account() !== uid) return;
      gateway = undefined;
      cloudStatus.textContent = 'Condivisione NC non disponibile. Le schede restano nel browser.';
      updatePreview();
    });
  }

  preview.addEventListener('click', () => {
    if (!gateway || !savedVersion) return;
    review = JSON.parse(savedVersion);
    defect.value = remote.get(review.id)?.defect || 'non-specificato';
    quantities.checked = false;
    showProjection();
    dialog.showModal();
  });
  defect.addEventListener('change', showProjection);
  quantities.addEventListener('change', showProjection);
  document.getElementById('nc-share-cancel').addEventListener('click', () => dialog.close());
  confirmShare.addEventListener('click', async () => {
    const active = gateway;
    if (!active || active.account() !== active.uid || !review) return;
    const {id} = review;
    const data = projection();
    const ref = active.collection.doc(id);
    confirmShare.disabled = true;
    try {
      await active.db.runTransaction(async transaction => {
        if (active.account() !== active.uid) throw new Error('Sessione cambiata');
        const prior = await transaction.get(ref);
        transaction.set(ref, {...data,
          createdAt: prior.exists ? prior.data().createdAt : active.fieldValue.serverTimestamp(),
          status: prior.exists ? prior.data().status : 'todo'
        });
      });
      if (gateway !== active) return;
      dialog.close();
      cloudStatus.textContent = 'Versione anonimizzata condivisa.';
    } catch {
      cloudStatus.textContent = 'Condivisione non riuscita. La scheda locale è conservata. Riprova.';
      dialog.close();
    } finally {
      confirmShare.disabled = false;
    }
  });
  let editing;
  let savedVersion;

  function localDateTime() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  function records() {
    const result = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (!validId.test(id)) continue;
      try {
        const record = JSON.parse(localStorage.getItem(key));
        if (record?.id === id && record.fields) result.push(record);
      } catch {
        // Preserve unreadable entries so they can be recovered independently.
      }
    }
    return result.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  function calculate() {
    const fields = ['total', 'checked', 'failed'].map(name => form.elements.namedItem(name));
    const [total, checked, failed] = fields.map(field => field.valueAsNumber);
    fields[1].setCustomValidity(Number.isFinite(total) && checked > total
      ? 'La quantità controllata supera il totale del lotto.' : '');
    fields[2].setCustomValidity(Number.isFinite(checked) && failed > checked
      ? 'La quantità non conforme supera quella controllata.' : '');
    rate.value = fields.some(field => !field.validity.valid) || !(checked > 0) || !Number.isFinite(failed)
      ? '—' : formatter.format((failed / checked) * 100) + '%';
  }

  function reset() {
    form.reset();
    editing = crypto.randomUUID();
    savedVersion = null;
    number.value = 'Assegnato al salvataggio';
    form.elements.namedItem('observed').value = localDateTime();
    status.textContent = '';
    calculate();
    updatePreview();
  }

  function open(id) {
    if (!validId.test(id)) return;
    try {
      const raw = localStorage.getItem(prefix + id);
      const record = JSON.parse(raw);
      if (!record && remote.has(id)) {
        const {origin,defect} = remote.get(id);
        reset();
        status.textContent = 'NC-' + id.toUpperCase() + ' · ' + origin + ' · ' + defect +
          ' · La scheda privata è disponibile sul dispositivo di origine.';
        return;
      }
      if (!record || record.id !== id || !record.fields) throw new Error();
      for (const name of new FormData(form).keys()) {
        form.elements.namedItem(name).value = record.fields[name] ?? '';
      }
      editing = id;
      savedVersion = raw;
      updatePreview();
      number.value = 'NC-' + id.toUpperCase();
      status.textContent = 'Rilevazione aperta.';
      calculate();
      form.scrollIntoView({block: 'start'});
      form.elements.namedItem('observed').focus({preventScroll: true});
    } catch {
      status.textContent = 'Rilevazione locale non leggibile.';
    }
  }

  function refreshHistory() {
    try {
      const items = records().map(record => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline';
        button.textContent = [
          'NC-' + record.id.toUpperCase(),
          record.fields.observed?.replace('T', ' '),
          record.fields.origin,
          record.fields.defect
        ].filter(Boolean).join(' · ');
        button.addEventListener('click', () => open(record.id));
        li.append(button);
        return li;
      });
      if (!items.length) {
        const empty = document.createElement('li');
        empty.textContent = 'Nessuna rilevazione locale.';
        items.push(empty);
      }
      history.replaceChildren(...items);
    } catch {
      status.textContent = 'Archivio locale non disponibile.';
    }
  }

  form.addEventListener('input', calculate);
  form.addEventListener('submit', event => {
    event.preventDefault();
    calculate();
    if (!form.reportValidity()) return;
    try {
      const key = prefix + editing;
      if (localStorage.getItem(key) !== savedVersion) {
        status.textContent = 'La rilevazione è cambiata in un’altra scheda. Copia le modifiche e riaprila dallo storico.';
        return;
      }
      const fields = Object.fromEntries(new FormData(form));
      const created = savedVersion ? JSON.parse(savedVersion).created : new Date().toISOString();
      const raw = JSON.stringify({id: editing, created, fields});
      localStorage.setItem(key, raw);
      savedVersion = raw;
      updatePreview();
      number.value = 'NC-' + editing.toUpperCase();
      status.textContent = 'Rilevazione salvata in questo browser.';
      refreshHistory();
      window.renderBoard?.();
    } catch {
      status.textContent = 'Salvataggio locale non riuscito. I campi compilati sono ancora nel modulo.';
    }
  });
  document.getElementById('nc-new').addEventListener('click', reset);
  window.addEventListener('storage', event => {
    if (event.key !== null && !event.key.startsWith(prefix)) return;
    refreshHistory();
    window.renderBoard?.();
  });
  window.ncRilevazioni = {
    open, connect, disconnect,
    tasks() {
      try {
        const ids = new Set([...records().map(record => record.id), ...remote.keys()]);
        return [...ids].map(id => ({
          id, nc: true, projectId: 'p_nc', status: remote.get(id)?.status || 'todo',
          title: 'Rilevazione NC-' + id.toUpperCase()
        }));
      } catch {
        return [];
      }
    }
  };
  reset();
  refreshHistory();
})();
