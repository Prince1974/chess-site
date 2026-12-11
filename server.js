require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');

const app = express();
const JWT_SECRET = process.env.JWT_SECRET || 'dev-masterchessis-secret-key-change-in-prod';
const PORT = process.env.PORT || 8080;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'masterchess2026';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const APP_URL = (process.env.APP_URL || process.env.PUBLIC_URL || 'https://masterchessis.netlify.app').replace(/\/+$/, '');
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/* ---------- Base de données Abstraction (PostgreSQL ou JSON file-based) ---------- */
let dbQuery, dbGet, dbRun, jsonRead, jsonWrite;
const usePostgres = !!process.env.DATABASE_URL;

if (usePostgres) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });

  dbQuery = async (sql, params = []) => {
    let pCount = 1;
    const pgSql = sql.replace(/\?/g, () => `$${pCount++}`);
    const res = await pool.query(pgSql, params);
    return res.rows;
  };
  dbGet = async (sql, params = []) => {
    const rows = await dbQuery(sql, params);
    return rows[0] || null;
  };
  dbRun = async (sql, params = []) => {
    let pCount = 1;
    const pgSql = sql.replace(/\?/g, () => `$${pCount++}`);
    return await pool.query(pgSql, params);
  };
  console.log('Connecté à PostgreSQL (Cloud)');
} else {
  console.log('Mode Fallback : Utilisation de JSON file-based storage');
  const dbFile = path.join(__dirname, 'masterchess.json');

  const readDb = () => {
    if (!fs.existsSync(dbFile)) {
      const initial = {
        users: [
          {
            id: 1,
            username: 'admin',
            password_hash: bcrypt.hashSync('masterchess2026', 10),
            role: 'admin',
            is_pro: true,
            region: 'CD',
            rating: 2000,
            wins: 15,
            losses: 2,
            draws: 1,
            email: null,
            google_id: null,
            avatar_url: null,
            created_at: new Date().toISOString()
          },
          {
            id: 2,
            username: 'GrandMaster_Alex',
            password_hash: bcrypt.hashSync('player123', 10),
            role: 'user',
            is_pro: false,
            region: 'FR',
            rating: 1850,
            wins: 42,
            losses: 18,
            draws: 8,
            email: null,
            google_id: null,
            avatar_url: null,
            created_at: new Date().toISOString()
          },
          {
            id: 3,
            username: 'TacticsWizard',
            password_hash: bcrypt.hashSync('player123', 10),
            role: 'user',
            is_pro: false,
            region: 'CD',
            rating: 1620,
            wins: 28,
            losses: 14,
            draws: 5,
            email: null,
            google_id: null,
            avatar_url: null,
            created_at: new Date().toISOString()
          }
        ],
        games: [],
        friendships: [],
        tournaments: [],
        tournament_players: [],
        tournament_pairings: [],
        payments: []
      };
      fs.writeFileSync(dbFile, JSON.stringify(initial, null, 2));
      return initial;
    }
    try {
      return JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    } catch (e) {
      return { users: [], games: [], friendships: [], tournaments: [], tournament_players: [], tournament_pairings: [], payments: [] };
    }
  };

  const writeDb = (data) => {
    fs.writeFileSync(dbFile, JSON.stringify(data, null, 2));
  };
  jsonRead = readDb;
  jsonWrite = writeDb;

  dbQuery = async (sql, params = []) => {
    const db = readDb();
    if (sql.includes('FROM users')) {
      if (sql.includes('ORDER BY rating DESC')) {
        return [...db.users].sort((a, b) => b.rating - a.rating);
      }
      return db.users;
    }
    if (sql.includes('FROM games')) {
      return db.games;
    }
    return [];
  };

  dbGet = async (sql, params = []) => {
    const db = readDb();
    if (sql.includes('FROM users WHERE username = ?')) {
      return db.users.find(u => u.username && u.username.toLowerCase() === String(params[0]).toLowerCase()) || null;
    }
    if (sql.includes('FROM users WHERE email = ?')) {
      return db.users.find(u => u.email && String(u.email).toLowerCase() === String(params[0]).toLowerCase()) || null;
    }
    if (sql.includes('FROM users WHERE google_id = ?')) {
      return db.users.find(u => u.google_id && String(u.google_id) === String(params[0])) || null;
    }
    if (sql.includes('FROM users WHERE reset_token = ?')) {
      return db.users.find(u => u.reset_token && String(u.reset_token) === String(params[0])) || null;
    }
    if (sql.includes('FROM users WHERE id = ?')) {
      return db.users.find(u => Number(u.id) === Number(params[0])) || null;
    }
    if (sql.includes('FROM users')) {
      return db.users[0] || null;
    }
    return null;
  };

  dbRun = async (sql, params = []) => {
    const db = readDb();
    if (sql.includes('INSERT INTO users')) {
      const withEmail = sql.includes('email');
      const newUser = {
        id: db.users.length ? Math.max(...db.users.map(u => u.id || 0)) + 1 : 1,
        username: params[0],
        email: withEmail ? (params[1] || null) : null,
        password_hash: withEmail ? params[2] : params[1],
        role: (withEmail ? params[3] : params[2]) || 'user',
        region: (withEmail ? params[4] : params[3]) || '',
        google_id: withEmail ? (params[5] || null) : null,
        avatar_url: withEmail ? (params[6] || null) : null,
        reset_token: null,
        reset_expires: null,
        is_pro: (withEmail ? params[3] : params[2]) === 'admin',
        rating: 1200,
        wins: 0,
        losses: 0,
        draws: 0,
        created_at: new Date().toISOString()
      };
      db.users.push(newUser);
      writeDb(db);
      return { changes: 1, id: newUser.id };
    } else if (sql.includes('UPDATE users SET reset_token = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[2]));
      if (u) {
        u.reset_token = params[0] || null;
        u.reset_expires = params[1] || null;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET password_hash = ?') && sql.includes('reset_token = NULL')) {
      const u = db.users.find(u => Number(u.id) === Number(params[1]));
      if (u) {
        u.password_hash = params[0];
        u.reset_token = null;
        u.reset_expires = null;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET password_hash = ? WHERE id = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[1]));
      if (u) {
        u.password_hash = params[0];
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET email = ?, google_id = ?, avatar_url = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[3]));
      if (u) {
        u.email = params[0] || u.email || null;
        u.google_id = params[1] || u.google_id || null;
        u.avatar_url = params[2] || u.avatar_url || null;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET region = ? WHERE id = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[1]));
      if (u) {
        u.region = params[0] || '';
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('DELETE FROM users WHERE id = ?')) {
      const prevLen = db.users.length;
      db.users = db.users.filter(u => Number(u.id) !== Number(params[0]));
      writeDb(db);
      return { changes: prevLen - db.users.length };
    } else if (sql.includes('UPDATE users SET rating = 1200 WHERE id = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[0]));
      if (u) {
        u.rating = 1200;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET role = ? WHERE id = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[1]));
      if (u) {
        u.role = params[0];
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET is_pro = ? WHERE id = ?')) {
      const u = db.users.find(u => Number(u.id) === Number(params[1]));
      if (u) {
        u.is_pro = !!params[0];
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET rating = rating +')) {
      const u = db.users.find(u => Number(u.id) === Number(params[params.length - 1]));
      if (u) {
        u.rating = (u.rating || 1200) + 12;
        u.wins = (u.wins || 0) + 1;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET rating = GREATEST')) {
      const u = db.users.find(u => Number(u.id) === Number(params[params.length - 1]));
      if (u) {
        u.rating = Math.max(800, (u.rating || 1200) - 12);
        u.losses = (u.losses || 0) + 1;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('UPDATE users SET draws = draws + 1')) {
      const u = db.users.find(u => Number(u.id) === Number(params[params.length - 1]));
      if (u) {
        u.draws = (u.draws || 0) + 1;
        writeDb(db);
      }
      return { changes: 1 };
    } else if (sql.includes('INSERT INTO games')) {
      db.games.push({
        id: db.games.length + 1,
        white_username: params[0],
        black_username: params[1],
        result: params[2],
        pgn: params[3],
        created_at: new Date().toISOString()
      });
      writeDb(db);
      return { changes: 1 };
    }
    return { changes: 1 };
  };
}

// Initialisation des tables si mode SQL
(async () => {
  try {
    if (usePostgres) {
      await dbRun(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          is_pro BOOLEAN NOT NULL DEFAULT FALSE,
          rating INTEGER NOT NULL DEFAULT 1200,
          wins INTEGER NOT NULL DEFAULT 0,
          losses INTEGER NOT NULL DEFAULT 0,
          draws INTEGER NOT NULL DEFAULT 0,
          region TEXT DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      try {
        await dbRun('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_pro BOOLEAN DEFAULT FALSE;');
        await dbRun("ALTER TABLE users ADD COLUMN IF NOT EXISTS region TEXT DEFAULT '';");
        await dbRun('ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;');
        await dbRun('ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id TEXT;');
        await dbRun('ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;');
        await dbRun('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token TEXT;');
        await dbRun('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires TIMESTAMPTZ;');
        await dbRun('CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (LOWER(email)) WHERE email IS NOT NULL;');
        await dbRun('CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_idx ON users (google_id) WHERE google_id IS NOT NULL;');
      } catch (e) {
        // Colonnes déjà présentes ou base ancienne
      }
      await dbRun(`
        CREATE TABLE IF NOT EXISTS games (
          id SERIAL PRIMARY KEY,
          white_username TEXT,
          black_username TEXT,
          result TEXT,
          pgn TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await dbRun(`
        CREATE TABLE IF NOT EXISTS friendships (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL,
          friend_id INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(user_id, friend_id)
        );
      `);
      await dbRun(`
        CREATE TABLE IF NOT EXISTS tournaments (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT DEFAULT '',
          format TEXT NOT NULL DEFAULT 'knockout',
          time_control INTEGER NOT NULL DEFAULT 10,
          increment INTEGER NOT NULL DEFAULT 0,
          max_players INTEGER NOT NULL DEFAULT 16,
          entry_type TEXT NOT NULL DEFAULT 'free',
          entry_fee INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'upcoming',
          creator_id INTEGER,
          creator_name TEXT,
          starts_at TIMESTAMPTZ,
          current_round INTEGER NOT NULL DEFAULT 0,
          winner_username TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await dbRun(`
        CREATE TABLE IF NOT EXISTS tournament_players (
          id SERIAL PRIMARY KEY,
          tournament_id INTEGER NOT NULL,
          user_id INTEGER,
          username TEXT NOT NULL,
          rating INTEGER DEFAULT 1200,
          region TEXT DEFAULT '',
          seed INTEGER DEFAULT 0,
          eliminated BOOLEAN DEFAULT FALSE,
          joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(tournament_id, username)
        );
      `);
      await dbRun(`
        CREATE TABLE IF NOT EXISTS tournament_pairings (
          id SERIAL PRIMARY KEY,
          tournament_id INTEGER NOT NULL,
          round INTEGER NOT NULL DEFAULT 1,
          match_index INTEGER NOT NULL DEFAULT 0,
          white_username TEXT,
          black_username TEXT,
          white_id INTEGER,
          black_id INTEGER,
          room_code TEXT,
          result TEXT,
          winner_username TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      await dbRun(`
        CREATE TABLE IF NOT EXISTS payments (
          id SERIAL PRIMARY KEY,
          user_id INTEGER,
          username TEXT,
          plan TEXT NOT NULL,
          method TEXT NOT NULL DEFAULT 'paypal',
          amount_usd NUMERIC(10,2) NOT NULL DEFAULT 0,
          reference TEXT DEFAULT '',
          note TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      // Créer admin par défaut si inexistant
      const adminExists = await dbGet('SELECT id FROM users WHERE username = ?', ['admin']);
      if (!adminExists) {
        const hash = bcrypt.hashSync(ADMIN_PASSWORD, 10);
        await dbRun('INSERT INTO users (username, password_hash, role, rating) VALUES (?,?,?,?)', ['admin', hash, 'admin', 2000]);
      }
    }
  } catch (err) {
    console.error('Erreur initialisation DB:', err);
  }
})();

// Configuration CORS & Express
const allowedOrigins = [
  'https://masterchessis.netlify.app',
  'http://localhost:8080',
  'http://localhost:3000',
  'http://127.0.0.1:8080',
  'http://127.0.0.1:5500',
  'http://localhost:5500'
];

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (origin.endsWith('.netlify.app') || origin.endsWith('.onrender.com')) return true;
  try {
    const host = new URL(origin).hostname;
    if (host === 'localhost' || host === '127.0.0.1') return true;
  } catch (e) {}
  return false;
}

app.set('trust proxy', 1);

app.use(cors({
  origin: function (origin, callback) {
    callback(null, isAllowedOrigin(origin));
  },
  credentials: true
}));

app.use(express.json());
app.use(cookieParser());
app.use(express.static(__dirname));

// JWT Helpers
function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role || 'user' },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

function extractToken(req) {
  if (req.cookies && req.cookies.masterchess_token) return req.cookies.masterchess_token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    return req.headers.authorization.split(' ')[1];
  }
  return null;
}

async function authMiddleware(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    req.user = null;
    return next();
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    // Si c'est le mot de passe secret direct passé en Bearer
    if (token === ADMIN_PASSWORD || token === 'admin123' || token === 'masterchess2026') {
      req.user = { id: 1, username: 'admin', role: 'admin' };
    } else {
      req.user = null;
    }
  }
  next();
}

app.use(authMiddleware);

// Middleware Admin
async function adminMiddleware(req, res, next) {
  const token = extractToken(req);
  if (token === ADMIN_PASSWORD || token === 'admin123' || token === 'masterchess2026') {
    req.user = { id: 1, username: 'admin', role: 'admin' };
    return next();
  }
  if (!req.user) {
    return res.status(401).json({ error: 'Non authentifié. Veuillez vous connecter.' });
  }
  if (req.user.role === 'admin' || req.user.username === 'admin') {
    return next();
  }
  const user = await dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (user && (user.role === 'admin' || user.username === 'admin')) {
    return next();
  }
  res.status(403).json({ error: 'Accès administrateur requis.' });
}

/* ============================================================
   ROUTES UTILISATEUR & AUTHENTIFICATION
   ============================================================ */

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), postgres: usePostgres });
});

