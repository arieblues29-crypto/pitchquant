// PitchQuant Terminal — Opsi 3 Backend Proxy (Node.js + Express)
// PENTING: Periksa dokumentasi resmi penyedia API (API-Football v3 & The Odds API v4)
// untuk path endpoint terbaru, dukungan bookmaker Pinnacle, dan cakupan liga kecil.

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3001;
const SNAPSHOT_FILE = path.join(__dirname, 'opening_odds.json');

// CORS whitelist agar frontend Anda aman mengakses backend ini
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN ? process.env.ALLOWED_ORIGIN.split(',') : '*',
  allowedHeaders: ['Content-Type', 'Authorization', 'X-App-Token']
}));
app.use(express.json());

// Opsional middleware proteksi token aplikasi
function authGuard(req, res, next) {
  const requiredToken = process.env.APP_ACCESS_TOKEN;
  if (!requiredToken) return next();
  const headerToken = (req.headers['x-app-token'] || req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  if (headerToken !== requiredToken) {
    return res.status(401).json({ error: 'Unauthorized: Token aplikasi tidak valid.' });
  }
  next();
}

// In-memory TTL cache untuk menghemat kuota API berbayar
const cache = new Map();
function getCache(key) {
  const item = cache.get(key);
  if (!item || Date.now() > item.exp) return null;
  return item.data;
}
function setCache(key, data, ttlMs = 60_000) {
  cache.set(key, { data, exp: Date.now() + ttlMs });
}

// Penyimpanan otomatis snapshot Opening Odds di server
function loadOpeningSnapshots() {
  try { return JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')); }
  catch { return {}; }
}
function saveOpeningSnapshot(matchId, marketObj) {
  const all = loadOpeningSnapshots();
  if (!all[matchId]) {
    all[matchId] = { recordedAt: new Date().toISOString(), market: marketObj };
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(all, null, 2));
  }
  return all[matchId];
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'PitchQuant Backend Proxy',
    timeWIB: new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'medium' }).format(new Date()),
    apiFootballConfigured: Boolean(process.env.API_FOOTBALL_KEY),
    oddsApiConfigured: Boolean(process.env.ODDS_API_KEY)
  });
});

// Daftar pertandingan per tanggal (YYYY-MM-DD)
app.get('/api/fixtures', authGuard, async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const cacheKey = `fixtures:${date}`;
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);

  try {
    // Contoh adapter API-Football v3 (cek path terbaru di dokumentasi resmi)
    const r = await fetch(`https://v3.football.api-sports.io/fixtures?date=${encodeURIComponent(date)}&timezone=Asia/Jakarta`, {
      headers: { 'x-apisports-key': process.env.API_FOOTBALL_KEY || '' }
    });
    const raw = await r.json();
    const fixtures = (raw.response || []).map(item => ({
      id: String(item.fixture.id),
      homeTeam: item.teams.home.name,
      awayTeam: item.teams.away.name,
      league: item.league.name,
      kickoffIso: item.fixture.date,
      lineupStatus: 'PENDING', // Diverifikasi per match di endpoint /bundle (1 sumber valid)
      trapRiskLevel: 'MENUNGGU',
      quickTag: item.fixture.status.long
    }));
    setCache(cacheKey, { fixtures }, 90_000);
    res.json({ fixtures });
  } catch (err) {
    res.status(502).json({ error: 'Gagal menghubungi API sepak bola', detail: err.message });
  }
});

// Bundle lengkap pertandingan: Validator 1 sumber Starting XI Resmi + Odds + Opening Snapshot
app.get('/api/match/:id/bundle', authGuard, async (req, res) => {
  const matchId = req.params.id;
  const cacheKey = `bundle:${matchId}`;
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);

  try {
    // 1. Cek Starting XI Resmi (cukup 1 sumber valid: API-Football /lineups)
    const luRes = await fetch(`https://v3.football.api-sports.io/fixtures/lineups?fixture=${encodeURIComponent(matchId)}`, {
      headers: { 'x-apisports-key': process.env.API_FOOTBALL_KEY || '' }
    });
    const luJson = await luRes.json();
    const lineups = luJson.response || [];
    const hasOfficialXI = lineups.length >= 2 && (lineups[0].startXI || []).length === 11;

    if (!hasOfficialXI) {
      return res.json({
        id: matchId,
        lineupStatus: 'PENDING',
        message: 'DITUNDA — Starting XI Resmi Belum Rilis'
      });
    }

    // 2. Di sini gabungkan statistik xG (non-FBref) & odds HDP/O/U dari The Odds API v4
    //    lalu simpan snapshot pertama ke opening_odds.json agar perbandingan RLM otomatis:
    const currentMarket = { capturedAt: new Date().toISOString(), markets: [] };
    const opening = saveOpeningSnapshot(matchId, currentMarket);

    const bundle = {
      id: matchId,
      lineupStatus: 'OFFICIAL',
      lineupSource: 'API-Football v3 (1 Sumber Valid)',
      lineupReleasedIso: new Date().toISOString(),
      openingSnapshot: opening,
      // Lengkapi field sesuai Kontrak JSON tab sebelah
      homeXI: { formation: lineups[0].formation, players: lineups[0].startXI.map(p => p.player.name) },
      awayXI: { formation: lineups[1].formation, players: lineups[1].startXI.map(p => p.player.name) }
    };
    setCache(cacheKey, bundle, 60_000);
    res.json(bundle);
  } catch (err) {
    res.status(502).json({ error: 'Gagal menyusun bundle pertandingan', detail: err.message });
  }
});

app.listen(PORT, () => console.log(`PitchQuant Backend berjalan di port ${PORT}`));
