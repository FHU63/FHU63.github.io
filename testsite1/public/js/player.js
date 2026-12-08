'use strict';

const socket = io();
const TOKEN_KEY = 'dofus-guessr-token';
const PSEUDO_KEY = 'dofus-guessr-pseudo';

const el = (id) => document.getElementById(id);
let state = null;
let myId = null;
let myPseudo = null;
let timerHandle = null;

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = String(text);
  return div.innerHTML;
}

function show(view) {
  el('view-join').hidden = view !== 'join';
  el('view-game').hidden = view !== 'game';
}

function tryJoin(pseudo) {
  socket.emit('join', { pseudo, token: localStorage.getItem(TOKEN_KEY) }, (res) => {
    if (!res.ok) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(PSEUDO_KEY);
      show('join');
      el('join-error').textContent = res.error;
      return;
    }
    localStorage.setItem(TOKEN_KEY, res.token);
    localStorage.setItem(PSEUDO_KEY, pseudo);
    myId = res.playerId;
    myPseudo = pseudo;
    el('join-error').textContent = '';
    show('game');
    if (state) render();
  });
}

el('join-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const pseudo = el('pseudo').value.trim();
  if (pseudo) tryJoin(pseudo);
});

socket.on('connect', () => {
  const pseudo = localStorage.getItem(PSEUDO_KEY);
  if (pseudo) tryJoin(pseudo);
});

socket.on('state', (s) => {
  state = s;
  if (myId) render();
});

function stopTimer() {
  if (timerHandle) clearInterval(timerHandle);
  timerHandle = null;
}

function startTimer(endsAt) {
  stopTimer();
  const update = () => {
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    if (left > 0) {
      el('timer').textContent = `${left} s`;
      el('timer').classList.toggle('urgent', left <= 5);
    } else {
      el('timer').textContent = 'Temps écoulé !';
      el('timer').classList.remove('urgent');
      stopTimer();
    }
  };
  update();
  timerHandle = setInterval(update, 250);
}

el('map-canvas').addEventListener('click', (event) => {
  if (!state || state.phase !== 'round' || !state.map) return;
  const cell = cellFromEvent(event, el('map-canvas'), state.map);
  socket.emit('guess', cell, (res) => {
    if (res.ok && state.round) {
      state.round.myGuess = res.cell;
      render();
    }
  });
});

window.addEventListener('resize', () => {
  if (state && myId) render();
});

function guessMarkers() {
  const markers = [];
  if (state.round && state.round.myGuess) {
    markers.push({ cell: state.round.myGuess, color: '#4da3ff', fill: 'rgba(77, 163, 255, 0.3)', label: myPseudo });
  }
  return markers;
}

function revealMarkers() {
  const markers = [];
  if (!state.round) return markers;
  markers.push({ cell: state.round.target, color: '#e8a33d', fill: 'rgba(232, 163, 61, 0.35)', label: 'Bonne case' });
  for (const r of state.round.results || []) {
    if (!r.guess) continue;
    if (r.guess.x === state.round.target.x && r.guess.y === state.round.target.y) continue;
    markers.push({
      cell: r.guess,
      color: r.id === myId ? '#4da3ff' : '#a89468',
      fill: 'rgba(0,0,0,0)',
      label: r.pseudo,
    });
  }
  return markers;
}

function renderScores() {
  const rows = state.players
    .map(
      (p) => `<li class="${p.id === myId ? 'me' : ''}">
        <span><span class="dot ${p.online ? 'online' : ''}"></span>${escapeHtml(p.pseudo)}</span>
        <span>${p.score} pts${p.lastGain ? ` <span class="gain">(+${p.lastGain})</span>` : ''}</span>
      </li>`
    )
    .join('');
  el('scores-list').innerHTML = rows || '<li><span class="muted">Personne pour l instant…</span></li>';
}

function render() {
  const me = state.players.find((p) => p.id === myId);
  el('player-badge').textContent = me ? `${me.pseudo} — ${me.score} pts` : '';

  if (state.phase === 'ended') {
    el('round-panel').hidden = true;
    el('reveal-panel').hidden = true;
    el('final-panel').hidden = false;
    stopTimer();
    const rows = state.players
      .map(
        (p, i) => `<li class="${i === 0 ? 'first' : ''}${p.id === myId ? ' me' : ''}">
          <span>${['🥇', '🥈', '🥉'][i] || `${i + 1}.`} ${escapeHtml(p.pseudo)}</span>
          <span>${p.score} pts</span>
        </li>`
      )
      .join('');
    el('final-list').innerHTML = rows;
    renderScores();
    return;
  }

  const round = state.round;
  if (state.phase === 'lobby' || !round) {
    el('round-panel').hidden = true;
    el('reveal-panel').hidden = true;
    el('final-panel').hidden = true;
    stopTimer();
    el('banner').textContent = "En attente de l'administrateur… La manche va bientôt commencer.";
    renderScores();
    return;
  }

  if (state.phase === 'round') {
    el('reveal-panel').hidden = true;
    el('round-panel').hidden = false;
    el('round-img').src = round.imageUrl;
    startTimer(round.endsAt);
    el('guess-status').textContent = round.myGuess
      ? `Réponse envoyée : case ${round.myGuess.x + 1} × ${round.myGuess.y + 1} (tu peux la changer)`
      : `Réponses reçues : ${round.answers}/${round.totalPlayers}`;
    drawMap(el('map-canvas'), state.map, guessMarkers(), { highlight: state.round.myGuess });
  } else if (state.phase === 'reveal') {
    el('round-panel').hidden = true;
    el('reveal-panel').hidden = false;
    stopTimer();
    el('reveal-img').src = round.imageUrl;
    drawMap(el('reveal-canvas'), state.map, revealMarkers());
    const rows = (round.results || [])
      .map(
        (r) => `<li class="${r.id === myId ? 'me' : ''}">
          <span>${escapeHtml(r.pseudo)}${r.guess ? '' : ' <span class="muted">(pas de réponse)</span>'}</span>
          <span><span class="gain">+${r.gain}</span> pts</span>
        </li>`
      )
      .join('');
    el('reveal-results').innerHTML = `
      <p class="muted">Bonne case : colonne ${round.target.x + 1}, ligne ${round.target.y + 1}</p>
      <ol class="reveal-list">${rows}</ol>`;
  }

  renderScores();
}

show('join');