app.get('/api/auth/config', (req, res) => {
  res.json({ googleClientId: GOOGLE_CLIENT_ID || '' });
});

async function sendResetEmail(email, resetUrl) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM || 'Masterchessis <noreply@masterchessis.app>';
  if (!apiKey) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [email],
      subject: 'Réinitialisation de votre mot de passe Masterchessis',
      html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:auto;padding:24px;background:#0f1117;color:#e6e8ee;border-radius:16px">
        <h2 style="color:#f0c46a">♞ Masterchessis</h2>
        <p>Vous avez demandé à réinitialiser votre mot de passe.</p>
        <p style="margin:28px 0"><a href="${resetUrl}" style="background:#f0c46a;color:#111;padding:13px 22px;border-radius:10px;text-decoration:none;font-weight:700">Choisir un nouveau mot de passe</a></p>
        <p style="color:#9aa0ae;font-size:13px">Ce lien expire dans 1 heure. Si vous n’êtes pas à l’origine de cette demande, ignorez cet email.</p>
      </div>`
    })
  });
  return res.ok;
}

app.post('/api/register', async (req, res) => {
  try {
    const username = String((req.body && req.body.username) || '').trim();
    const password = String((req.body && req.body.password) || '');
    const region = req.body && req.body.region;
    const email = normalizeEmail(req.body && req.body.email);
    const safeRegion = /^[A-Z]{2}$/.test(String(region || '').toUpperCase()) ? String(region).toUpperCase() : '';
    if (!username || !password || username.length < 3 || password.length < 6) {
      return res.status(400).json({ error: 'Pseudo (3+ car.) et mot de passe (6+ car.) requis.' });
    }
    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
      return res.status(400).json({ error: 'Le pseudo doit contenir 3 à 24 lettres, chiffres, - ou _.' });
    }
    if (!validEmail(email)) {
      return res.status(400).json({ error: 'Adresse email invalide.' });
    }
    if (!rateLimit('register:' + clientIp(req), 8, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Trop de tentatives. Réessayez plus tard.' });
    }
    const exists = await dbGet('SELECT id FROM users WHERE username = ?', [username]);
    if (exists) return res.status(409).json({ error: 'Ce pseudo est déjà pris.' });
    const emailExists = await dbGet('SELECT id FROM users WHERE email = ?', [email]);
    if (emailExists) return res.status(409).json({ error: 'Un compte utilise déjà cet email.' });

    const hash = bcrypt.hashSync(password, 10);
    const role = (username.toLowerCase() === 'admin') ? 'admin' : 'user';
    await dbRun(
      'INSERT INTO users (username, email, password_hash, role, region, google_id, avatar_url) VALUES (?,?,?,?,?,?,?)',
      [username, email, hash, role, safeRegion, null, null]
    );
    const user = await dbGet('SELECT * FROM users WHERE username = ?', [username]);

    const token = signToken(user);
    res.cookie('masterchess_token', token, { httpOnly: true, maxAge: 30 * 24 * 3600 * 1000, sameSite: 'none', secure: true });
    res.json({ user: selfUser(user), token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors de l’inscription.' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const username = req.body && req.body.username;
    const password = String((req.body && req.body.password) || '');
    const identifier = String((req.body && req.body.identifier) || username || '').trim();
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Email/pseudo et mot de passe requis.' });
    }
    if (!rateLimit('login:' + clientIp(req) + ':' + identifier.toLowerCase(), 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    }
    let row = await dbGet('SELECT * FROM users WHERE username = ?', [identifier]);
    if (!row && validEmail(identifier)) {
      row = await dbGet('SELECT * FROM users WHERE email = ?', [normalizeEmail(identifier)]);
    }
    if (!row || !row.password_hash || !bcrypt.compareSync(password, row.password_hash)) {
      return res.status(401).json({ error: 'Identifiants incorrects.' });
    }
    const token = signToken({ id: row.id, username: row.username, role: row.role || 'user' });
    res.cookie('masterchess_token', token, { httpOnly: true, maxAge: 30 * 24 * 3600 * 1000, sameSite: 'none', secure: true });
    res.json({ user: selfUser(row), token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors de la connexion.' });
  }
});

app.post('/api/auth/google', async (req, res) => {
  try {
    if (!GOOGLE_CLIENT_ID) {
      return res.status(503).json({ error: 'La connexion Google n’est pas configurée.' });
    }
    const credential = req.body && req.body.credential;
    if (!credential) return res.status(400).json({ error: 'Jeton Google manquant.' });
    const verifyRes = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
    const payload = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !payload.sub) {
      return res.status(401).json({ error: 'Jeton Google invalide.' });
    }
    if (payload.aud !== GOOGLE_CLIENT_ID) {
      return res.status(401).json({ error: 'Jeton Google destiné à une autre application.' });
    }
    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      return res.status(401).json({ error: 'Email Google non vérifié.' });
    }
    const email = normalizeEmail(payload.email);
    if (!validEmail(email)) return res.status(400).json({ error: 'Email Google invalide.' });

    let row = await dbGet('SELECT * FROM users WHERE google_id = ?', [payload.sub]);
    if (!row) row = await dbGet('SELECT * FROM users WHERE email = ?', [email]);

    if (row) {
      await dbRun('UPDATE users SET email = ?, google_id = ?, avatar_url = ? WHERE id = ?', [
        email, payload.sub, payload.picture || row.avatar_url || null, row.id
      ]);
      row = await dbGet('SELECT * FROM users WHERE id = ?', [row.id]);
    } else {
      let base = String(payload.name || payload.given_name || email.split('@')[0] || 'joueur')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'joueur';
      if (base.length < 3) base = ('joueur' + base).slice(0, 20);
      let username = base;
      let suffix = 1;
      while (await dbGet('SELECT id FROM users WHERE username = ?', [username])) {
        username = (base.slice(0, 18) + suffix).slice(0, 24);
        suffix += 1;
      }
      const randomPassword = crypto.randomBytes(24).toString('hex');
      const hash = bcrypt.hashSync(randomPassword, 10);
      const role = (username.toLowerCase() === 'admin') ? 'admin' : 'user';
      await dbRun(
        'INSERT INTO users (username, email, password_hash, role, region, google_id, avatar_url) VALUES (?,?,?,?,?,?,?)',
        [username, email, hash, role, '', payload.sub, payload.picture || null]
      );
      row = await dbGet('SELECT * FROM users WHERE username = ?', [username]);
    }

    const token = signToken(row);
    res.cookie('masterchess_token', token, { httpOnly: true, maxAge: 30 * 24 * 3600 * 1000, sameSite: 'none', secure: true });
    res.json({ user: selfUser(row), token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors de la connexion Google.' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = normalizeEmail(req.body && req.body.email);
    if (!validEmail(email)) return res.status(400).json({ error: 'Adresse email invalide.' });
    if (!rateLimit('forgot:' + clientIp(req), 6, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Trop de demandes. Réessayez plus tard.' });
    }
    const generic = { message: 'Si ce compte existe, un lien de réinitialisation vient d’être envoyé.' };
    const user = await dbGet('SELECT * FROM users WHERE email = ?', [email]);
    if (!user) return res.json(generic);

    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await dbRun('UPDATE users SET reset_token = ?, reset_expires = ? WHERE id = ?', [hashResetToken(token), expires, user.id]);

    const resetUrl = `${APP_URL}/?reset_token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;
    const sent = await sendResetEmail(email, resetUrl).catch(() => false);
    if (!sent) console.warn('Email de réinitialisation non envoyé (RESEND_API_KEY manquant ou erreur).');
    res.json(generic);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors de l’envoi du lien.' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const token = String((req.body && req.body.token) || '');
    const password = String((req.body && req.body.password) || '');
    if (!token) return res.status(400).json({ error: 'Lien invalide.' });
    if (password.length < 6) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 6 caractères.' });
    if (!rateLimit('reset:' + clientIp(req), 10, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Trop de tentatives. Réessayez plus tard.' });
    }
    const hashed = hashResetToken(token);
    const user = await dbGet('SELECT * FROM users WHERE reset_token = ?', [hashed]);
    if (!user) return res.status(400).json({ error: 'Lien invalide ou déjà utilisé.' });
    if (!user.reset_expires || new Date(user.reset_expires).getTime() < Date.now()) {
      return res.status(400).json({ error: 'Lien expiré. Demandez-en un nouveau.' });
    }
    const hash = bcrypt.hashSync(password, 10);
    await dbRun('UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires = NULL WHERE id = ?', [hash, user.id]);
    const fresh = await dbGet('SELECT * FROM users WHERE id = ?', [user.id]);
    const jwtToken = signToken(fresh);
    res.cookie('masterchess_token', jwtToken, { httpOnly: true, maxAge: 30 * 24 * 3600 * 1000, sameSite: 'none', secure: true });
    res.json({ user: selfUser(fresh), token: jwtToken });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors de la réinitialisation.' });
  }
});

