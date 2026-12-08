'use strict';

const socket = io();
const TOKEN_KEY = 'dofus-guessr-admin-token';

const el = (id) => document.getElementById(id);
let state = null;
let markingId = null;

const GUESS_COLORS = ['#4da3ff', '#7dc95e', '#d96459', '#b07de8', '#4dd0c4', '#e873b8', '#c9b45e', '#8fa4d9'];

function show(view) {
  el('view-login').hidden = view !== 'login';
  el('view-admin').hidden = view !== 'admin';
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'x-admin-token': localStorage.getItem(TOKEN_KEY) || '', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}

function setAdminError(message) {
  el('admin-error').textContent = message || '';
}

el('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: el('admin-password').value }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur');
    localStorage.setItem(TOKEN_KEY, data.token);
    socket.emit('admin:login', { token: data.token });
    state = data.state || state;
    show('admin');
  } catch (err) {
    el('login-error').textContent = err.message;
  }
});

socket.on('connect', () => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) socket.emit('admin:login', { token });
});

socket.on('admin:state', (s) => {
  state = s;
  if (el('view-admin').hidden) show('admin');
  renderAdmin();
});

function adminAction(event, payload = {}) {
  return (ack) => {
    if (!ack.ok) setAdminError(ack.error);
  };
}

el('start-round').addEventListener('click', () =>
  socket.emit('admin:startRound', { imageId: el('round-image-select').value || null }, (res) => {
    setAdminError(res.ok ? '' : res.error);
  })
);
el('end-round').addEventListener('click', () => socket.emit('admin:endRound', {}, adminAction()));
el('next-round').addEventListener('click', () => socket.emit('admin:nextRound', {}, adminAction()));
el('end-game').addEventListener('click', () => socket.emit('admin:endGame', {}, adminAction()));
el('reset-scores').addEventListener('click', () => socket.emit('admin:resetScores', {}, adminAction()));

el('map-upload').addEventListener('click', async () => {
  const file = el('map-file').files[0];
  if (!file) return;
  const form = new FormData();
  form.append('map', file);
  form.append('cols', el('map-cols').value);
  form.append('rows', el('map-rows').value);
  try {
    await api('/api/admin/map', { method: 'POST', body: form });
    el('map-file').value = '';
  } catch (err) {
    setAdminError(err.message);
  }
});

el('images-upload').addEventListener('click', async () => {
  const files = el('image-files').files;
  if (!files.length) return;
  const form = new FormData();
  for (const file of files) form.append('images', file);
  try {
    const res = await api('/api/admin/images', { method: 'POST', body: form });
    el('image-files').value = '';
    el('images-info').textContent = `${res.added} image(s) ajoutée(s)`;
  } catch (err) {
    setAdminError(err.message);
  }
});

el('map-preview').addEventListener('click', async (event) => {
  if (!markingId || !state || !state.map) return;
  const cell = cellFromEvent(event, el('map-preview'), state.map);
  try {
    await api(`/api/admin/images/${markingId}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cell),
    });
    markingId = null;
  } catch (err) {
    setAdminError(err.message);
  }
});

function renderImageList() {
  const list = el('image-list');
  list.innerHTML = '';
  for (const img of state.images) {
    const card = document.createElement('div');
    card.className = 'image-card' + (img.id === markingId ? ' marking' : '');
    const cellText = img.cell ? `Réponse : ${img.cell.x + 1} × ${img.cell.y + 1}` : 'Réponse à définir';
    card.innerHTML = `
      <img src="${img.url}" alt="">
      <div class="meta">${escapeHtml(img.name)}<br>
        <span class="badge ${img.cell ? 'ok' : 'todo'}">${cellText}</span>
      </div>
      <div class="actions">
        <button class="secondary" data-action="mark">${img.id === markingId ? 'Annuler' : 'Définir'}</button>
        <button class="danger" data-action="delete">Suppr.</button>
      </div>`;
    card.querySelector('[data-action="mark"]').addEventListener('click', () => {
      markingId = img.id === markingId ? null : img.id;
      renderAdmin();
    });
    card.querySelector('[data-action="delete"]').addEventListener('click', async () => {
      try {
        await api(`/api/admin/images/${img.id}`, { method: 'DELETE' });
        if (markingId === img.id) markingId = null;
      } catch (err) {
        setAdminError(err.message);
      }
    });
    list.appendChild(card);
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = String(text);
  return div.innerHTML;
}

function renderLive() {
  const live = el('admin-live');
  if (!state.round || (state.phase !== 'round' && state.phase !== 'reveal')) {
    live.hidden = true;
    return;
  }
  live.hidden = false;
  el('live-img').src = state.round.imageUrl;
  const markers = [];
  if (state.phase === 'reveal') {
    markers.push({ cell: state.round.target, color: '#e8a33d', fill: 'rgba(232, 163, 61, 0.35)', label: 'Bonne case' });
  }
  (state.round.answers || []).forEach((a, i) => {
    markers.push({ cell: a.cell, color: GUESS_COLORS[i % GUESS_COLORS.length], label: a.pseudo });
  });
  drawMap(el('live-canvas'), state.map, markers);
  if (state.phase === 'round') {
    el('live-results').innerHTML = `<p class="muted">${state.round.answers.length}/${state.players.length} réponse(s) reçue(s)</p>`;
  } else {
    const rows = (state.round.results || [])
      .map((r) => `<li><span>${escapeHtml(r.pseudo)}</span><span><span class="gain">+${r.gain}</span> pts</span></li>`)
      .join('');
    el('live-results').innerHTML = `<ol class="reveal-list">${rows}</ol>`;
  }
}

function renderAdmin() {
  if (!state) return;
  setAdminError('');

  const wrap = el('map-preview-wrap');
  if (state.map) {
    wrap.hidden = false;
    el('map-preview').className = 'map' + (markingId ? '' : ' static');
    el('marking-hint').hidden = !markingId;
    drawMap(el('map-preview'), state.map, [], {
      highlight: (state.images.find((i) => i.id === markingId) || {}).cell || null,
    });
    el('map-info').textContent = `Carte chargée — grille de ${state.map.cols} colonnes × ${state.map.rows} lignes.`;
  } else {
    wrap.hidden = true;
  }

  renderImageList();

  const select = el('round-image-select');
  const current = select.value;
  select.innerHTML = '<option value="">Image aléatoire</option>';
  for (const img of state.images.filter((i) => i.cell)) {
    const option = document.createElement('option');
    option.value = img.id;
    option.textContent = img.name;
    select.appendChild(option);
  }
  select.value = [...select.options].some((o) => o.value === current) ? current : '';

  const phaseLabels = {
    lobby: 'Salon — en attente du lancement',
    round: 'Manche en cours',
    reveal: 'Résultats affichés',
    ended: 'Partie terminée',
  };
  el('game-info').textContent =
    `${phaseLabels[state.phase]} — ${state.players.length} joueur(s), ${state.readyImages} image(s) prête(s), ` +
    `manche de ${state.roundSeconds} s.`;

  renderLive();
}

(async () => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return show('login');
  try {
    state = await api('/api/admin/state');
    socket.emit('admin:login', { token });
    show('admin');
    renderAdmin();
  } catch {
    localStorage.removeItem(TOKEN_KEY);
    show('login');
  }
})();

window.addEventListener('resize', () => {
  if (state) renderAdmin();
});
