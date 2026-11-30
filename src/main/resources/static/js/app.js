/* Task Manager – frontend (JavaScript natif, aucune dépendance externe).
 *
 * Sécurité :
 *  - aucun innerHTML : tout le contenu dynamique passe par textContent / createTextNode (anti-XSS) ;
 *  - appels API same-origin uniquement, pas de script ni de style inline (compatible CSP stricte) ;
 *  - export CSV protégé contre l'injection de formules (=, +, -, @) ;
 *  - localStorage utilisé uniquement pour des préférences d'affichage (thème, filtre, tri).
 */
(() => {
  'use strict';

  const API = '/api/tasks';
  const SVGNS = 'http://www.w3.org/2000/svg';
  const RING_C = 163.363; // circonférence du cercle de progression (r = 26)
  const FILTERS = ['all', 'todo', 'done'];
  const SORTS = ['recent', 'old', 'todo', 'az'];
  const UNDO_DELAY = 5000;

  const $ = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } },
  };

  const state = {
    tasks: [],
    filter: FILTERS.includes(store.get('tm.filter')) ? store.get('tm.filter') : 'all',
    sort: SORTS.includes(store.get('tm.sort')) ? store.get('tm.sort') : 'recent',
    query: '',
    loading: true,
    error: null,
    editingId: null,
  };
  const pendingDelete = new Map(); // id -> timer (suppression annulable)
  const seen = new Set();          // ids déjà affichés (animation d'entrée des nouveautés)

  /* ---------- Utilitaires DOM ---------- */
  function h(tag, props, children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach((c) => c && node.appendChild(c));
    return node;
  }
  function icon(name) {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVGNS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }
  function highlight(text, query) {
    const frag = document.createDocumentFragment();
    const q = query.trim().toLowerCase();
    if (!q) { frag.appendChild(document.createTextNode(text)); return frag; }
    const lower = text.toLowerCase();
    let i = 0;
    for (;;) {
      const j = lower.indexOf(q, i);
      if (j === -1) { frag.appendChild(document.createTextNode(text.slice(i))); break; }
      frag.appendChild(document.createTextNode(text.slice(i, j)));
      frag.appendChild(h('mark', { text: text.slice(j, j + q.length) }));
      i = j + q.length;
    }
    return frag;
  }
  function plural(n, one, many) { return n + ' ' + (n > 1 ? many : one); }

  /* ---------- API ---------- */
  async function api(method, url, body, extra) {
    const init = Object.assign({ method, headers: { Accept: 'application/json' } }, extra);
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try { res = await fetch(url, init); } catch (e) { throw new Error('Serveur injoignable'); }
    if (res.status === 204) return null;
    const txt = await res.text();
    let data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (e) { /* réponse non JSON */ }
    if (!res.ok) throw new Error((data && data.error) || 'Erreur ' + res.status);
    return data;
  }

  async function loadTasks() {
    state.loading = state.tasks.length === 0;
    state.error = null;
    render();
    try {
      state.tasks = (await api('GET', API)) || [];
    } catch (e) {
      state.error = e.message;
    }
    state.loading = false;
    render();
  }

  /* ---------- Thème ---------- */
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme(t) { document.documentElement.setAttribute('data-theme', t); }
  applyTheme(store.get('tm.theme') || (mq.matches ? 'dark' : 'light'));
  mq.addEventListener('change', (e) => { if (!store.get('tm.theme')) applyTheme(e.matches ? 'dark' : 'light'); });
  $('theme-btn').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next); store.set('tm.theme', next);
  });

  /* ---------- Rendu ---------- */
  function visibleTasks() { return state.tasks.filter((t) => !pendingDelete.has(t.id)); }

  function applyView(list) {
    let r = list;
    if (state.filter === 'todo') r = r.filter((t) => !t.done);
    else if (state.filter === 'done') r = r.filter((t) => t.done);
    const q = state.query.trim().toLowerCase();
    if (q) r = r.filter((t) => t.title.toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q));
    const s = r.slice();
    switch (state.sort) {
      case 'old': s.sort((a, b) => a.id - b.id); break;
      case 'az': s.sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' })); break;
      case 'todo': s.sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id); break;
      default: s.sort((a, b) => b.id - a.id);
    }
    return s;
  }

  function setNum(el, to) {
    const from = Number(el.dataset.v || 0);
    el.dataset.v = String(to);
    if (reduceMotion || from === to) { el.textContent = String(to); return; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 450);
      el.textContent = String(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderStats(all) {
    const total = all.length;
    const done = all.filter((t) => t.done).length;
    const todo = total - done;
    const pct = total ? Math.round((done / total) * 100) : 0;

    setNum($('stat-total'), total); setNum($('stat-todo'), todo); setNum($('stat-done'), done);
    $('cnt-all').textContent = String(total); $('cnt-todo').textContent = String(todo); $('cnt-done').textContent = String(done);
    $('ring-pct').textContent = pct + '%';
    $('ring-bar').style.strokeDashoffset = String(RING_C * (1 - pct / 100));
    $('progress-sub').textContent = total ? plural(done, 'tâche terminée', 'tâches terminées') + ' sur ' + total : 'Aucune tâche';

    $('summary').textContent = state.error ? 'Impossible de joindre le serveur.'
      : !total ? 'Aucune tâche pour le moment. Créez la première !'
      : todo === 0 ? 'Bravo, tout est terminé 🎉'
      : 'Vous avez ' + plural(todo, 'tâche à faire', 'tâches à faire') + '.';
    $('clear-done').hidden = done === 0;
    $('clear-done').lastChild.textContent = 'Supprimer les terminées (' + done + ')';
    return { total, done };
  }

  function stateBlock(kind, iconName, title, text, action) {
    const box = $('list-state');
    box.textContent = '';
    box.className = 'state' + (kind === 'error' ? ' error' : '');
    box.appendChild(h('span', { class: 'state-ico' }, [icon(iconName)]));
    box.appendChild(h('h2', { text: title }));
    box.appendChild(h('p', { text: text }));
    if (action) {
      const btn = h('button', { type: 'button', class: 'btn btn-primary' }, [icon(action.icon), h('span', { text: action.label })]);
      btn.addEventListener('click', action.run);
      box.appendChild(btn);
    }
    box.hidden = false;
  }

  function skeleton() {
    const box = $('list-state');
    box.textContent = '';
    box.className = 'skeleton';
    for (let i = 0; i < 4; i++) {
      box.appendChild(h('div', { class: 'sk-row' }, [h('div', { class: 'sk sk-box' }), h('div', { class: 'sk sk-line' + (i % 2 ? ' short' : '') })]));
    }
    box.setAttribute('aria-busy', 'true');
    box.hidden = false;
  }

  function taskNode(t) {
    const cb = h('input', { type: 'checkbox', 'aria-label': 'Terminée : ' + t.title });
    cb.checked = t.done;
    cb.addEventListener('change', () => toggle(t, cb.checked));

    const edit = h('button', { type: 'button', class: 'icon-btn', title: 'Modifier', 'aria-label': 'Modifier ' + t.title }, [icon('edit')]);
    edit.addEventListener('click', () => openTaskDialog(t));
    const del = h('button', { type: 'button', class: 'icon-btn danger', title: 'Supprimer', 'aria-label': 'Supprimer ' + t.title }, [icon('trash')]);
    del.addEventListener('click', () => softDelete(t));

    const title = h('div', { class: 'task-title' });
    title.appendChild(highlight(t.title, state.query));
    const main = h('div', { class: 'task-main' }, [title]);
    if (t.description) {
      const d = h('div', { class: 'task-desc' });
      d.appendChild(highlight(t.description, state.query));
      main.appendChild(d);
    }
    main.appendChild(h('div', { class: 'task-meta' }, [
      h('span', { class: 'tag ' + (t.done ? 'tag-done' : 'tag-todo'), text: t.done ? 'Terminée' : 'À faire' }),
      h('span', { class: 'tag tag-id', text: '#' + t.id }),
    ]));

    const li = h('li', { class: 'task' + (t.done ? ' done' : '') + (seen.has(t.id) ? '' : ' enter'), 'data-id': String(t.id) }, [
      h('label', { class: 'check' }, [cb, h('span', { class: 'box' }, [icon('check')])]),
      main,
      h('div', { class: 'task-actions' }, [edit, del]),
    ]);
    seen.add(t.id);
    return li;
  }

  function render() {
    const all = visibleTasks();
    const { total, done } = renderStats(all);

    document.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter)));
    $('sort').value = state.sort;

    const list = $('task-list');
    list.textContent = '';
    $('list-state').removeAttribute('aria-busy');
    $('panel-foot').hidden = state.loading || !!state.error || total === 0;

    if (state.loading) { skeleton(); return; }
    if (state.error) {
      stateBlock('error', 'alert', 'Connexion impossible', state.error + '. Vérifiez que l\'application est démarrée.',
        { icon: 'refresh', label: 'Réessayer', run: loadTasks });
      return;
    }
    if (total === 0) {
      stateBlock('empty', 'inbox', 'Aucune tâche', 'Ajoutez votre première tâche pour commencer.',
        { icon: 'plus', label: 'Nouvelle tâche', run: () => openTaskDialog() });
      return;
    }
    const shown = applyView(all);
    if (shown.length === 0) {
      stateBlock('empty', 'search', 'Aucun résultat', 'Aucune tâche ne correspond à votre recherche ou au filtre actif.',
        { icon: 'x', label: 'Réinitialiser', run: resetFilters });
    } else {
      $('list-state').hidden = true;
      shown.forEach((t) => list.appendChild(taskNode(t)));
    }
    $('result-count').textContent = plural(shown.length, 'tâche affichée', 'tâches affichées') + ' sur ' + total + (done ? ' · ' + done + ' terminée(s)' : '');
  }

  function resetFilters() {
    state.query = ''; state.filter = 'all'; $('search').value = '';
    store.set('tm.filter', 'all'); render();
  }

  /* ---------- Actions ---------- */
  async function toggle(t, checked) {
    const prev = t.done;
    t.done = checked; render();
    try {
      Object.assign(t, await api('PUT', API + '/' + encodeURIComponent(t.id), { title: t.title, description: t.description || '', done: checked }));
    } catch (e) {
      t.done = prev; toast(e.message, { type: 'error' });
    }
    render();
  }

  function softDelete(t) {
    const timer = setTimeout(() => commitDelete(t), UNDO_DELAY);
    pendingDelete.set(t.id, timer);
    render();
    toast('Tâche supprimée', {
      action: 'Annuler', duration: UNDO_DELAY,
      onAction: () => { clearTimeout(timer); pendingDelete.delete(t.id); render(); },
    });
  }
  async function commitDelete(t) {
    try {
      await api('DELETE', API + '/' + encodeURIComponent(t.id));
      state.tasks = state.tasks.filter((x) => x.id !== t.id);
    } catch (e) {
      toast('Suppression impossible : ' + e.message, { type: 'error' });
    }
    pendingDelete.delete(t.id);
    render();
  }
  // Si la page se ferme pendant le délai d'annulation, la suppression est quand même envoyée.
  window.addEventListener('pagehide', () => {
    pendingDelete.forEach((timer, id) => {
      clearTimeout(timer);
      fetch(API + '/' + encodeURIComponent(id), { method: 'DELETE', keepalive: true }).catch(() => {});
    });
  });

  async function clearDone() {
    const doneTasks = visibleTasks().filter((t) => t.done);
    if (!doneTasks.length) return;
    const ok = await confirmBox('Supprimer les tâches terminées ?', plural(doneTasks.length, 'tâche sera supprimée', 'tâches seront supprimées') + ' définitivement.', 'Supprimer');
    if (!ok) return;
    const results = await Promise.allSettled(doneTasks.map((t) => api('DELETE', API + '/' + encodeURIComponent(t.id))));
    const failed = results.filter((r) => r.status === 'rejected').length;
    await loadTasks();
    toast(failed ? failed + ' suppression(s) en échec' : plural(doneTasks.length, 'tâche supprimée', 'tâches supprimées'), { type: failed ? 'error' : 'ok' });
  }

  /* ---------- Dialogue création / édition ---------- */
  const dlg = $('task-dialog');
  const titleEl = $('title'); const descEl = $('description'); const doneEl = $('done');
  const errEl = $('form-error'); const submitBtn = $('submit-btn');

  function updateCounts() {
    $('title-count').textContent = titleEl.value.length + '/100';
    $('desc-count').textContent = descEl.value.length + '/500';
  }
  function showFormError(msg) { errEl.textContent = msg || ''; errEl.hidden = !msg; }

  function openTaskDialog(t) {
    state.editingId = t ? t.id : null;
    $('dlg-title').textContent = t ? 'Modifier la tâche' : 'Nouvelle tâche';
    submitBtn.textContent = t ? 'Enregistrer' : 'Ajouter';
    titleEl.value = t ? t.title : ''; descEl.value = t ? (t.description || '') : ''; doneEl.checked = t ? t.done : false;
    updateCounts(); showFormError('');
    if (!dlg.open) dlg.showModal();
    titleEl.focus();
  }

  $('task-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = titleEl.value.trim();
    if (!title) { showFormError('Le titre est obligatoire'); titleEl.focus(); return; }
    showFormError('');
    const payload = { title, description: descEl.value.trim(), done: doneEl.checked };
    const editing = state.editingId;
    submitBtn.disabled = true;
    const label = submitBtn.textContent; submitBtn.textContent = 'Enregistrement…';
    try {
      if (editing) {
        const upd = await api('PUT', API + '/' + encodeURIComponent(editing), payload);
        state.tasks = state.tasks.map((t) => (t.id === editing ? upd : t));
      } else {
        state.tasks.push(await api('POST', API, payload));
      }
      dlg.close(); render();
      toast(editing ? 'Tâche mise à jour' : 'Tâche ajoutée', { type: 'ok' });
    } catch (e) {
      showFormError(e.message);
    }
    submitBtn.disabled = false; submitBtn.textContent = label;
  });
  titleEl.addEventListener('input', updateCounts);
  descEl.addEventListener('input', updateCounts);
  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('new-btn').addEventListener('click', () => openTaskDialog());

  /* ---------- Confirmation ---------- */
  const cf = $('confirm-dialog');
  function confirmBox(title, text, okLabel) {
    return new Promise((resolve) => {
      let answer = false;
      $('cf-title').textContent = title; $('cf-text').textContent = text; $('cf-ok').textContent = okLabel;
      const ok = () => { answer = true; cf.close(); };
      const cancel = () => cf.close();
      const done = () => {
        $('cf-ok').removeEventListener('click', ok); $('cf-cancel').removeEventListener('click', cancel);
        cf.removeEventListener('close', done); resolve(answer);
      };
      $('cf-ok').addEventListener('click', ok); $('cf-cancel').addEventListener('click', cancel); cf.addEventListener('close', done);
      cf.showModal(); $('cf-cancel').focus();
    });
  }
  cf.addEventListener('click', (e) => { if (e.target === cf) cf.close(); });

  /* ---------- Toasts ---------- */
  function toast(message, opts) {
    const o = Object.assign({ type: 'info', duration: 4000 }, opts);
    const node = h('div', { class: 'toast toast-' + o.type, role: o.type === 'error' ? 'alert' : 'status' }, [
      h('span', { class: 'toast-dot' }), h('span', { text: message }),
    ]);
    const close = () => {
      if (!node.parentNode) return;
      node.classList.add('out'); setTimeout(() => node.remove(), 250);
    };
    if (o.action) {
      const b = h('button', { type: 'button', text: o.action });
      b.addEventListener('click', () => { o.onAction(); close(); });
      node.appendChild(b);
    }
    const x = h('button', { type: 'button', class: 'toast-x', 'aria-label': 'Fermer' }, [icon('x')]);
    x.addEventListener('click', close);
    node.appendChild(x);
    const host = $('toasts');
    while (host.children.length >= 3) host.firstChild.remove();
    host.appendChild(node);
    setTimeout(close, o.duration);
  }

  /* ---------- Export ---------- */
  function download(name, mime, content) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const stamp = () => new Date().toISOString().slice(0, 10);
  $('export-json').addEventListener('click', () => {
    download('taches-' + stamp() + '.json', 'application/json', JSON.stringify(visibleTasks(), null, 2));
    toast('Export JSON téléchargé', { type: 'ok' });
  });
  $('export-csv').addEventListener('click', () => {
    const cell = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise l'injection de formules (Excel/LibreOffice)
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const rows = [['id', 'titre', 'description', 'terminee']].concat(visibleTasks().map((t) => [t.id, t.title, t.description, t.done ? 'oui' : 'non']));
    download('taches-' + stamp() + '.csv', 'text/csv;charset=utf-8', '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n'));
    toast('Export CSV téléchargé', { type: 'ok' });
  });
  $('clear-done').addEventListener('click', clearDone);

  /* ---------- Recherche, filtres, tri ---------- */
  let searchTimer;
  $('search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = e.target.value; render(); }, 120);
  });
  document.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    state.filter = b.dataset.filter; store.set('tm.filter', state.filter); render();
  }));
  $('sort').addEventListener('change', (e) => { state.sort = e.target.value; store.set('tm.sort', state.sort); render(); });

  /* ---------- Raccourcis clavier ---------- */
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openTaskDialog(); }
    else if (e.key === '/') { e.preventDefault(); $('search').focus(); }
  });

  /* ---------- État de l'API ---------- */
  let lastUp = null;
  async function checkHealth() {
    const box = $('health');
    let up = false;
    try {
      const r = await fetch('/actuator/health', { headers: { Accept: 'application/json' } });
      up = (await r.json()).status === 'UP';
    } catch (e) { up = false; }
    box.className = 'status ' + (up ? 'status-up' : 'status-down');
    $('health-text').textContent = up ? 'API en ligne' : 'API indisponible';
    if (up && lastUp === false) loadTasks();
    lastUp = up;
  }

  /* ---------- Démarrage ---------- */
  const hour = new Date().getHours();
  $('greet').textContent = hour < 5 ? 'Bonne nuit' : hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';
  $('today').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  loadTasks();
  checkHealth();
  setInterval(checkHealth, 15000);
})();