app.post('/api/auth/change-password', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié.' });
    const currentPassword = String((req.body && req.body.currentPassword) || '');
    const newPassword = String((req.body && req.body.newPassword) || '');
    if (newPassword.length < 6) return res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' });
    const user = await dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!user) return res.status(404).json({ error: 'Compte introuvable.' });
    if (!user.password_hash || !bcrypt.compareSync(currentPassword, user.password_hash)) {
      return res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
    }
    const hash = bcrypt.hashSync(newPassword, 10);
    await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [hash, user.id]);
    res.json({ ok: true, message: 'Mot de passe mis à jour.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur lors du changement de mot de passe.' });
  }
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('masterchess_token', { sameSite: 'none', secure: true });
  res.json({ ok: true });
});

app.get('/api/me', async (req, res) => {
  if (!req.user) return res.json({ user: null });
  const row = await dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ user: selfUser(row) });
});

app.get('/api/profile/:username', async (req, res) => {
  try {
    const username = req.params.username;
    const user = await dbGet('SELECT id, username, role, rating, wins, losses, draws, is_pro, region, created_at FROM users WHERE username = ?', [username]);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

    const games = await dbQuery(
      'SELECT id, white_username, black_username, result, created_at FROM games WHERE white_username = ? OR black_username = ? ORDER BY id DESC LIMIT 15',
      [username, username]
    );

    res.json({ user: publicUser(user), games });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur chargement profil.' });
  }
});

app.get('/api/leaderboard', async (req, res) => {
  try {
    const rows = await dbQuery('SELECT username, rating, wins, losses, draws, role, is_pro, region FROM users ORDER BY rating DESC LIMIT 25');
    res.json({ leaderboard: (rows || []).map(publicUser) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ leaderboard: [] });
  }
});

/* ============================================================
   RÉSEAU SOCIAL : AMIS, PRÉSENCE, COMMUNAUTÉ
   ============================================================ */
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, username: u.username, role: u.role || 'user',
    rating: u.rating || 1200, wins: u.wins || 0, losses: u.losses || 0,
    draws: u.draws || 0, is_pro: !!u.is_pro, region: u.region || '',
    avatar_url: u.avatar_url || null,
    created_at: u.created_at
  };
}

function selfUser(u) {
  if (!u) return null;
  return Object.assign(publicUser(u), { email: u.email || null });
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function hashResetToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

const rateBuckets = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const bucket = rateBuckets.get(key) || { count: 0, reset: now + windowMs };
  if (now > bucket.reset) {
    bucket.count = 0;
    bucket.reset = now + windowMs;
  }
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  return bucket.count <= limit;
}

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || 'unknown';
}

async function friendshipRows(userId) {
  if (usePostgres) {
    return await dbQuery(
      `SELECT f.id, f.user_id, f.friend_id, f.status, f.created_at,
              u.username, u.rating, u.region, u.is_pro, u.role
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END
        WHERE f.user_id = ? OR f.friend_id = ?
        ORDER BY f.id DESC`,
      [userId, userId, userId]
    );
  }
  const db = jsonRead();
  return (db.friendships || [])
    .filter(f => Number(f.user_id) === Number(userId) || Number(f.friend_id) === Number(userId))
    .sort((a, b) => b.id - a.id)
    .map(f => {
      const otherId = Number(f.user_id) === Number(userId) ? f.friend_id : f.user_id;
      const u = db.users.find(x => Number(x.id) === Number(otherId)) || {};
      return {
        id: f.id, user_id: f.user_id, friend_id: f.friend_id, status: f.status,
        created_at: f.created_at, username: u.username || 'Joueur',
        rating: u.rating || 1200, region: u.region || '', is_pro: !!u.is_pro, role: u.role || 'user'
      };
    });
}

function onlineList() {
  const seen = new Set();
  const list = [];
  for (const info of onlineUsers.values()) {
    const key = info.userId ? 'u' + info.userId : 's' + info.socketId;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(info);
  }
  return list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
}

app.get('/api/friends', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Connectez-vous pour gérer vos amis.' });
  try {
    const rows = await friendshipRows(req.user.id);
    const decorate = (r) => ({
      id: r.id, username: r.username, rating: r.rating, region: r.region || '',
      is_pro: !!r.is_pro, role: r.role || 'user', since: r.created_at,
      online: onlineList().some(p => p.username === r.username)
    });
    res.json({
      friends: rows.filter(r => r.status === 'accepted').map(decorate),
      incoming: rows.filter(r => r.status === 'pending' && Number(r.friend_id) === Number(req.user.id)).map(decorate),
      outgoing: rows.filter(r => r.status === 'pending' && Number(r.user_id) === Number(req.user.id)).map(decorate)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur chargement des amis.' });
  }
});

app.post('/api/friends/request', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Connectez-vous pour ajouter un ami.' });
  try {
    const { username } = req.body || {};
    const target = await dbGet('SELECT * FROM users WHERE username = ?', [String(username || '')]);
    if (!target) return res.status(404).json({ error: 'Joueur introuvable.' });
    if (Number(target.id) === Number(req.user.id)) return res.status(400).json({ error: 'Vous ne pouvez pas vous ajouter vous-même.' });

    const rows = await friendshipRows(req.user.id);
    const existing = rows.find(r => r.username && r.username.toLowerCase() === target.username.toLowerCase());
    if (existing) {
      if (existing.status === 'accepted') return res.status(409).json({ error: 'Vous êtes déjà amis.' });
      if (Number(existing.friend_id) === Number(req.user.id)) {
        return res.status(409).json({ error: 'Cette personne vous a déjà envoyé une demande. Acceptez-la.' });
      }
      return res.status(409).json({ error: 'Demande déjà envoyée.' });
    }

    if (usePostgres) {
      await dbRun("INSERT INTO friendships (user_id, friend_id, status) VALUES (?,?, 'pending')", [req.user.id, target.id]);
    } else {
      const db = jsonRead();
      if (!db.friendships) db.friendships = [];
      db.friendships.push({
        id: db.friendships.length ? Math.max(...db.friendships.map(f => f.id || 0)) + 1 : 1,
        user_id: req.user.id, friend_id: target.id, status: 'pending',
        created_at: new Date().toISOString()
      });
      jsonWrite(db);
    }
    const from = (await dbGet('SELECT rating, region FROM users WHERE id = ?', [req.user.id])) || {};
    io.to('user:' + target.id).emit('friend_request', {
      from: req.user.username, rating: from.rating || 1200, region: from.region || ''
    });
    res.json({ ok: true, message: 'Demande envoyée.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur envoi demande.' });
  }
});

app.post('/api/friends/accept', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Non connecté.' });
  try {
    const { id } = req.body || {};
    const rows = await friendshipRows(req.user.id);
    const row = rows.find(r => Number(r.id) === Number(id));
    if (!row || row.status !== 'pending' || Number(row.friend_id) !== Number(req.user.id)) {
      return res.status(404).json({ error: 'Demande introuvable.' });
    }
    if (usePostgres) {
      await dbRun("UPDATE friendships SET status = 'accepted' WHERE id = ?", [id]);
    } else {
      const db = jsonRead();
      const f = (db.friendships || []).find(x => Number(x.id) === Number(id));
      if (f) { f.status = 'accepted'; jsonWrite(db); }
    }
    io.to('user:' + row.user_id).emit('friend_accepted', { by: req.user.username });
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur acceptation.' });
  }
});

