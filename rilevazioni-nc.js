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
  const remove = document.getElementById('nc-remove');
  const removed = document.getElementById('nc-removed');
  let actionId;
  let changingArchive = false;
  const isArchived = value => typeof value === 'string' && value.startsWith('archived_');

  function archived(record) {
    return remote.has(record.id) ? isArchived(remote.get(record.id).status) : record.archived === true;
  }

  async function setArchived(id, archive) {
    if (changingArchive || !validId.test(id)) return;
    const active = gateway;
    const cloud = remote.get(id);
    if (archive && !confirm(cloud
      ? 'Sei sicuro di voler rimuovere questa rilevazione, l’attività e il fascicolo collegato? Potrai ripristinarli da Rilevazioni rimosse.'
      : 'Sei sicuro di voler rimuovere la rilevazione da questo browser? Potrai ripristinarla da Rilevazioni rimosse.')) return;
    if (cloud && (!active || active.account() !== active.uid)) {
      status.textContent = 'Accedi a Firebase per aggiornare la rilevazione condivisa.';
      return;
    }
    changingArchive = true;
    try {
      if (cloud) {
        const ref = active.collection.doc(id);
        const next = await active.db.runTransaction(async run => {
          if (gateway !== active || active.account() !== active.uid) throw Error();
          const snap = await run.get(ref);
          if (!snap.exists) throw Error();
          const oldStatus = snap.data().status;
          if (oldStatus !== cloud.status) throw Error();
          const status = archive ? 'archived_' + oldStatus : oldStatus.slice('archived_'.length);
          run.update(ref,{status});
          return status;
        });
        if (gateway === active) remote.set(id,{...cloud,status:next});
      }
      const key = prefix + id;
      const raw = localStorage.getItem(key);
      if (raw) localStorage.setItem(key,JSON.stringify({...JSON.parse(raw),archived:archive}));
      if (actionId === id) reset();
      status.textContent = archive ? 'Rilevazione rimossa. Puoi ripristinarla dallo storico.' : 'Rilevazione ripristinata.';
    } catch {
      status.textContent = 'Operazione non completata. Verifica la connessione o ricarica prima di riprovare.';
    } finally {
      changingArchive = false;
      refreshHistory();
      window.renderBoard?.();
    }
  }

  remove.addEventListener('click', () => void setArchived(actionId,true));
  const dialog = document.getElementById('nc-share-dialog');
  const cloudStatus = document.getElementById('nc-cloud-status');
  const defect = document.getElementById('nc-share-defect');
  const quantities = document.getElementById('nc-share-quantities');
  const confirmShare = document.getElementById('nc-share-confirm');
  const summary = document.getElementById('nc-summary');
  const summaryFields = document.getElementById('nc-summary-fields');
  const labels = {
    observed:'Data e ora',origin:'Origine',company:'Nome azienda',article:'Codice articolo',lot:'Lotto',
    defect:'Tipologia di difetto',description:'Descrizione del difetto',started:'Inizio del problema',
    total:'Quantità del lotto',checked:'Quantità controllata',failed:'Quantità non conforme',
    containment:'Azione di contenimento',notes:'Note aggiuntive'
  };
  function percentage(fields) {
    if (fields.checked === '' || fields.failed === '' || fields.checked == null || fields.failed == null) return '';
    const checked = Number(fields.checked), failed = Number(fields.failed);
    if (!Number.isSafeInteger(checked) || !Number.isSafeInteger(failed) || checked <= 0 ||
        failed < 0 || failed > checked) return '';
    if (fields.total != null && fields.total !== '') {
      const total = Number(fields.total);
      if (!Number.isSafeInteger(total) || total < checked) return '';
    }
    return formatter.format(failed / checked * 100) + '%';
  }

  function showSummary(fields) {
    summary.hidden = !fields;
    if (!fields) return;
    const entries = Object.entries(labels).filter(([key]) => fields[key] != null && fields[key] !== '');
    const nodes = entries.map(([key,label]) => [label,key === 'observed' ? String(fields[key]).replace('T',' ') : String(fields[key])]);
    nodes.push(['Difettosità',percentage(fields) || 'Non calcolabile']);
    summaryFields.replaceChildren(...nodes.map(([label,value]) => {
      const group = document.createElement('div');
      const term = document.createElement('dt');
      const detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value;
      group.append(term,detail);
      return group;
    }));
  }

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
      ...(percentage(data) ? ['Difettosità: ' + percentage(data)] : []),
      'Firestore registra la data della prima condivisione.'
    ].join(' · ');
  }

  function updatePreview() {
    preview.disabled = !gateway || !savedVersion || isArchived(remote.get(actionId)?.status);
    remove.disabled = !actionId || isArchived(remote.get(actionId)?.status);
  }

  function disconnect() {
    subscription?.();
    subscription = undefined;
    gateway = undefined;
    remote = new Map();
    cloudStatus.textContent = 'Condivisione disponibile dopo l’accesso a Firebase.';
    updatePreview();
    refreshHistory();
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
      if (isArchived(remote.get(actionId)?.status)) reset();
      updatePreview();
      refreshHistory();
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
    quantities.checked = ['total','checked','failed'].some(key => review.fields[key] !== '' && review.fields[key] != null);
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
        if (prior.exists && isArchived(prior.data().status)) throw Error('Rilevazione rimossa');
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
    actionId = undefined;
    number.value = 'Assegnato al salvataggio';
    form.elements.namedItem('observed').value = localDateTime();
    status.textContent = '';
    showSummary(null);
    calculate();
    updatePreview();
  }

  function open(id) {
    if (!validId.test(id)) return;
    try {
      const raw = localStorage.getItem(prefix + id);
      const record = JSON.parse(raw);
      if (!record && remote.has(id)) {
        const data = remote.get(id);
        const {origin,defect} = data;
        reset();
        actionId = id;
        updatePreview();
        showSummary({origin,defect,total:data.total,checked:data.checked,failed:data.failed});
        status.textContent = 'NC-' + id.toUpperCase() + ' · ' + origin + ' · ' + defect +
          ' · La scheda privata è disponibile sul dispositivo di origine.';
        return;
      }
      if (!record || record.id !== id || !record.fields) throw new Error();
      for (const name of new FormData(form).keys()) {
        form.elements.namedItem(name).value = record.fields[name] ?? '';
      }
      if (archived(record)) return;
      editing = id;
      actionId = id;
      savedVersion = raw;
      updatePreview();
      number.value = 'NC-' + id.toUpperCase();
      status.textContent = 'Rilevazione aperta.';
      showSummary(record.fields);
      calculate();
      form.scrollIntoView({block: 'start'});
      form.elements.namedItem('observed').focus({preventScroll: true});
    } catch {
      status.textContent = 'Rilevazione locale non leggibile.';
    }
  }

  function refreshHistory() {
    try {
      const local = records();
      const indexed = new Map(local.map(record => [record.id,record]));
      for (const id of remote.keys()) if (!indexed.has(id)) indexed.set(id,{id,fields:{}});
      const items = [...indexed.values()].filter(record => !archived(record)).map(record => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline';
        button.textContent = [
          'NC-' + record.id.toUpperCase(),
          record.fields.observed?.replace('T', ' '),
          record.fields.origin,
          record.fields.defect,
          percentage(record.fields) || percentage(remote.get(record.id) || {})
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
      removed.replaceChildren(...[...indexed.values()].filter(archived).map(record => {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline';
        button.textContent = 'Ripristina NC-' + record.id.toUpperCase();
        button.addEventListener('click', () => void setArchived(record.id,false));
        li.append(button);
        return li;
      }));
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
      actionId = editing;
      updatePreview();
      number.value = 'NC-' + editing.toUpperCase();
      status.textContent = 'Rilevazione salvata in questo browser.';
      showSummary(fields);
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
        const ids = new Set([...records().filter(record => !archived(record)).map(record => record.id),
          ...[...remote].filter(([,data]) => !isArchived(data.status)).map(([id]) => id)]);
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
