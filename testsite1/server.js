'use strict';

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'amakna';
const ROUND_SECONDS = Math.min(300, Math.max(5, Number(process.env.ROUND_SECONDS || 30)));
const MAX_SCORE = Number(process.env.MAX_SCORE || 5000);

const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.disable('x-powered-by');
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1d' }));

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = (path.extname(file.originalname) || '.png').toLowerCase().slice(0, 10);
      cb(null, `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 30 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|webp|gif|avif)$/i.test(file.mimetype)) cb(null, true);
    else cb(new Error('Seules les images PNG, JPEG, WebP, GIF ou AVIF sont acceptées.'));
  },
});

// ---------------------------------------------------------------------------
// État de la partie
// ---------------------------------------------------------------------------

const state = {
  map: null,
  images: [],
  usedImageIds: [],
  phase: 'lobby',
  round: null,
  players: new Map(),
};

const adminTokens = new Set();
let roundTimer = null;

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (raw.map && fs.existsSync(path.join(UPLOAD_DIR, raw.map.file))) state.map = raw.map;
    state.images = (raw.images || []).filter((img) => fs.existsSync(path.join(UPLOAD_DIR, img.file)));
  } catch {
    // Pas encore d'état sauvegardé, on démarre à vide.
  }
}

function saveState() {
  fs.writeFileSync(STATE_FILE, JSON.stringify({ map: state.map, images: state.images }, null, 2));
}

function safeUnlink(file) {
  if (!file) return;
  fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(file))).catch(() => {});
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampCell(x, y) {
  const cols = state.map ? state.map.cols : 1;
  const rows = state.map ? state.map.rows : 1;
  return {
    x: Math.min(cols - 1, Math.max(0, Math.round(Number(x) || 0))),
    y: Math.min(rows - 1, Math.max(0, Math.round(Number(y) || 0))),
  };
}

function scoreFor(cell, target) {
  const dx = cell.x - target.x;
  const dy = cell.y - target.y;
  const dist = Math.hypot(dx, dy);
  const diag = Math.hypot(state.map.cols, state.map.rows);
  return Math.round(MAX_SCORE * Math.exp(-5 * dist / diag));
}

// ---------------------------------------------------------------------------
// Vues diffusées aux clients
// ---------------------------------------------------------------------------

function onlinePlayerIds() {
  const ids = new Set();
  for (const socket of io.of('/').sockets.values()) {
    if (socket.data.playerId) ids.add(socket.data.playerId);
  }
  return ids;
}

function playersView(onlineIds) {
  return [...state.players.values()]
    .map((p) => ({
      id: p.id,
      pseudo: p.pseudo,
      score: p.score,
      lastGain: p.lastGain,
      online: onlineIds.has(p.id),
    }))
    .sort((a, b) => b.score - a.score || a.pseudo.localeCompare(b.pseudo));
}

function roundView(playerId) {
  if (!state.round) return null;
  const base = {
    imageUrl: state.round.image.url,
    imageName: state.round.image.name,
    answers: Object.keys(state.round.answers).length,
    totalPlayers: state.players.size,
  };
  if (state.phase === 'round') {
    return { ...base, endsAt: state.round.endsAt, myGuess: (playerId && state.round.answers[playerId]) || null };
  }
  if (state.phase === 'reveal') {
    return {
      ...base,
      target: state.round.target,
      results: state.round.results,
      myGuess: (playerId && state.round.answers[playerId]) || null,
    };
  }
  return null;
}

function publicState(playerId) {
  const onlineIds = onlinePlayerIds();
  return {
    phase: state.phase,
    map: state.map,
    roundSeconds: ROUND_SECONDS,
    maxScore: MAX_SCORE,
    players: playersView(onlineIds),
    round: roundView(playerId),
  };
}

function adminState() {
  const onlineIds = onlinePlayerIds();
  return {
    phase: state.phase,
    map: state.map,
    roundSeconds: ROUND_SECONDS,
    maxScore: MAX_SCORE,
    players: playersView(onlineIds),
    images: state.images.map((img) => ({ id: img.id, url: img.url, name: img.name, cell: img.cell })),
    readyImages: state.images.filter((img) => img.cell).length,
    round: state.round
      ? {
          imageUrl: state.round.image.url,
          imageName: state.round.image.name,
          target: state.round.target,
          answers: Object.entries(state.round.answers).map(([id, cell]) => {
            const p = state.players.get(id);
            return { pseudo: p ? p.pseudo : '?', cell };
          }),
          results: state.round.results || null,
        }
      : null,
  };
}

function broadcast() {
  const onlineIds = onlinePlayerIds();
  for (const socket of io.of('/').sockets.values()) {
    socket.emit('state', publicState(socket.data.playerId));
  }
  io.to('admins').emit('admin:state', adminState());
}

// ---------------------------------------------------------------------------
// Déroulé de la partie
// ---------------------------------------------------------------------------

function startRound(imageId) {
  if (!state.map) return { error: "Charge d'abord le fond de carte." };
  if (state.phase === 'round') return { error: 'Une manche est déjà en cours.' };
  const pool = state.images.filter((img) => img.cell);
  if (!pool.length) return { error: 'Ajoute des images avec une réponse définie.' };

  let image = null;
  if (imageId) {
    image = state.images.find((img) => img.id === imageId && img.cell);
    if (!image) return { error: 'Image introuvable ou sans réponse définie.' };
  } else {
    let available = pool.filter((img) => !state.usedImageIds.includes(img.id));
    if (!available.length) {
      state.usedImageIds = [];
      available = pool;
    }
    image = available[crypto.randomInt(available.length)];
  }

  state.usedImageIds.push(image.id);
  state.round = {
    image,
    target: image.cell,
    endsAt: Date.now() + ROUND_SECONDS * 1000,
    answers: {},
    results: null,
    revealed: false,
  };
  state.phase = 'round';
  clearTimeout(roundTimer);
  roundTimer = setTimeout(endRound, ROUND_SECONDS * 1000);
  broadcast();
  return { ok: true };
}

function revealRound() {
  if (!state.round || state.round.revealed) return;
  const results = [...state.players.values()].map((p) => {
    const guess = state.round.answers[p.id] || null;
    return { id: p.id, pseudo: p.pseudo, guess, gain: guess ? scoreFor(guess, state.round.target) : 0 };
  });
  results.sort((a, b) => b.gain - a.gain || a.pseudo.localeCompare(b.pseudo));
  for (const r of results) {
    const p = state.players.get(r.id);
    if (p) {
      p.score += r.gain;
      p.lastGain = r.gain;
    }
  }
  state.round.results = results;
  state.round.revealed = true;
}

function endRound() {
  if (state.phase !== 'round') return;
  clearTimeout(roundTimer);
  revealRound();
  state.phase = 'reveal';
  broadcast();
}

function nextRound() {
  clearTimeout(roundTimer);
  state.round = null;
  state.phase = 'lobby';
  broadcast();
}

function endGame() {
  clearTimeout(roundTimer);
  revealRound();
  state.round = null;
  state.phase = 'ended';
  broadcast();
}

function resetScores() {
  for (const p of state.players.values()) {
    p.score = 0;
    p.lastGain = 0;
  }
  state.usedImageIds = [];
  clearTimeout(roundTimer);
  state.round = null;
  state.phase = 'lobby';
  broadcast();
}

// ---------------------------------------------------------------------------
// Socket.IO
// ---------------------------------------------------------------------------

io.on('connection', (socket) => {
  socket.on('join', (payload = {}, ack = () => {}) => {
    const pseudo = String(payload.pseudo || '').trim().slice(0, 20);
    if (!pseudo) return ack({ ok: false, error: 'Choisis un pseudo.' });
    const token = typeof payload.token === 'string' ? payload.token : null;

    let player = token ? [...state.players.values()].find((p) => p.token === token) : null;
    if (player) {
      if (player.pseudo.toLowerCase() !== pseudo.toLowerCase()) {
        const taken = [...state.players.values()].some(
          (p) => p !== player && p.pseudo.toLowerCase() === pseudo.toLowerCase()
        );
        if (taken) return ack({ ok: false, error: 'Ce pseudo est déjà pris.' });
        player.pseudo = pseudo;
      }
    } else {
      const taken = [...state.players.values()].some((p) => p.pseudo.toLowerCase() === pseudo.toLowerCase());
      if (taken) return ack({ ok: false, error: 'Ce pseudo est déjà pris.' });
      player = {
        id: crypto.randomUUID(),
        pseudo,
        token: crypto.randomBytes(16).toString('hex'),
        score: 0,
        lastGain: 0,
      };
      state.players.set(player.id, player);
    }

    socket.data.playerId = player.id;
    socket.join(`player:${player.id}`);
    ack({ ok: true, token: player.token, playerId: player.id });
    broadcast();
  });

  socket.on('guess', (payload = {}, ack = () => {}) => {
    if (state.phase !== 'round' || !state.round) return ack({ ok: false, error: 'Aucune manche en cours.' });
    const player = state.players.get(socket.data.playerId);
    if (!player) return ack({ ok: false, error: 'Rejoins la partie.' });
    const cell = clampCell(payload.x, payload.y);
    state.round.answers[player.id] = cell;
    ack({ ok: true, cell });
    broadcast();
  });

  socket.on('admin:login', (payload = {}, ack = () => {}) => {
    const ok = (payload.token && adminTokens.has(payload.token)) || payload.password === ADMIN_PASSWORD;
    if (!ok) return ack({ ok: false, error: 'Mot de passe incorrect.' });
    socket.data.admin = true;
    socket.join('admins');
    ack({ ok: true, state: adminState() });
  });

  const adminGuard = (ack) => {
    if (!socket.data.admin) {
      ack({ ok: false, error: 'Admin non authentifié.' });
      return false;
    }
    return true;
  };

  socket.on('admin:startRound', (payload = {}, ack = () => {}) => {
    if (!adminGuard(ack)) return;
    ack(startRound(payload.imageId));
  });
  socket.on('admin:endRound', (_p, ack = () => {}) => {
    if (!adminGuard(ack)) return;
    endRound();
    ack({ ok: true });
  });
  socket.on('admin:nextRound', (_p, ack = () => {}) => {
    if (!adminGuard(ack)) return;
    nextRound();
    ack({ ok: true });
  });
  socket.on('admin:endGame', (_p, ack = () => {}) => {
    if (!adminGuard(ack)) return;
    endGame();
    ack({ ok: true });
  });
  socket.on('admin:resetScores', (_p, ack = () => {}) => {
    if (!adminGuard(ack)) return;
    resetScores();
    ack({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// API admin (REST, pour les uploads)
// ---------------------------------------------------------------------------

app.post('/api/admin/login', (req, res) => {
  const password = req.body ? req.body.password : null;
  if (password !== ADMIN_PASSWORD) return res.status(401).json({ error: 'Mot de passe incorrect.' });
  const token = crypto.randomBytes(24).toString('hex');
  adminTokens.add(token);
  res.json({ token });
});

function requireAdmin(req, res, next) {
  const token = req.get('x-admin-token');
  if (!token || !adminTokens.has(token)) return res.status(401).json({ error: 'Non autorisé.' });
  next();
}

app.get('/api/admin/state', requireAdmin, (_req, res) => res.json(adminState()));

app.post('/api/admin/map', requireAdmin, upload.single('map'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Image manquante.' });
  const cols = clampInt(req.body.cols, 1, 80, 14);
  const rows = clampInt(req.body.rows, 1, 80, 10);
  const previous = state.map;
  state.map = { file: req.file.filename, url: `/uploads/${req.file.filename}`, cols, rows };
  for (const img of state.images) {
    if (img.cell && (img.cell.x >= cols || img.cell.y >= rows)) img.cell = null;
  }
  if (previous && previous.file !== state.map.file) safeUnlink(previous.file);
  if (state.phase === 'round') endRound();
  saveState();
  broadcast();
  res.json({ ok: true, map: state.map });
});

app.post('/api/admin/images', requireAdmin, upload.array('images', 30), (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).json({ error: 'Aucune image reçue.' });
  for (const file of req.files) {
    state.images.push({
      id: crypto.randomUUID(),
      file: file.filename,
      name: Buffer.from(file.originalname, 'latin1').toString('utf8') || file.filename,
      cell: null,
      url: `/uploads/${file.filename}`,
    });
  }
  saveState();
  broadcast();
  res.json({ ok: true, added: req.files.length });
});

app.post('/api/admin/images/:id/answer', requireAdmin, (req, res) => {
  const img = state.images.find((i) => i.id === req.params.id);
  if (!img) return res.status(404).json({ error: 'Image introuvable.' });
  if (!state.map) return res.status(400).json({ error: 'Charge le fond de carte.' });
  img.cell = clampCell(req.body.x, req.body.y);
  saveState();
  broadcast();
  res.json({ ok: true, image: { id: img.id, cell: img.cell } });
});

app.delete('/api/admin/images/:id', requireAdmin, (req, res) => {
  const idx = state.images.findIndex((i) => i.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Image introuvable.' });
  const [img] = state.images.splice(idx, 1);
  state.usedImageIds = state.usedImageIds.filter((id) => id !== img.id);
  if (state.round && state.round.image.id === img.id) {
    if (state.phase === 'round') endRound();
    else nextRound();
  }
  safeUnlink(img.file);
  saveState();
  broadcast();
  res.json({ ok: true });
});

app.use((err, _req, res, _next) => {
  res.status(400).json({ error: err.message || 'Erreur de requête.' });
});

loadState();
server.listen(PORT, () => {
  console.log(`Dofus Guessr (TestSite1) démarré sur http://localhost:${PORT}`);
});