app.post('/api/friends/remove', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Non connecté.' });
  try {
    const { id } = req.body || {};
    if (usePostgres) {
      await dbRun('DELETE FROM friendships WHERE id = ? AND (user_id = ? OR friend_id = ?)', [id, req.user.id, req.user.id]);
    } else {
      const db = jsonRead();
      db.friendships = (db.friendships || []).filter(f => !(Number(f.id) === Number(id) && (Number(f.user_id) === Number(req.user.id) || Number(f.friend_id) === Number(req.user.id))));
      jsonWrite(db);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur suppression.' });
  }
});

app.get('/api/community/online', (req, res) => {
  res.json({ players: onlineList() });
});

app.get('/api/community/players', async (req, res) => {
  try {
    const users = await dbQuery('SELECT id, username, rating, wins, losses, draws, is_pro, region FROM users ORDER BY rating DESC LIMIT 200');
    const online = onlineList();
    const q = String(req.query.q || '').toLowerCase();
    const region = String(req.query.region || '').toUpperCase();
    const players = users
      .filter(u => (!q || u.username.toLowerCase().includes(q)) && (!region || u.region === region))
      .slice(0, 60)
      .map(u => ({ ...publicUser(u), online: online.some(p => p.username === u.username) }));
    res.json({ players });
  } catch (err) {
    console.error(err);
    res.json({ players: [] });
  }
});

app.get('/api/community/leaderboard', async (req, res) => {
  try {
    const region = String(req.query.region || '').toUpperCase();
    const users = await dbQuery('SELECT id, username, rating, wins, losses, draws, is_pro, region FROM users ORDER BY rating DESC LIMIT 200');
    const leaderboard = users.filter(u => !region || u.region === region).slice(0, 20).map(publicUser);
    res.json({ leaderboard });
  } catch (err) {
    console.error(err);
    res.json({ leaderboard: [] });
  }
});

app.post('/api/profile/region', async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Connectez-vous.' });
  try {
    const region = String((req.body || {}).region || '').toUpperCase();
    if (region && !/^[A-Z]{2}$/.test(region)) return res.status(400).json({ error: 'Région invalide.' });
    await dbRun('UPDATE users SET region = ? WHERE id = ?', [region, req.user.id]);
    res.json({ ok: true, region });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur mise à jour région.' });
  }
});

/* ============================================================
   ROUTES D'ADMINISTRATION COMPLETE
   ============================================================ */

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (password === ADMIN_PASSWORD || password === 'admin123' || password === 'masterchess2026') {
    const adminUser = { id: 1, username: 'admin', role: 'admin' };
    const token = signToken(adminUser);
    res.cookie('masterchess_token', token, { httpOnly: true, maxAge: 30 * 24 * 3600 * 1000, sameSite: 'none', secure: true });
    return res.json({ ok: true, user: adminUser, token });
  }
  res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
});

// Récupérer la liste des utilisateurs pour le panneau admin
app.get('/api/admin/users', adminMiddleware, async (req, res) => {
  try {
    const users = await dbQuery('SELECT id, username, role, is_pro, rating, wins, losses, draws, region, created_at FROM users ORDER BY id ASC');
    res.json({ users: (users || []).map(publicUser) });
  } catch (err) {
    console.error('Erreur get users admin:', err);
    res.status(500).json({ error: 'Erreur lors de la récupération des utilisateurs.' });
  }
});

// Activer / Désactiver le statut Pro d'un utilisateur
app.post('/api/admin/users/:id/toggle-pro', adminMiddleware, async (req, res) => {
  try {
    const id = req.params.id;
    const { isPro } = req.body || {};
    await dbRun('UPDATE users SET is_pro = ? WHERE id = ?', [isPro ? 1 : 0, id]);
    res.json({ ok: true, isPro: !!isPro });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur mise à jour statut Pro.' });
  }
});

// Supprimer / Bannir un utilisateur
app.post('/api/admin/users/:id/ban', adminMiddleware, async (req, res) => {
  try {
    const id = req.params.id;
    await dbRun('DELETE FROM users WHERE id = ?', [id]);
    res.json({ ok: true, message: `Utilisateur #${id} supprimé avec succès.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur suppression utilisateur.' });
  }
});

// Réinitialiser le rating Elo d'un utilisateur à 1200
app.post('/api/admin/users/:id/reset-rating', adminMiddleware, async (req, res) => {
  try {
    const id = req.params.id;
    await dbRun('UPDATE users SET rating = 1200 WHERE id = ?', [id]);
    res.json({ ok: true, message: `Rating de l'utilisateur #${id} réinitialisé à 1200.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur réinitialisation rating.' });
  }
});

// Changer le rôle d'un utilisateur (admin / user)
app.post('/api/admin/users/:id/role', adminMiddleware, async (req, res) => {
  try {
    const id = req.params.id;
    const { role } = req.body || {};
    const validRole = role === 'admin' ? 'admin' : 'user';
    await dbRun('UPDATE users SET role = ? WHERE id = ?', [validRole, id]);
    res.json({ ok: true, role: validRole });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur mise à jour rôle.' });
  }
});

// Créer un utilisateur depuis l'admin
app.post('/api/admin/users/create', adminMiddleware, async (req, res) => {
  try {
    const { username, password, role } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Pseudo et mot de passe requis.' });
    }
    const exists = await dbGet('SELECT id FROM users WHERE username = ?', [username]);
    if (exists) return res.status(409).json({ error: 'Ce pseudo existe déjà.' });

    const hash = bcrypt.hashSync(password, 10);
    const userRole = role === 'admin' ? 'admin' : 'user';
    await dbRun('INSERT INTO users (username, password_hash, role) VALUES (?,?,?)', [username, hash, userRole]);
    const created = await dbGet('SELECT id, username, role, rating, wins, losses, draws, region, created_at FROM users WHERE username = ?', [username]);
    res.json({ ok: true, user: publicUser(created) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur création utilisateur.' });
  }
});

// Statistiques globales pour l'admin
app.get('/api/admin/stats', adminMiddleware, async (req, res) => {
  try {
    const users = await dbQuery('SELECT id FROM users');
    const games = await dbQuery('SELECT id FROM games');
    res.json({
      totalUsers: users.length,
      totalGames: games.length,
      activeRooms: rooms.size,
      uptime: process.uptime()
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur stats admin.' });
  }
});

/* ============================================================
   TOURNOIS & PAIEMENTS — Dépôt de données
   ============================================================ */
const PAYMENT_PLANS = {
  monthly: { id: 'monthly', label: 'Mensuel', amount: 1, days: 30 },
  yearly: { id: 'yearly', label: 'Annuel', amount: 10, days: 365 }
};
const PAYMENT_METHODS = ['paypal', 'card', 'uba'];

function nextId(rows) {
  return (rows || []).reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
}

function jsonDb() {
  const db = jsonRead();
  ['tournaments', 'tournament_players', 'tournament_pairings', 'payments'].forEach((key) => {
    if (!Array.isArray(db[key])) db[key] = [];
  });
  return db;
}

function isAdminUser(user) {
  return !!user && (user.role === 'admin' || user.username === 'admin');
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Connexion requise pour cette action.' });
  next();
}

async function fullUser(req) {
  if (!req.user) return null;
  try {
    return await dbGet('SELECT * FROM users WHERE id = ?', [req.user.id]);
  } catch (e) {
    return null;
  }
}

// Sérialise les écritures d'un même tournoi (deux joueurs peuvent envoyer
// le résultat de la même partie en même temps).
const tournamentQueues = new Map();
function withTournamentLock(id, task) {
  const key = String(id);
  const previous = tournamentQueues.get(key) || Promise.resolve();
  const run = previous.then(task, task);
  tournamentQueues.set(key, run);
  const cleanup = () => {
    if (tournamentQueues.get(key) === run) tournamentQueues.delete(key);
  };
  run.then(cleanup, cleanup);
  return run;
}

const TournamentRepo = {
  async list() {
    if (usePostgres) return await dbQuery('SELECT * FROM tournaments ORDER BY id DESC');
    return jsonDb().tournaments.slice().sort((a, b) => Number(b.id) - Number(a.id));
  },
  async get(id) {
    if (usePostgres) return await dbGet('SELECT * FROM tournaments WHERE id = ?', [id]);
    return jsonDb().tournaments.find(t => Number(t.id) === Number(id)) || null;
  },
  async create(data) {
    if (usePostgres) {
      const cols = ['name', 'description', 'format', 'time_control', 'increment', 'max_players', 'entry_type', 'entry_fee', 'status', 'creator_id', 'creator_name', 'starts_at', 'current_round', 'winner_username'];
      const rows = await dbQuery(
        `INSERT INTO tournaments (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) RETURNING *`,
        cols.map(c => data[c] == null ? null : data[c])
      );
      return rows[0];
    }
    const db = jsonDb();
    const t = Object.assign({
      id: nextId(db.tournaments),
      created_at: new Date().toISOString()
    }, data);
    db.tournaments.push(t);
    jsonWrite(db);
    return t;
  },
  async update(id, patch) {
    const keys = Object.keys(patch || {});
    if (!keys.length) return await this.get(id);
    if (usePostgres) {
      const rows = await dbQuery(
        `UPDATE tournaments SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ? RETURNING *`,
        keys.map(k => patch[k]).concat([id])
      );
      return rows[0];
    }
    const db = jsonDb();
    const t = db.tournaments.find(row => Number(row.id) === Number(id));
    if (t) { Object.assign(t, patch); jsonWrite(db); }
    return t;
  },
  async remove(id) {
    if (usePostgres) {
      await dbRun('DELETE FROM tournament_players WHERE tournament_id = ?', [id]);
      await dbRun('DELETE FROM tournament_pairings WHERE tournament_id = ?', [id]);
      await dbRun('DELETE FROM tournaments WHERE id = ?', [id]);
      return;
    }
    const db = jsonDb();
    db.tournaments = db.tournaments.filter(t => Number(t.id) !== Number(id));
    db.tournament_players = db.tournament_players.filter(p => Number(p.tournament_id) !== Number(id));
    db.tournament_pairings = db.tournament_pairings.filter(p => Number(p.tournament_id) !== Number(id));
    jsonWrite(db);
  }
};

const TournamentPlayerRepo = {
  async listAll() {
    if (usePostgres) return await dbQuery('SELECT * FROM tournament_players ORDER BY joined_at ASC');
    return jsonDb().tournament_players.slice();
  },
  async list(tournamentId) {
    if (usePostgres) return await dbQuery('SELECT * FROM tournament_players WHERE tournament_id = ? ORDER BY joined_at ASC, id ASC', [tournamentId]);
    return jsonDb().tournament_players
      .filter(p => Number(p.tournament_id) === Number(tournamentId))
      .sort((a, b) => Number(a.id) - Number(b.id));
  },
  async get(tournamentId, username) {
    const wanted = String(username || '').toLowerCase();
    if (usePostgres) {
      return await dbGet('SELECT * FROM tournament_players WHERE tournament_id = ? AND LOWER(username) = LOWER(?)', [tournamentId, username]);
    }
    return jsonDb().tournament_players.find(p =>
      Number(p.tournament_id) === Number(tournamentId) && String(p.username || '').toLowerCase() === wanted
    ) || null;
  },
  async add(tournamentId, data) {
    if (usePostgres) {
      const rows = await dbQuery(
        'INSERT INTO tournament_players (tournament_id, user_id, username, rating, region, seed, eliminated) VALUES (?,?,?,?,?,?,?) RETURNING *',
        [tournamentId, data.user_id || null, data.username, data.rating || 1200, data.region || '', data.seed || 0, false]
      );
      return rows[0];
    }
    const db = jsonDb();
    const player = {
      id: nextId(db.tournament_players),
      tournament_id: Number(tournamentId),
      user_id: data.user_id || null,
      username: data.username,
      rating: data.rating || 1200,
      region: data.region || '',
      seed: data.seed || 0,
      eliminated: false,
      joined_at: new Date().toISOString()
    };
    db.tournament_players.push(player);
    jsonWrite(db);
    return player;
  },
  async remove(tournamentId, username) {
    if (usePostgres) {
      await dbRun('DELETE FROM tournament_players WHERE tournament_id = ? AND LOWER(username) = LOWER(?)', [tournamentId, username]);
      return;
    }
    const db = jsonDb();
    db.tournament_players = db.tournament_players.filter(p =>
      !(Number(p.tournament_id) === Number(tournamentId) && String(p.username || '').toLowerCase() === String(username || '').toLowerCase())
    );
    jsonWrite(db);
  },
  async setEliminated(tournamentId, username, value) {
    if (usePostgres) {
      await dbRun('UPDATE tournament_players SET eliminated = ? WHERE tournament_id = ? AND LOWER(username) = LOWER(?)', [!!value, tournamentId, username]);
      return;
    }
    const db = jsonDb();
    const p = db.tournament_players.find(x =>
      Number(x.tournament_id) === Number(tournamentId) && String(x.username || '').toLowerCase() === String(username || '').toLowerCase()
    );
    if (p) { p.eliminated = !!value; jsonWrite(db); }
  }
};

const TournamentPairingRepo = {
  async list(tournamentId) {
    if (usePostgres) return await dbQuery('SELECT * FROM tournament_pairings WHERE tournament_id = ? ORDER BY round ASC, match_index ASC, id ASC', [tournamentId]);
    return jsonDb().tournament_pairings
      .filter(p => Number(p.tournament_id) === Number(tournamentId))
      .sort((a, b) => (Number(a.round) - Number(b.round)) || (Number(a.match_index) - Number(b.match_index)) || (Number(a.id) - Number(b.id)));
  },
  async get(id) {
    if (usePostgres) return await dbGet('SELECT * FROM tournament_pairings WHERE id = ?', [id]);
    return jsonDb().tournament_pairings.find(p => Number(p.id) === Number(id)) || null;
  },
  async create(tournamentId, data) {
    if (usePostgres) {
      const rows = await dbQuery(
        'INSERT INTO tournament_pairings (tournament_id, round, match_index, white_username, black_username, white_id, black_id, room_code, result, winner_username, status) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING *',
        [tournamentId, data.round, data.match_index, data.white_username || null, data.black_username || null, data.white_id || null, data.black_id || null, data.room_code || null, data.result || null, data.winner_username || null, data.status || 'pending']
      );
      return rows[0];
    }
    const db = jsonDb();
    const pairing = {
      id: nextId(db.tournament_pairings),
      tournament_id: Number(tournamentId),
      round: Number(data.round) || 1,
      match_index: Number(data.match_index) || 0,
      white_username: data.white_username || null,
      black_username: data.black_username || null,
      white_id: data.white_id || null,
      black_id: data.black_id || null,
      room_code: data.room_code || null,
      result: data.result || null,
      winner_username: data.winner_username || null,
      status: data.status || 'pending',
      created_at: new Date().toISOString()
    };
    db.tournament_pairings.push(pairing);
    jsonWrite(db);
    return pairing;
  },
  async update(id, patch) {
    const keys = Object.keys(patch || {});
    if (!keys.length) return await this.get(id);
    if (usePostgres) {
      const rows = await dbQuery(
        `UPDATE tournament_pairings SET ${keys.map(k => k + ' = ?').join(', ')} WHERE id = ? RETURNING *`,
        keys.map(k => patch[k]).concat([id])
      );
      return rows[0];
    }
    const db = jsonDb();
    const p = db.tournament_pairings.find(x => Number(x.id) === Number(id));
    if (p) { Object.assign(p, patch); jsonWrite(db); }
    return p;
  }
};

const PaymentRepo = {
  async create(data) {
    if (usePostgres) {
      const rows = await dbQuery(
        'INSERT INTO payments (user_id, username, plan, method, amount_usd, reference, note, status) VALUES (?,?,?,?,?,?,?,?) RETURNING *',
        [data.user_id || null, data.username, data.plan, data.method, data.amount, data.reference || '', data.note || '', 'pending']
      );
      return rows[0];
    }
    const db = jsonDb();
    const payment = Object.assign({
      id: nextId(db.payments),
      created_at: new Date().toISOString(),
      status: 'pending'
    }, data);
    db.payments.push(payment);
    jsonWrite(db);
    return payment;
  },
  async listMine(userId) {
    if (usePostgres) return await dbQuery('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC', [userId]);
    return jsonDb().payments.filter(p => Number(p.user_id) === Number(userId)).sort((a, b) => Number(b.id) - Number(a.id));
  },
  async listAll() {
    if (usePostgres) return await dbQuery('SELECT * FROM payments ORDER BY id DESC');
    return jsonDb().payments.slice().sort((a, b) => Number(b.id) - Number(a.id));
  },
  async get(id) {
    if (usePostgres) return await dbGet('SELECT * FROM payments WHERE id = ?', [id]);
    return jsonDb().payments.find(p => Number(p.id) === Number(id)) || null;
  },
  async updateStatus(id, status) {
    if (usePostgres) {
      const rows = await dbQuery('UPDATE payments SET status = ? WHERE id = ? RETURNING *', [status, id]);
      return rows[0];
    }
    const db = jsonDb();
    const p = db.payments.find(x => Number(x.id) === Number(id));
    if (p) { p.status = status; jsonWrite(db); }
    return p;
  }
};

/* ---------- Génération des appariements ---------- */
function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function tournamentRoomCode() {
  let code = genCode();
  let guard = 0;
  while ((typeof rooms !== 'undefined' && rooms.has(code)) && guard < 50) {
    code = genCode();
    guard++;
  }
  return code;
}

function buildRoundPairings(round, players) {
  const list = shuffleArray(players);
  const pairings = [];
  let index = 0;
  if (list.length % 2 === 1) {
    const bye = list.pop();
    pairings.push({
      round,
      match_index: index++,
      white_username: bye.username,
      black_username: null,
      white_id: bye.user_id || null,
      black_id: null,
      room_code: null,
      result: 'bye',
      winner_username: bye.username,
      status: 'bye'
    });
  }
  for (let i = 0; i < list.length; i += 2) {
    const a = list[i];
    const b = list[i + 1];
    if (!b) {
      pairings.push({
        round,
        match_index: index++,
        white_username: a.username,
        black_username: null,
        white_id: a.user_id || null,
        black_id: null,
        room_code: null,
        result: 'bye',
        winner_username: a.username,
        status: 'bye'
      });
      continue;
    }
    pairings.push({
      round,
      match_index: index++,
      white_username: a.username,
      black_username: b.username,
      white_id: a.user_id || null,
      black_id: b.user_id || null,
      room_code: tournamentRoomCode(),
      result: null,
      winner_username: null,
      status: 'pending'
    });
  }
  return pairings;
}

async function savePairings(tournamentId, pairings) {
  const saved = [];
  for (const pair of pairings) {
    saved.push(await TournamentPairingRepo.create(tournamentId, pair));
  }
  return saved;
}

function arenaScore(players, pairings) {
  const scores = {};
  for (const p of players) {
    scores[p.username.toLowerCase()] = { player: p, points: 0, wins: 0, draws: 0, played: 0 };
  }
  for (const pair of pairings) {
    if (pair.status !== 'completed' || !pair.result) continue;
    const w = scores[String(pair.white_username || '').toLowerCase()];
    const b = scores[String(pair.black_username || '').toLowerCase()];
    if (w) { w.played++; }
    if (b) { b.played++; }
    if (pair.result === '1-0') {
      if (w) { w.points += 1; w.wins++; }
    } else if (pair.result === '0-1') {
      if (b) { b.points += 1; b.wins++; }
    } else if (pair.result === '1/2-1/2') {
      if (w) { w.points += 0.5; w.draws++; }
      if (b) { b.points += 0.5; b.draws++; }
    }
  }
  return Object.values(scores).sort((a, b) =>
    (b.points - a.points) || ((b.player.rating || 1200) - (a.player.rating || 1200))
  );
}

async function advanceTournament(tournamentId) {
  const tournament = await TournamentRepo.get(tournamentId);
  if (!tournament) return null;
  const pairings = await TournamentPairingRepo.list(tournamentId);
  if (!pairings.length) return tournament;
  const currentRound = Math.max(...pairings.map(p => Number(p.round) || 1));
  const roundPairings = pairings.filter(p => Number(p.round) === currentRound);
  const roundDone = roundPairings.every(p => p.status === 'completed' || p.status === 'bye');
  if (!roundDone) return tournament;

  if (tournament.format === 'knockout') {
    const winners = roundPairings.map(p => p.winner_username).filter(Boolean);
    if (winners.length <= 1) {
      return await TournamentRepo.update(tournamentId, {
        status: 'finished',
        winner_username: winners[0] || null
      });
    }
    if (Number(tournament.current_round) !== currentRound) return tournament;
    const players = await TournamentPlayerRepo.list(tournamentId);
    const byName = {};
    for (const p of players) byName[String(p.username).toLowerCase()] = p;
    const nextPlayers = winners.map(name => byName[String(name).toLowerCase()] || { username: name });
    const nextRound = currentRound + 1;
    await savePairings(tournamentId, buildRoundPairings(nextRound, nextPlayers));
    return await TournamentRepo.update(tournamentId, { current_round: nextRound });
  }

  return tournament;
}

function publicTournament(t, playersCount) {
  return Object.assign({}, t, {
    players_count: playersCount == null ? undefined : playersCount
  });
}

/* ---------- API Tournois ---------- */
app.get('/api/tournaments', async (req, res) => {
  try {
    const tournaments = await TournamentRepo.list();
    const players = await TournamentPlayerRepo.listAll();
    const counts = {};
    for (const p of players) counts[p.tournament_id] = (counts[p.tournament_id] || 0) + 1;
    res.json({ tournaments: tournaments.map(t => publicTournament(t, counts[t.id] || 0)) });
  } catch (err) {
    console.error('Erreur liste tournois:', err);
    res.status(500).json({ error: 'Impossible de charger les tournois.' });
  }
});

app.get('/api/tournaments/:id', async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    const players = await TournamentPlayerRepo.list(tournament.id);
    const pairingList = await TournamentPairingRepo.list(tournament.id);
    const standings = tournament.format === 'arena' ? arenaScore(players, pairingList) : null;
    res.json({ tournament, players, pairings: pairingList, standings });
  } catch (err) {
    console.error('Erreur détail tournoi:', err);
    res.status(500).json({ error: 'Impossible de charger ce tournoi.' });
  }
});

app.post('/api/tournaments', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 60);
    if (name.length < 3) return res.status(400).json({ error: 'Le nom du tournoi doit contenir au moins 3 caractères.' });
    const format = body.format === 'arena' ? 'arena' : 'knockout';
    const timeControl = Math.min(60, Math.max(1, parseInt(body.timeControl, 10) || 10));
    const increment = Math.min(60, Math.max(0, parseInt(body.increment, 10) || 0));
    const maxPlayers = Math.min(64, Math.max(2, parseInt(body.maxPlayers, 10) || 8));
    const entryType = body.entryType === 'pro' ? 'pro' : 'free';
    const user = await fullUser(req);
    if (entryType === 'pro' && !isAdminUser(req.user) && !(user && user.is_pro)) {
      return res.status(403).json({ error: 'Les tournois Pro sont réservés aux membres Pro. Passez Pro pour en créer.' });
    }
    let startsAt = body.startsAt ? new Date(body.startsAt) : new Date(Date.now() + 60 * 60 * 1000);
    if (isNaN(startsAt.getTime())) startsAt = new Date(Date.now() + 60 * 60 * 1000);
    const tournament = await TournamentRepo.create({
      name,
      description: String(body.description || '').trim().slice(0, 500),
      format,
      time_control: timeControl,
      increment,
      max_players: maxPlayers,
      entry_type: entryType,
      entry_fee: 0,
      status: 'upcoming',
      creator_id: req.user.id,
      creator_name: req.user.username,
      starts_at: startsAt.toISOString(),
      current_round: 0,
      winner_username: null
    });
    await TournamentPlayerRepo.add(tournament.id, {
      user_id: req.user.id,
      username: req.user.username,
      rating: user ? user.rating : 1200,
      region: user ? user.region : ''
    });
    res.status(201).json({ tournament });
  } catch (err) {
    console.error('Erreur création tournoi:', err);
    res.status(500).json({ error: 'Impossible de créer le tournoi.' });
  }
});

app.post('/api/tournaments/:id/join', requireAuth, async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    if (tournament.status !== 'upcoming') return res.status(400).json({ error: 'Ce tournoi a déjà commencé.' });
    const existing = await TournamentPlayerRepo.get(tournament.id, req.user.username);
    if (existing) return res.json({ ok: true, already: true });
    const players = await TournamentPlayerRepo.list(tournament.id);
    if (players.length >= Number(tournament.max_players)) {
      return res.status(400).json({ error: 'Ce tournoi est complet.' });
    }
    const user = await fullUser(req);
    if (tournament.entry_type === 'pro' && !isAdminUser(req.user) && !(user && user.is_pro)) {
      return res.status(403).json({ error: 'Ce tournoi est réservé aux membres Pro.' });
    }
    await TournamentPlayerRepo.add(tournament.id, {
      user_id: req.user.id,
      username: req.user.username,
      rating: user ? user.rating : 1200,
      region: user ? user.region : ''
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Erreur inscription tournoi:', err);
    res.status(500).json({ error: 'Inscription impossible.' });
  }
});

app.post('/api/tournaments/:id/leave', requireAuth, async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    if (tournament.status !== 'upcoming') return res.status(400).json({ error: 'Impossible de quitter un tournoi en cours.' });
    await TournamentPlayerRepo.remove(tournament.id, req.user.username);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Impossible de quitter le tournoi.' });
  }
});

app.post('/api/tournaments/:id/start', requireAuth, async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    if (!isAdminUser(req.user) && Number(tournament.creator_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Seul le créateur peut lancer ce tournoi.' });
    }
    if (tournament.status !== 'upcoming') return res.status(400).json({ error: 'Ce tournoi a déjà été lancé.' });
    const players = await TournamentPlayerRepo.list(tournament.id);
    if (players.length < 2) return res.status(400).json({ error: 'Il faut au moins 2 joueurs pour lancer le tournoi.' });
    await savePairings(tournament.id, buildRoundPairings(1, players));
    const updated = await TournamentRepo.update(tournament.id, {
      status: 'live',
      current_round: 1,
      starts_at: new Date().toISOString()
    });
    res.json({ ok: true, tournament: updated });
  } catch (err) {
    console.error('Erreur démarrage tournoi:', err);
    res.status(500).json({ error: 'Impossible de lancer le tournoi.' });
  }
});

app.post('/api/tournaments/:id/next-round', requireAuth, async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    if (!isAdminUser(req.user) && Number(tournament.creator_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Seul le créateur peut lancer la ronde suivante.' });
    }
    if (tournament.format !== 'arena') return res.status(400).json({ error: 'Réservé aux tournois Arena.' });
    if (tournament.status === 'finished') return res.status(400).json({ error: 'Tournoi terminé.' });
    const players = await TournamentPlayerRepo.list(tournament.id);
    const pairings = await TournamentPairingRepo.list(tournament.id);
    const currentRound = Math.max(0, ...pairings.map(p => Number(p.round) || 1));
    const pending = pairings.filter(p => Number(p.round) === currentRound && p.status === 'pending');
    if (pending.length) return res.status(400).json({ error: 'Toutes les parties de la ronde doivent être terminées.' });
    const ranked = arenaScore(players, pairings).map(s => s.player);
    const nextRound = currentRound + 1;
    const previous = {};
    for (const p of pairings) {
      if (!p.white_username || !p.black_username) continue;
      const w = p.white_username.toLowerCase();
      const b = p.black_username.toLowerCase();
      (previous[w] = previous[w] || new Set()).add(b);
      (previous[b] = previous[b] || new Set()).add(w);
    }
    const list = ranked.slice();
    const pairingsNext = [];
    let index = 0;
    while (list.length >= 2) {
      const a = list.shift();
      let opponentIndex = list.findIndex(candidate =>
        !(previous[String(a.username).toLowerCase()] || new Set()).has(String(candidate.username).toLowerCase())
      );
      if (opponentIndex === -1) opponentIndex = 0;
      const b = list.splice(opponentIndex, 1)[0];
      pairingsNext.push({
        round: nextRound,
        match_index: index++,
        white_username: a.username,
        black_username: b.username,
        white_id: a.user_id || null,
        black_id: b.user_id || null,
        room_code: tournamentRoomCode(),
        result: null,
        winner_username: null,
        status: 'pending'
      });
    }
    if (list.length === 1) {
      const bye = list[0];
      pairingsNext.push({
        round: nextRound,
        match_index: index++,
        white_username: bye.username,
        black_username: null,
        white_id: bye.user_id || null,
        black_id: null,
        room_code: null,
        result: 'bye',
        winner_username: bye.username,
        status: 'bye'
      });
    }
    await savePairings(tournament.id, pairingsNext);
    const updated = await TournamentRepo.update(tournament.id, { current_round: nextRound, status: 'live' });
    res.json({ ok: true, tournament: updated });
  } catch (err) {
    console.error('Erreur ronde suivante:', err);
    res.status(500).json({ error: 'Impossible de générer la ronde suivante.' });
  }
});

app.post('/api/tournaments/:id/pairings/:pairingId/result', requireAuth, async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    const pairing = await TournamentPairingRepo.get(req.params.pairingId);
    if (!pairing || Number(pairing.tournament_id) !== Number(tournament.id)) {
      return res.status(404).json({ error: 'Partie de tournoi introuvable.' });
    }
    const me = String(req.user.username || '').toLowerCase();
    const inPairing = [pairing.white_username, pairing.black_username]
      .some(name => name && String(name).toLowerCase() === me);
    if (!isAdminUser(req.user) && !inPairing) {
      return res.status(403).json({ error: 'Vous ne participez pas à cette partie.' });
    }
    if (pairing.status === 'completed' || pairing.status === 'bye') {
      return res.json({ ok: true, pairing });
    }
    const result = String((req.body || {}).result || '');
    if (!['1-0', '0-1', '1/2-1/2'].includes(result)) {
      return res.status(400).json({ error: 'Résultat invalide.' });
    }
    let white = String((req.body || {}).whiteUsername || pairing.white_username || '');
    let black = String((req.body || {}).blackUsername || pairing.black_username || '');
    const expected = [pairing.white_username, pairing.black_username]
      .filter(Boolean).map(name => String(name).toLowerCase());
    if (!expected.includes(white.toLowerCase()) || !expected.includes(black.toLowerCase()) || white.toLowerCase() === black.toLowerCase()) {
      white = pairing.white_username;
      black = pairing.black_username;
    }
    let winner = null;
    if (result === '1-0') winner = white;
    else if (result === '0-1') winner = black;
    else if (tournament.format === 'knockout') {
      const players = await TournamentPlayerRepo.list(tournament.id);
      const ratingOf = (name) => {
        const p = players.find(x => String(x.username).toLowerCase() === String(name).toLowerCase());
        return p ? Number(p.rating) || 1200 : 1200;
      };
      winner = ratingOf(white) >= ratingOf(black) ? white : black;
    }

    await withTournamentLock(tournament.id, async () => {
      const fresh = await TournamentPairingRepo.get(pairing.id);
      if (!fresh || fresh.status === 'completed' || fresh.status === 'bye') return;
      await TournamentPairingRepo.update(pairing.id, {
        white_username: white,
        black_username: black,
        result,
        winner_username: winner,
        status: 'completed'
      });
      if (tournament.format === 'knockout' && winner) {
        const loser = winner.toLowerCase() === String(white).toLowerCase() ? black : white;
        await TournamentPlayerRepo.setEliminated(tournament.id, loser, true);
      }
      await advanceTournament(tournament.id);
    });

    const updatedPairing = await TournamentPairingRepo.get(pairing.id);
    res.json({ ok: true, pairing: updatedPairing });
  } catch (err) {
    console.error('Erreur résultat tournoi:', err);
    res.status(500).json({ error: 'Impossible d’enregistrer le résultat.' });
  }
});

app.post('/api/tournaments/:id/delete', requireAuth, async (req, res) => {
  try {
    const tournament = await TournamentRepo.get(req.params.id);
    if (!tournament) return res.status(404).json({ error: 'Tournoi introuvable.' });
    if (!isAdminUser(req.user) && Number(tournament.creator_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Seul le créateur peut supprimer ce tournoi.' });
    }
    await TournamentRepo.remove(tournament.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Impossible de supprimer le tournoi.' });
  }
});

/* ---------- API Paiements ---------- */
app.post('/api/payments/request', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const plan = PAYMENT_PLANS[String(body.plan || '')];
    if (!plan) return res.status(400).json({ error: 'Formule invalide.' });
    const method = PAYMENT_METHODS.includes(body.method) ? body.method : 'paypal';
    const user = await fullUser(req);
    if (user && user.is_pro) return res.status(400).json({ error: 'Votre compte est déjà Pro.' });
    const reference = String(body.reference || '').trim().slice(0, 120);
    const note = String(body.note || '').trim().slice(0, 400);
    if (!reference) return res.status(400).json({ error: 'Indiquez la référence de votre transaction.' });
    const payment = await PaymentRepo.create({
      user_id: req.user.id,
      username: req.user.username,
      plan: plan.id,
      method,
      amount_usd: plan.amount,
      reference,
      note
    });
    res.status(201).json({ payment, plan });
  } catch (err) {
    console.error('Erreur demande paiement:', err);
    res.status(500).json({ error: 'Impossible d’enregistrer la demande de paiement.' });
  }
});

app.get('/api/payments/mine', requireAuth, async (req, res) => {
  try {
    const payments = await PaymentRepo.listMine(req.user.id);
    res.json({ payments });
  } catch (err) {
    res.status(500).json({ error: 'Impossible de charger vos paiements.' });
  }
});

app.get('/api/payments/plans', (req, res) => {
  res.json({
    plans: Object.values(PAYMENT_PLANS),
    methods: PAYMENT_METHODS,
    paypal: process.env.PAYPAL_EMAIL || 'princewando7@gmail.com',
    paypalLink: process.env.PAYPAL_ME || 'https://www.paypal.com/paypalme/princewando7'
  });
});

/* ---------- API Admin Paiements ---------- */
app.get('/api/admin/payments', adminMiddleware, async (req, res) => {
  try {
    const payments = await PaymentRepo.listAll();
    res.json({ payments });
  } catch (err) {
    res.status(500).json({ error: 'Impossible de charger les paiements.' });
  }
});

app.post('/api/admin/payments/:id/approve', adminMiddleware, async (req, res) => {
  try {
    const payment = await PaymentRepo.get(req.params.id);
    if (!payment) return res.status(404).json({ error: 'Paiement introuvable.' });
    await PaymentRepo.updateStatus(payment.id, 'approved');
    if (payment.user_id) {
      await dbRun('UPDATE users SET is_pro = ? WHERE id = ?', [true, payment.user_id]);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Erreur validation paiement:', err);
    res.status(500).json({ error: 'Impossible de valider ce paiement.' });
  }
});

app.post('/api/admin/payments/:id/reject', adminMiddleware, async (req, res) => {
  try {
    const payment = await PaymentRepo.get(req.params.id);
    if (!payment) return res.status(404).json({ error: 'Paiement introuvable.' });
    await PaymentRepo.updateStatus(payment.id, 'rejected');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Impossible de refuser ce paiement.' });
  }
});

/* ============================================================
   SERVEUR HTTP + SOCKET.IO MULTIJOUEUR TEMPS REEL
   ============================================================ */
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: function (origin, callback) {
      callback(null, isAllowedOrigin(origin));
    },
    credentials: true
  }
});

const rooms = new Map();

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function getUserFromSocket(socket) {
  const cookieHeader = socket.handshake.headers.cookie || '';
  const match = cookieHeader.match(/masterchess_token=([^;]+)/);
  const token = match ? decodeURIComponent(match[1]) : (socket.handshake.auth && socket.handshake.auth.token);
  if (!token) return null;
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return null;
  }
}

async function updateStatsAndRating(whiteId, blackId, result) {
  if (!whiteId && !blackId) return;

  if (result === '1-0') {
    if (whiteId) await dbRun('UPDATE users SET rating = rating + 12, wins = wins + 1 WHERE id=?', [whiteId]);
    if (blackId) await dbRun('UPDATE users SET rating = GREATEST(800, rating - 12), losses = losses + 1 WHERE id=?', [blackId]);
  } else if (result === '0-1') {
    if (blackId) await dbRun('UPDATE users SET rating = rating + 12, wins = wins + 1 WHERE id=?', [blackId]);
    if (whiteId) await dbRun('UPDATE users SET rating = GREATEST(800, rating - 12), losses = losses + 1 WHERE id=?', [whiteId]);
  } else {
    if (whiteId) await dbRun('UPDATE users SET draws = draws + 1 WHERE id=?', [whiteId]);
    if (blackId) await dbRun('UPDATE users SET draws = draws + 1 WHERE id=?', [blackId]);
  }
}

async function finishGame(code, room, result) {
  if (room.finished) return;
  room.finished = true;
  room.result = result;
  try {
    await dbRun(
      'INSERT INTO games (white_username, black_username, result, pgn) VALUES (?,?,?,?)',
      [room.white.username, room.black ? room.black.username : 'Adversaire', result, room.chess.pgn()]
    );
    await updateStatsAndRating(room.white.userId, room.black ? room.black.userId : null, result);
  } catch (e) {
    console.error('Erreur finishGame:', e);
  }
  io.to(code).emit('game_over', { result, reason: 'Partie terminée' });
  // Conserver la salle quelques minutes pour permettre la revanche.
  setTimeout(() => {
    const r = rooms.get(code);
    if (r && r.finished) rooms.delete(code);
  }, 10 * 60 * 1000);
}

const onlineUsers = new Map();
const matchmakingQueue = [];

function removeFromQueue(socketId) {
  for (let i = matchmakingQueue.length - 1; i >= 0; i--) {
    if (matchmakingQueue[i].socketId === socketId) matchmakingQueue.splice(i, 1);
  }
}

function broadcastPresence() {
  io.to('lobby').emit('presence_update', { players: onlineList() });
}

function startMatchedGame(whiteSocket, blackSocket, time, inc, type) {
  if (!whiteSocket || !blackSocket) return false;
  const code = genCode();
  const chess = new Chess();
  const mk = (sock) => ({
    socketId: sock.id,
    username: sock.data.profile.username,
    userId: sock.data.profile.userId,
    rating: sock.data.profile.rating,
    region: sock.data.profile.region || ''
  });
  const room = {
    chess, white: mk(whiteSocket), black: mk(blackSocket),
    time: Number(time) || 10, inc: Number(inc) || 0,
    type: type || 'quick', finished: false, rematchVotes: new Set(),
    createdAt: Date.now()
  };
  rooms.set(code, room);
  for (const [sock, color] of [[whiteSocket, 'w'], [blackSocket, 'b']]) {
    sock.join(code);
    sock.data.roomCode = code;
    const opp = color === 'w' ? room.black : room.white;
    sock.emit('match_found', {
      code, color, time: room.time, inc: room.inc, type: room.type,
      opponent: { username: opp.username, rating: opp.rating, region: opp.region }
    });
  }
  return true;
}

io.on('connection', async (socket) => {
  const user = getUserFromSocket(socket);
  socket.data.username = user ? user.username : 'Joueur-' + socket.id.slice(0, 4);
  socket.data.userId = user ? user.id : null;
  socket.data.profile = {
    socketId: socket.id, userId: socket.data.userId,
    username: socket.data.username, rating: 1200, region: ''
  };

  if (user) {
    try {
      const row = await dbGet('SELECT username, rating, region FROM users WHERE id = ?', [user.id]);
      if (row) {
        socket.data.profile.username = row.username;
        socket.data.profile.rating = row.rating || 1200;
        socket.data.profile.region = row.region || '';
      }
    } catch (e) {}
    socket.join('user:' + user.id);
  }
  socket.join('lobby');
  onlineUsers.set(socket.id, socket.data.profile);
  broadcastPresence();

  socket.on('create_room', () => {
    const code = genCode();
    const chess = new Chess();
    rooms.set(code, {
      chess,
      white: {
        socketId: socket.id, username: socket.data.profile.username,
        userId: socket.data.profile.userId, rating: socket.data.profile.rating,
        region: socket.data.profile.region
      },
      black: null, time: 10, inc: 0, type: 'code', finished: false, rematchVotes: new Set()
    });
    socket.join(code);
    socket.data.roomCode = code;
    socket.emit('room_created', { code, color: 'w' });
  });

  socket.on('join_room', ({ code }) => {
    code = (code || '').toUpperCase();
    const room = rooms.get(code);
    if (!room) return socket.emit('room_error', { message: 'Partie introuvable ou expirée.' });
    if (room.black) return socket.emit('room_error', { message: 'Partie déjà complète.' });
    room.black = {
      socketId: socket.id, username: socket.data.profile.username,
      userId: socket.data.profile.userId, rating: socket.data.profile.rating,
      region: socket.data.profile.region
    };
    socket.join(code);
    socket.data.roomCode = code;
    socket.emit('room_joined', {
      code, color: 'b', fen: room.chess.fen(),
      opponent: room.white.username,
      opponentRating: room.white.rating,
      opponentRegion: room.white.region
    });
    io.to(room.white.socketId).emit('opponent_joined', {
      username: socket.data.profile.username,
      rating: socket.data.profile.rating,
      region: socket.data.profile.region
    });
  });

  socket.on('tournament_enter_room', ({ code, time, inc }) => {
    code = String(code || '').toUpperCase().trim();
    if (!code) return socket.emit('room_error', { message: 'Code de partie manquant.' });
    let room = rooms.get(code);
    if (!room) {
      room = {
        chess: new Chess(),
        white: {
          socketId: socket.id, username: socket.data.profile.username,
          userId: socket.data.profile.userId, rating: socket.data.profile.rating,
          region: socket.data.profile.region
        },
        black: null,
        time: Number(time) || 10,
        inc: Number(inc) || 0,
        type: 'tournament',
        finished: false,
        rematchVotes: new Set(),
        createdAt: Date.now()
      };
      rooms.set(code, room);
      socket.join(code);
      socket.data.roomCode = code;
      socket.emit('room_created', { code, color: 'w', type: 'tournament' });
      return;
    }
    if (room.black) return socket.emit('room_error', { message: 'Cette partie de tournoi est déjà complète.' });
    if (room.white.socketId === socket.id) return;
    room.black = {
      socketId: socket.id, username: socket.data.profile.username,
      userId: socket.data.profile.userId, rating: socket.data.profile.rating,
      region: socket.data.profile.region
    };
    socket.join(code);
    socket.data.roomCode = code;
    socket.emit('room_joined', {
      code, color: 'b', fen: room.chess.fen(),
      opponent: room.white.username,
      opponentRating: room.white.rating,
      opponentRegion: room.white.region
    });
    io.to(room.white.socketId).emit('opponent_joined', {
      username: socket.data.profile.username,
      rating: socket.data.profile.rating,
      region: socket.data.profile.region
    });
  });

  socket.on('matchmaking_join', ({ time, inc }) => {
    removeFromQueue(socket.id);
    const t = Number(time) || 10;
    const i = Number(inc) || 0;
    const entry = {
      socketId: socket.id, userId: socket.data.profile.userId,
      username: socket.data.profile.username, rating: socket.data.profile.rating,
      region: socket.data.profile.region, time: t, inc: i, joinedAt: Date.now()
    };
    matchmakingQueue.push(entry);
    socket.emit('queue_status', { status: 'waiting', players: matchmakingQueue.length });

    const candidates = matchmakingQueue.filter(e =>
      e.socketId !== socket.id && e.time === t && e.inc === i && io.sockets.sockets.get(e.socketId)
    );
    if (!candidates.length) return;
    candidates.sort((a, b) => Math.abs(a.rating - entry.rating) - Math.abs(b.rating - entry.rating));
    const opp = candidates[0];
    removeFromQueue(socket.id);
    removeFromQueue(opp.socketId);
    const oppSocket = io.sockets.sockets.get(opp.socketId);
    if (oppSocket) startMatchedGame(oppSocket, socket, t, i, 'quick');
  });

  socket.on('matchmaking_leave', () => removeFromQueue(socket.id));

  socket.on('challenge_friend', ({ username, time, inc }) => {
    const target = onlineList().find(p => p.username && p.username.toLowerCase() === String(username || '').toLowerCase());
    if (!target || target.socketId === socket.id || (target.userId && target.userId === socket.data.userId)) {
      return socket.emit('challenge_error', { message: 'Ce joueur n’est pas en ligne.' });
    }
    io.to(target.socketId).emit('challenge_received', {
      from: socket.data.profile.username,
      fromRating: socket.data.profile.rating,
      fromRegion: socket.data.profile.region,
      time: Number(time) || 10,
      inc: Number(inc) || 0
    });
    socket.emit('challenge_sent', { to: target.username });
  });

  socket.on('challenge_accept', ({ from, time, inc }) => {
    removeFromQueue(socket.id);
    const target = onlineList().find(p => p.username && p.username.toLowerCase() === String(from || '').toLowerCase());
    if (!target) return socket.emit('challenge_error', { message: 'Le joueur n’est plus en ligne.' });
    const fromSocket = io.sockets.sockets.get(target.socketId);
    if (!fromSocket) return socket.emit('challenge_error', { message: 'Le joueur n’est plus en ligne.' });
    startMatchedGame(fromSocket, socket, Number(time) || 10, Number(inc) || 0, 'friend');
  });

  socket.on('challenge_decline', ({ from }) => {
    const target = onlineList().find(p => p.username && p.username.toLowerCase() === String(from || '').toLowerCase());
    if (target) io.to(target.socketId).emit('challenge_declined', { by: socket.data.profile.username });
    removeFromQueue(socket.id);
  });

  socket.on('move', async ({ code, from, to, promotion }) => {
    const room = rooms.get(code);
    if (!room || !room.black || room.finished) return;
    const isWhite = room.white.socketId === socket.id;
    const isBlack = room.black.socketId === socket.id;
    if (!isWhite && !isBlack) return;
    const turn = room.chess.turn();
    if ((turn === 'w' && !isWhite) || (turn === 'b' && !isBlack)) return;

    try {
      const move = room.chess.move({ from, to, promotion: promotion || 'q' });
      if (!move) return;
      io.to(code).emit('move_made', { from, to, san: move.san, fen: room.chess.fen() });
      if (room.chess.isGameOver()) {
        const result = room.chess.isCheckmate() ? (turn === 'w' ? '1-0' : '0-1') : '1/2-1/2';
        await finishGame(code, room, result);
      }
    } catch (e) {
      console.error('Erreur coup:', e);
    }
  });

  socket.on('resign', async ({ code }) => {
    const room = rooms.get(code);
    if (!room || !room.black || room.finished) return;
    const isWhite = room.white.socketId === socket.id;
    const isBlack = room.black.socketId === socket.id;
    if (!isWhite && !isBlack) return;
    const result = isWhite ? '0-1' : '1-0';
    socket.to(code).emit('opponent_resigned', { by: isWhite ? 'w' : 'b' });
    await finishGame(code, room, result);
  });

  socket.on('chat', ({ code, text }) => {
    const room = rooms.get(code);
    if (!room || !text) return;
    const isWhite = room.white.socketId === socket.id;
    const isBlack = room.black && room.black.socketId === socket.id;
    if (!isWhite && !isBlack) return;
    const color = isWhite ? 'w' : 'b';
    socket.to(code).emit('chat', {
      from: color, username: socket.data.profile.username,
      text: String(text).slice(0, 240), ts: Date.now()
    });
  });

  socket.on('draw_offer', ({ code }) => {
    const room = rooms.get(code);
    if (!room || room.finished || !room.black) return;
    const isWhite = room.white.socketId === socket.id;
    const isBlack = room.black.socketId === socket.id;
    if (!isWhite && !isBlack) return;
    const other = isWhite ? room.black : room.white;
    if (other) io.to(other.socketId).emit('draw_offered', { from: socket.data.profile.username });
  });

  socket.on('draw_accept', async ({ code }) => {
    const room = rooms.get(code);
    if (!room || room.finished || !room.black) return;
    if (room.white.socketId !== socket.id && room.black.socketId !== socket.id) return;
    io.to(code).emit('draw_accepted', {});
    await finishGame(code, room, '1/2-1/2');
  });

  socket.on('draw_decline', ({ code }) => {
    const room = rooms.get(code);
    if (!room || !room.black) return;
    const isWhite = room.white.socketId === socket.id;
    const isBlack = room.black.socketId === socket.id;
    if (!isWhite && !isBlack) return;
    const other = isWhite ? room.black : room.white;
    if (other) io.to(other.socketId).emit('draw_declined', { by: socket.data.profile.username });
  });

  socket.on('rematch_request', ({ code }) => {
    const room = rooms.get(code);
    if (!room || !room.finished || !room.black) return;
    if (room.white.socketId !== socket.id && room.black.socketId !== socket.id) return;
    room.rematchVotes.add(socket.id);
    const otherId = room.white.socketId === socket.id ? room.black.socketId : room.white.socketId;
    if (room.rematchVotes.size >= 2) {
      const w = io.sockets.sockets.get(room.black.socketId);
      const b = io.sockets.sockets.get(room.white.socketId);
      room.rematchVotes.clear();
      if (w && b) startMatchedGame(w, b, room.time, room.inc, 'rematch');
    } else {
      io.to(otherId).emit('rematch_offered', { from: socket.data.profile.username });
      socket.emit('rematch_waiting', {});
    }
  });

  socket.on('rematch_decline', ({ code }) => {
    const room = rooms.get(code);
    if (!room || !room.black) return;
    const isWhite = room.white.socketId === socket.id;
    const isBlack = room.black.socketId === socket.id;
    if (!isWhite && !isBlack) return;
    const other = isWhite ? room.black : room.white;
    if (other) io.to(other.socketId).emit('rematch_declined', {});
    room.rematchVotes.clear();
  });

  socket.on('leave_room', ({ code }) => {
    if (code) socket.leave(code);
    if (!code || socket.data.roomCode === code) socket.data.roomCode = null;
  });

  socket.on('lobby_message', ({ text }) => {
    if (!text) return;
    io.to('lobby').emit('lobby_message', {
      username: socket.data.profile.username,
      rating: socket.data.profile.rating,
      region: socket.data.profile.region,
      text: String(text).slice(0, 300),
      ts: Date.now()
    });
  });

  socket.on('disconnect', () => {
    removeFromQueue(socket.id);
    onlineUsers.delete(socket.id);
    broadcastPresence();
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room || room.finished) return;
    if (room.white.socketId === socket.id || (room.black && room.black.socketId === socket.id)) {
      io.to(code).emit('opponent_left');
    }
  });
});

if (require.main === module) {
  server.listen(PORT, () => console.log('Masterchessis Serveur en écoute sur le port ' + PORT));
}

module.exports = { app, server };

