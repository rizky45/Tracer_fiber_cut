'use strict';

require('dotenv').config();
const express = require('express');
const pool = require('./config/database');
const {
  calculatePolylineLengthKm,
  findAutoConnectedPaths,
  getFiberColorInfo,
  haversineKm,
  splitPolylineAtNode,
  traceOtdrCutAlongChain,
} = require('./services/geoService');
const { sendTelegramMessage } = require('./services/telegramService');
const {
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  safeCompareString,
  generateSessionToken,
  hashSessionToken,
  extractAuthToken,
  setSessionCookie,
  clearSessionCookie,
  verifyCsrfForCookieMutation,
  verifyToken,
} = require('./middleware/auth');

const PORT = Number(process.env.PORT || 3001);
const ENV_ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
const ENV_ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();

const ALLOWED_NODE_TYPES = new Set(['DC', 'OLT', 'ODC', 'JB', 'SHELTER', 'CABANG']);
const ALLOWED_SEG_STATUS = new Set(['active', 'warning', 'cut', 'maintenance']);
const ALLOWED_CORE_STATUS = new Set(['active', 'spare', 'cut', 'reserved', 'damaged']);
const ALLOWED_INCIDENT_STATUS = new Set(['open', 'dispatch', 'splicing', 'resolved']);
const ALLOWED_SPLICE_STATUS = new Set(['spliced', 'passthrough', 'drop', 'cut', 'spare']);

function mapSpliceRow(r) {
  return {
    id: String(r.id),
    nodeId: String(r.node_id),
    segmentAId: String(r.segment_a_id),
    coreANumber: Number(r.core_a_number),
    segmentBId: String(r.segment_b_id),
    coreBNumber: Number(r.core_b_number),
    trayNumber: Number(r.tray_number || 1),
    status: r.status,
    lossDb: r.loss_db === null || r.loss_db === undefined ? null : Number(r.loss_db),
    notes: r.notes || '',
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : '',
  };
}

function mapOtbRow(r) {
  return {
    id: String(r.id),
    nodeId: String(r.node_id),
    code: r.otb_code,
    name: r.name,
    rackLocation: r.rack_location || '',
    portCapacity: Number(r.port_capacity || 24),
    linkedSegmentId: r.linked_segment_id ? String(r.linked_segment_id) : null,
    notes: r.notes || '',
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : '',
  };
}

function segmentColor(cableType, status) {
  if (status === 'cut') return '#dc2626';
  if (status === 'warning') return '#d97706';
  if (status === 'maintenance') return '#64748b';
  if (cableType === 'Feeder') return '#0f766e';
  if (cableType === 'Backbone') return '#0284c7';
  return '#2563eb';
}

function mapNodeRow(r) {
  return {
    id: String(r.id),
    code: r.node_code,
    name: r.name,
    type: r.node_type,
    lat: Number(r.latitude),
    lng: Number(r.longitude),
    address: r.address || '',
    description: r.description || '',
    canBeOtdrOrigin: Boolean(r.can_be_otdr_origin),
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
  };
}

function mapUserRow(r) {
  return {
    id: String(r.id),
    username: r.username,
    fullName: r.full_name,
    role: r.role,
    isActive: Boolean(r.is_active),
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
  };
}

async function loadAllNetworkData() {
  const [nodeRows] = await pool.query('SELECT * FROM network_nodes ORDER BY id ASC');
  const [segRows] = await pool.query('SELECT * FROM cable_segments ORDER BY id ASC');
  const [coordRows] = await pool.query(
    'SELECT segment_id, latitude, longitude FROM segment_coordinates ORDER BY segment_id ASC, seq_order ASC'
  );
  const [routeRows] = await pool.query('SELECT * FROM backbone_routes ORDER BY id ASC');
  const [rsRows] = await pool.query(
    'SELECT route_id, segment_id FROM route_segments ORDER BY route_id ASC, seq_order ASC'
  );

  const coordMap = new Map();
  for (const c of coordRows) {
    const key = String(c.segment_id);
    if (!coordMap.has(key)) coordMap.set(key, []);
    coordMap.get(key).push({ lat: Number(c.latitude), lng: Number(c.longitude) });
  }

  const nodes = nodeRows.map(mapNodeRow);
  const segments = segRows.map((s) => ({
    id: String(s.id),
    code: s.segment_code,
    name: s.name,
    fromNodeId: String(s.from_node_id),
    toNodeId: String(s.to_node_id),
    points: coordMap.get(String(s.id)) || [],
    lengthKm: Number(s.total_length_km),
    slackKm: Number(s.slack_km),
    cableCapacity: Number(s.cable_capacity),
    cableType: s.cable_type,
    installationType: s.installation_type,
    status: s.status,
    color: segmentColor(s.cable_type, s.status),
    notes: s.notes || '',
    createdAt: s.created_at ? new Date(s.created_at).toISOString() : '',
  }));

  const segMap = new Map(segments.map((s) => [s.id, s]));
  const rsMap = new Map();
  for (const rs of rsRows) {
    const key = String(rs.route_id);
    if (!rsMap.has(key)) rsMap.set(key, []);
    rsMap.get(key).push(String(rs.segment_id));
  }

  const routes = routeRows.map((r) => {
    const segIds = rsMap.get(String(r.id)) || [];
    const seen = new Set();
    let total = 0;
    for (const sid of segIds) {
      if (seen.has(sid)) continue;
      seen.add(sid);
      const seg = segMap.get(sid);
      if (seg) total += seg.lengthKm;
    }
    return {
      id: String(r.id),
      code: r.route_code,
      name: r.name,
      originNodeId: String(r.origin_node_id),
      destinationNodeId: String(r.destination_node_id),
      segmentIds: segIds,
      totalLengthKm: Number(total.toFixed(4)),
      description: r.description || '',
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
    };
  });

  return { nodes, segments, routes };
}

async function getTelegramConfigInternal() {
  const [rows] = await pool.query('SELECT * FROM telegram_settings WHERE id = 1 LIMIT 1');
  const row = rows[0] || {};
  return {
    botToken: (row.bot_token_enc || process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (row.chat_id || process.env.TELEGRAM_CHAT_ID || '').trim(),
    autoAlertOnCut: row.auto_alert_cut !== undefined ? Boolean(row.auto_alert_cut) : true,
    autoAlertOnResolve: row.auto_alert_resolve !== undefined ? Boolean(row.auto_alert_resolve) : true,
    lastSentAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

function maskTelegramConfig(cfg) {
  const masked =
    cfg.chatId.length > 4
      ? `${cfg.chatId.slice(0, 2)}••••${cfg.chatId.slice(-2)}`
      : cfg.chatId
      ? '••••'
      : '';
  return {
    configured: Boolean(cfg.botToken && cfg.chatId),
    chatIdMasked: masked,
    botTokenSet: Boolean(cfg.botToken),
    autoAlertOnCut: cfg.autoAlertOnCut,
    autoAlertOnResolve: cfg.autoAlertOnResolve,
    lastSentAt: cfg.lastSentAt,
  };
}

async function insertSegmentCoordinates(conn, segmentId, points) {
  let cumulative = 0;
  for (let i = 0; i < points.length; i += 1) {
    if (i > 0) {
      cumulative += haversineKm(points[i - 1], points[i]);
    }
    await conn.execute(
      `INSERT INTO segment_coordinates (segment_id, seq_order, latitude, longitude, distance_from_start_km)
       VALUES (?, ?, ?, ?, ?)`,
      [segmentId, i + 1, Number(points[i].lat.toFixed(7)), Number(points[i].lng.toFixed(7)), Number(cumulative.toFixed(4))]
    );
  }
}

async function seedCoresForSegment(conn, segmentId, capacity) {
  for (let i = 1; i <= capacity; i += 1) {
    const info = getFiberColorInfo(i);
    await conn.execute(
      `INSERT INTO fiber_cores (segment_id, core_number, tube_number, tube_color, core_color, status, destination_note)
       VALUES (?, ?, ?, ?, ?, 'spare', 'Idle / Baru dibuat')`,
      [segmentId, i, info.tubeNumber, info.tubeColor, info.coreColor]
    );
  }
}

const app = express();
app.use(express.json({ limit: '12mb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Helper wrapper to keep async Express 4 routes clean
const wrap = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

async function ensureSessionsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_sessions (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      token_hash CHAR(64) NOT NULL UNIQUE,
      user_id INT UNSIGNED NULL,
      username VARCHAR(50) NOT NULL,
      full_name VARCHAR(100) NOT NULL,
      role ENUM('admin', 'teknis') NOT NULL,
      expires_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_sessions_user (user_id),
      INDEX idx_sessions_expires (expires_at)
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS core_splices (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      node_id INT UNSIGNED NOT NULL,
      segment_a_id INT UNSIGNED NOT NULL,
      core_a_number SMALLINT UNSIGNED NOT NULL,
      segment_b_id INT UNSIGNED NOT NULL,
      core_b_number SMALLINT UNSIGNED NOT NULL,
      tray_number TINYINT UNSIGNED NOT NULL DEFAULT 1,
      status ENUM('spliced', 'passthrough', 'drop', 'cut', 'spare') NOT NULL DEFAULT 'spliced',
      loss_db DECIMAL(6, 2) NULL,
      notes VARCHAR(255) NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_splice_node (node_id),
      INDEX idx_splice_seg_a (segment_a_id, core_a_number),
      INDEX idx_splice_seg_b (segment_b_id, core_b_number),
      CONSTRAINT fk_splice_node FOREIGN KEY (node_id) REFERENCES network_nodes(id) ON DELETE CASCADE,
      CONSTRAINT fk_splice_seg_a FOREIGN KEY (segment_a_id) REFERENCES cable_segments(id) ON DELETE CASCADE,
      CONSTRAINT fk_splice_seg_b FOREIGN KEY (segment_b_id) REFERENCES cable_segments(id) ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS dc_otbs (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      node_id INT UNSIGNED NOT NULL,
      otb_code VARCHAR(40) NOT NULL,
      name VARCHAR(120) NOT NULL,
      rack_location VARCHAR(80) NULL,
      port_capacity SMALLINT UNSIGNED NOT NULL DEFAULT 24,
      linked_segment_id INT UNSIGNED NULL,
      notes VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_node_otb_code (node_id, otb_code),
      INDEX idx_otb_node (node_id),
      INDEX idx_otb_segment (linked_segment_id),
      CONSTRAINT fk_otb_node FOREIGN KEY (node_id) REFERENCES network_nodes(id) ON DELETE CASCADE,
      CONSTRAINT fk_otb_segment FOREIGN KEY (linked_segment_id) REFERENCES cable_segments(id) ON DELETE SET NULL
    ) ENGINE=InnoDB
  `);
}

async function createDbSession(req, res, { userId, username, fullName, role }) {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const numericUserId = typeof userId === 'number' || /^\d+$/.test(String(userId)) ? Number(userId) : null;
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  // Bersihkan sesi yang sudah kedaluwarsa secara berkala
  await pool.query('DELETE FROM user_sessions WHERE expires_at < NOW()').catch(() => {});

  await pool.execute(
    `INSERT INTO user_sessions (token_hash, user_id, username, full_name, role, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tokenHash, numericUserId, username, fullName, role, expiresAt]
  );

  setSessionCookie(req, res, rawToken);
  return rawToken;
}

async function resolveRequestSession(req) {
  const { token, source } = extractAuthToken(req);
  if (!token) return { session: null, source: null };

  const tokenHash = hashSessionToken(token);
  const [rows] = await pool.execute(
    `SELECT s.*, u.is_active AS user_is_active, u.role AS user_role, u.full_name AS user_full_name
     FROM user_sessions s
     LEFT JOIN users u ON s.user_id = u.id
     WHERE s.token_hash = ? AND s.expires_at > NOW()
     LIMIT 1`,
    [tokenHash]
  );
  const row = rows[0];
  if (row) {
    if (row.user_id !== null && !row.user_is_active) {
      await pool.execute('DELETE FROM user_sessions WHERE id = ?', [row.id]).catch(() => {});
      return { session: null, source };
    }
    // Perbarui last_seen_at maksimal setiap 5 menit agar ramah SD card RPi3
    const lastSeenMs = row.last_seen_at ? new Date(row.last_seen_at).getTime() : 0;
    if (Date.now() - lastSeenMs > 5 * 60 * 1000) {
      pool.execute('UPDATE user_sessions SET last_seen_at = NOW() WHERE id = ?', [row.id]).catch(() => {});
    }
    return {
      source,
      session: {
        userId: row.user_id !== null ? String(row.user_id) : 'env-admin',
        sub: row.username,
        fullName: row.user_id !== null && row.user_full_name ? row.user_full_name : row.full_name,
        role: row.user_id !== null && row.user_role ? row.user_role : row.role,
      },
    };
  }

  // Fallback Bearer HMAC token (kompatibilitas mobile API lama)
  if (source === 'bearer') {
    const legacy = verifyToken(token);
    if (legacy) return { session: legacy, source };
  }

  return { session: null, source };
}

function requireAuth(req, res, next) {
  resolveRequestSession(req)
    .then(({ session, source }) => {
      if (!session) {
        res.status(401).json({ error: 'Sesi login tidak valid atau telah berakhir. Silakan login kembali.' });
        return;
      }
      if (source === 'cookie' && !verifyCsrfForCookieMutation(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid (proteksi CSRF).' });
        return;
      }
      req.authUser = session;
      next();
    })
    .catch(next);
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (!req.authUser || req.authUser.role !== 'admin') {
      res.status(403).json({ error: 'Akses ditolak. Menu ini hanya untuk akun Administrator.' });
      return;
    }
    next();
  });
}

// --- HEALTH ---
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'tracer_fiber_cut', runtime: process.version, timestamp: new Date().toISOString() });
});

// --- AUTH ---
app.get('/api/auth/status', wrap(async (req, res) => {
  const [adminRows] = await pool.query(
    "SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1"
  );
  const requiresSetup = !ENV_ADMIN_PASSWORD && adminRows.length === 0;
  const { session } = await resolveRequestSession(req);
  res.json({
    requiresSetup,
    authenticated: Boolean(session),
    username: session ? session.sub : null,
    fullName: session ? session.fullName : null,
    role: session ? session.role : null,
    envPasswordActive: Boolean(ENV_ADMIN_PASSWORD),
  });
}));

app.post('/api/auth/setup', wrap(async (req, res) => {
  const [adminRows] = await pool.query(
    "SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1"
  );
  if (ENV_ADMIN_PASSWORD || adminRows.length > 0) {
    res.status(409).json({ error: 'Akun admin sudah dikonfigurasi. Silakan login.' });
    return;
  }
  const username = String(req.body && req.body.username ? req.body.username : 'admin').trim().toLowerCase();
  const fullName = String(req.body && req.body.fullName ? req.body.fullName : 'Administrator Utama').trim();
  const password = String(req.body && req.body.password ? req.body.password : '');

  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'Username harus 3–40 karakter (huruf kecil, angka, titik, atau underscore).' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password admin minimal 6 karakter.' });
    return;
  }

  const hash = hashPassword(password);
  const [result] = await pool.execute(
    `INSERT INTO users (username, full_name, password_hash, role, is_active, last_login_at)
     VALUES (?, ?, ?, 'admin', 1, NOW())`,
    [username, fullName || username, hash]
  );

  const token = await createDbSession(req, res, {
    userId: result.insertId,
    username,
    fullName: fullName || username,
    role: 'admin',
  });
  res.status(201).json({ token, username, fullName: fullName || username, role: 'admin' });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const username = String(req.body && req.body.username ? req.body.username : '').trim().toLowerCase();
  const password = String(req.body && req.body.password ? req.body.password : '');

  if (ENV_ADMIN_PASSWORD && safeCompareString(username, ENV_ADMIN_USERNAME)) {
    if (!safeCompareString(password, ENV_ADMIN_PASSWORD)) {
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }
    const token = await createDbSession(req, res, {
      userId: null,
      username: ENV_ADMIN_USERNAME,
      fullName: 'Administrator Utama',
      role: 'admin',
    });
    res.json({ token, username: ENV_ADMIN_USERNAME, fullName: 'Administrator Utama', role: 'admin' });
    return;
  }

  const [rows] = await pool.execute('SELECT * FROM users WHERE username = ? LIMIT 1', [username]);
  const user = rows[0];
  if (!user) {
    res.status(401).json({ error: 'Username atau password salah.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Akun ini sedang dinonaktifkan oleh administrator.' });
    return;
  }
  if (!verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Username atau password salah.' });
    return;
  }

  await pool.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);
  const token = await createDbSession(req, res, {
    userId: user.id,
    username: user.username,
    fullName: user.full_name,
    role: user.role,
  });
  res.json({ token, username: user.username, fullName: user.full_name, role: user.role });
}));

app.post('/api/auth/logout', wrap(async (req, res) => {
  const { token, source } = extractAuthToken(req);
  if (source === 'cookie' && !verifyCsrfForCookieMutation(req)) {
    res.status(403).json({ error: 'Permintaan logout tidak valid.' });
    return;
  }
  if (token) {
    await pool.execute('DELETE FROM user_sessions WHERE token_hash = ?', [hashSessionToken(token)]).catch(() => {});
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
}));

// --- USER MANAGEMENT (ADMIN ONLY) ---
app.get('/api/users', requireAdmin, wrap(async (_req, res) => {
  const [rows] = await pool.query('SELECT * FROM users ORDER BY id ASC');
  res.json(rows.map(mapUserRow));
}));

app.post('/api/users', requireAdmin, wrap(async (req, res) => {
  const username = String(req.body && req.body.username ? req.body.username : '').trim().toLowerCase();
  const fullName = String(req.body && req.body.fullName ? req.body.fullName : '').trim();
  const password = String(req.body && req.body.password ? req.body.password : '');
  const role = req.body && req.body.role === 'admin' ? 'admin' : 'teknis';

  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'Username harus 3–40 karakter (huruf kecil, angka, titik, dash, underscore).' });
    return;
  }
  if (fullName.length < 2 || password.length < 6) {
    res.status(400).json({ error: 'Nama lengkap wajib diisi dan password minimal 6 karakter.' });
    return;
  }
  const [dup] = await pool.execute('SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
  if (dup.length > 0) {
    res.status(409).json({ error: `Username "${username}" sudah terdaftar.` });
    return;
  }

  const hash = hashPassword(password);
  const [result] = await pool.execute(
    'INSERT INTO users (username, full_name, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)',
    [username, fullName, hash, role]
  );
  const [created] = await pool.execute('SELECT * FROM users WHERE id = ?', [result.insertId]);
  res.status(201).json(mapUserRow(created[0]));
}));

app.put('/api/users/:id', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }

  const nextRole =
    req.body && (req.body.role === 'admin' || req.body.role === 'teknis') ? req.body.role : existing.role;
  const nextActive =
    req.body && typeof req.body.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;
  const nextFullName =
    req.body && req.body.fullName !== undefined ? String(req.body.fullName).trim() : existing.full_name;

  if (existing.role === 'admin' && (nextRole !== 'admin' || !nextActive)) {
    const [others] = await pool.execute(
      "SELECT COUNT(*) AS cnt FROM users WHERE id <> ? AND role = 'admin' AND is_active = 1",
      [id]
    );
    if (Number(others[0].cnt) === 0 && !ENV_ADMIN_PASSWORD) {
      res.status(400).json({ error: 'Tidak dapat menonaktifkan atau menurunkan role admin terakhir.' });
      return;
    }
    if (req.authUser.userId === String(id) && !nextActive) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun sendiri.' });
      return;
    }
  }

  let nextHash = existing.password_hash;
  if (req.body && typeof req.body.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 6) {
      res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
      return;
    }
    nextHash = hashPassword(req.body.password);
  }

  await pool.execute(
    'UPDATE users SET full_name = ?, role = ?, is_active = ?, password_hash = ? WHERE id = ?',
    [nextFullName || existing.full_name, nextRole, nextActive, nextHash, id]
  );
  // Cabut sesi aktif jika akun dinonaktifkan atau password diubah
  if (!nextActive || nextHash !== existing.password_hash) {
    await pool.execute('DELETE FROM user_sessions WHERE user_id = ?', [id]);
  }
  const [updated] = await pool.execute('SELECT * FROM users WHERE id = ?', [id]);
  res.json(mapUserRow(updated[0]));
}));

app.delete('/api/users/:id', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (req.authUser.userId === String(id)) {
    res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang dipakai.' });
    return;
  }
  const [rows] = await pool.execute('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  const target = rows[0];
  if (!target) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  if (target.role === 'admin') {
    const [others] = await pool.execute(
      "SELECT COUNT(*) AS cnt FROM users WHERE id <> ? AND role = 'admin' AND is_active = 1",
      [id]
    );
    if (Number(others[0].cnt) === 0 && !ENV_ADMIN_PASSWORD) {
      res.status(400).json({ error: 'Tidak dapat menghapus admin aktif terakhir.' });
      return;
    }
  }
  await pool.execute('DELETE FROM user_sessions WHERE user_id = ?', [id]);
  await pool.execute('DELETE FROM users WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// --- ADMIN DATABASE BACKUP EXPORT (JSON / SQL, excludes passwords, sessions & secrets) ---
function escapeSqlVal(val) {
  if (val === null || val === undefined) return 'NULL';
  if (val instanceof Date) {
    return `'${val.toISOString().slice(0, 19).replace('T', ' ')}'`;
  }
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (Buffer.isBuffer(val)) return `X'${val.toString('hex')}'`;
  const s = String(val)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\0/g, '\\0');
  return `'${s}'`;
}

app.get('/api/backup/export', requireAdmin, wrap(async (req, res) => {
  const format = String((req.query && req.query.format) || 'json').toLowerCase() === 'sql' ? 'sql' : 'json';
  const exportedAt = new Date().toISOString();
  const stamp = exportedAt.replace(/[:.]/g, '-').slice(0, 19);

  // Explicit allowlist of operational tables (never exports users password hashes, user_sessions, or telegram_settings tokens)
  const backupTables = [
    'network_nodes',
    'cable_segments',
    'segment_coordinates',
    'backbone_routes',
    'route_segments',
    'fiber_cores',
    'core_splices',
    'dc_otbs',
    'fiber_cut_events',
  ];

  const tablesData = {};
  const summary = {};
  for (const tbl of backupTables) {
    const [rows] = await pool.query(`SELECT * FROM \`${tbl}\``);
    tablesData[tbl] = rows;
    summary[tbl] = rows.length;
  }

  if (format === 'sql') {
    const lines = [
      `-- tracer_fiber_cut MySQL backup dump`,
      `-- Exported at: ${exportedAt}`,
      `-- Excludes users password hashes, user_sessions, and telegram_settings tokens`,
      'SET NAMES utf8mb4;',
      'SET FOREIGN_KEY_CHECKS = 0;',
      '',
    ];
    for (const tbl of backupTables) {
      const rows = tablesData[tbl];
      lines.push(`-- Table: ${tbl} (${rows.length} rows)`);
      if (rows.length > 0) {
        const cols = Object.keys(rows[0]);
        const colSql = cols.map((c) => `\`${c}\``).join(', ');
        for (const r of rows) {
          const valsSql = cols.map((c) => escapeSqlVal(r[c])).join(', ');
          lines.push(`REPLACE INTO \`${tbl}\` (${colSql}) VALUES (${valsSql});`);
        }
      }
      lines.push('');
    }
    lines.push('SET FOREIGN_KEY_CHECKS = 1;', '');
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="backup_tracer_fiber_cut_${stamp}.sql"`);
    res.send(lines.join('\n'));
    return;
  }

  const payload = {
    app: 'tracer_fiber_cut',
    version: '1.0',
    exportedAt,
    summary,
    tables: tablesData,
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="backup_tracer_fiber_cut_${stamp}.json"`);
  res.send(JSON.stringify(payload, null, 2));
}));

// --- BOOTSTRAP ---
app.get('/api/bootstrap', requireAuth, wrap(async (_req, res) => {
  const { nodes, segments, routes } = await loadAllNetworkData();
  const [coreRows] = await pool.query('SELECT * FROM fiber_cores ORDER BY segment_id ASC, core_number ASC');
  const [incRows] = await pool.query(
    `SELECT e.*, s.name AS seg_name
     FROM fiber_cut_events e
     LEFT JOIN cable_segments s ON s.id = e.cut_segment_id
     ORDER BY e.reported_at DESC
     LIMIT 300`
  );
  const tgCfg = await getTelegramConfigInternal();

  const cores = coreRows.map((c) => ({
    id: String(c.id),
    segmentId: String(c.segment_id),
    coreNumber: Number(c.core_number),
    tubeNumber: Number(c.tube_number),
    tubeColor: c.tube_color,
    coreColor: c.core_color,
    status: c.status,
    circuitName: c.circuit_name || '',
    customerOrLink: c.customer_or_link || '',
    attenuationDb: c.attenuation_db === null ? null : Number(c.attenuation_db),
    destinationNote: c.destination_note || '',
    updatedAt: c.updated_at ? new Date(c.updated_at).toISOString() : '',
  }));

  const incidents = incRows.map((i) => ({
    id: String(i.id),
    ticketCode: i.ticket_code,
    routeId: i.route_id ? String(i.route_id) : null,
    originNodeId: String(i.origin_node_id),
    segmentIdsChecked: [],
    cutSegmentId: String(i.cut_segment_id),
    cutSegmentName: i.seg_name || '',
    otdrDistanceKm: Number(i.otdr_distance_km),
    totalChainKm: Number(i.total_chain_km),
    offsetInsideSegmentKm: Number(i.offset_in_segment_km),
    cutLat: Number(i.cut_lat),
    cutLng: Number(i.cut_lng),
    googleMapsUrl: i.google_maps_url,
    affectedCores: i.affected_cores || '',
    status: i.status,
    severity: i.severity,
    technicianName: i.technician_name || '',
    rootCause: i.root_cause || '',
    actionNotes: i.action_notes || '',
    telegramSent: Boolean(i.telegram_sent),
    reportedAt: i.reported_at ? new Date(i.reported_at).toISOString() : '',
    resolvedAt: i.resolved_at ? new Date(i.resolved_at).toISOString() : null,
  }));

  const [spliceRows] = await pool.query('SELECT * FROM core_splices ORDER BY node_id ASC, tray_number ASC, core_a_number ASC');
  const [otbRows] = await pool.query('SELECT * FROM dc_otbs ORDER BY node_id ASC, otb_code ASC');
  const splices = spliceRows.map(mapSpliceRow);
  const otbs = otbRows.map(mapOtbRow);

  res.json({ nodes, segments, routes, cores, splices, otbs, incidents, telegram: maskTelegramConfig(tgCfg) });
}));

// --- NODES CRUD ---
app.post('/api/nodes', requireAuth, wrap(async (req, res) => {
  const code = String(req.body && req.body.code ? req.body.code : '').trim().toUpperCase();
  const name = String(req.body && req.body.name ? req.body.name : '').trim();
  const type = String(req.body && req.body.type ? req.body.type : 'JB').toUpperCase();
  const lat = Number(req.body && req.body.lat);
  const lng = Number(req.body && req.body.lng);
  const address = String(req.body && req.body.address ? req.body.address : '').trim();
  const description = String(req.body && req.body.description ? req.body.description : '').trim();
  const canBeOtdr = req.body && req.body.canBeOtdrOrigin === false ? 0 : 1;

  if (!code || !name || !ALLOWED_NODE_TYPES.has(type)) {
    res.status(400).json({ error: 'Kode, nama, dan tipe node tidak valid.' });
    return;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Koordinat lintang/bujur tidak valid.' });
    return;
  }
  const [result] = await pool.execute(
    `INSERT INTO network_nodes (node_code, name, node_type, latitude, longitude, address, description, can_be_otdr_origin)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [code, name, type, Number(lat.toFixed(7)), Number(lng.toFixed(7)), address, description, canBeOtdr]
  );
  const [rows] = await pool.execute('SELECT * FROM network_nodes WHERE id = ?', [result.insertId]);
  res.status(201).json(mapNodeRow(rows[0]));
}));

app.put('/api/nodes/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM network_nodes WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Node tidak ditemukan.' });
    return;
  }
  const code = req.body && req.body.code ? String(req.body.code).trim().toUpperCase() : existing.node_code;
  const name = req.body && req.body.name ? String(req.body.name).trim() : existing.name;
  const typeCand = req.body && req.body.type ? String(req.body.type).toUpperCase() : existing.node_type;
  const type = ALLOWED_NODE_TYPES.has(typeCand) ? typeCand : existing.node_type;
  const lat = req.body && req.body.lat !== undefined ? Number(req.body.lat) : Number(existing.latitude);
  const lng = req.body && req.body.lng !== undefined ? Number(req.body.lng) : Number(existing.longitude);
  const address = req.body && req.body.address !== undefined ? String(req.body.address).trim() : existing.address;
  const description =
    req.body && req.body.description !== undefined ? String(req.body.description).trim() : existing.description;

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Koordinat tidak valid.' });
    return;
  }

  await pool.execute(
    `UPDATE network_nodes SET node_code=?, name=?, node_type=?, latitude=?, longitude=?, address=?, description=? WHERE id=?`,
    [code, name, type, Number(lat.toFixed(7)), Number(lng.toFixed(7)), address, description, id]
  );
  const [updated] = await pool.execute('SELECT * FROM network_nodes WHERE id = ?', [id]);
  res.json(mapNodeRow(updated[0]));
}));

app.delete('/api/nodes/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [used] = await pool.execute(
    'SELECT id FROM cable_segments WHERE from_node_id = ? OR to_node_id = ? LIMIT 1',
    [id, id]
  );
  if (used.length > 0) {
    res.status(409).json({ error: 'Node masih dipakai oleh segmen kabel aktif.' });
    return;
  }
  await pool.execute('DELETE FROM network_nodes WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// --- SEGMENTS CRUD ---
app.post('/api/segments', requireAuth, wrap(async (req, res) => {
  const code = String(req.body && req.body.code ? req.body.code : '').trim().toUpperCase();
  const name = String(req.body && req.body.name ? req.body.name : '').trim();
  const fromNodeId = Number(req.body && req.body.fromNodeId);
  const toNodeId = Number(req.body && req.body.toNodeId);
  const slackKm = Math.max(0, Number((req.body && req.body.slackKm) || 0));
  const cableCapacity = Math.min(288, Math.max(2, Number((req.body && req.body.cableCapacity) || 24)));
  const cableType = ['Backbone', 'Feeder', 'Branch'].includes(req.body && req.body.cableType)
    ? req.body.cableType
    : 'Backbone';
  const installationType = ['Aerial', 'Underground', 'Duct'].includes(req.body && req.body.installationType)
    ? req.body.installationType
    : 'Aerial';
  const rawPoints = Array.isArray(req.body && req.body.points) ? req.body.points : [];
  const points = rawPoints
    .map((p) => ({ lat: Number(p && p.lat), lng: Number(p && p.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  if (!code || !name || !fromNodeId || !toNodeId || fromNodeId === toNodeId || points.length < 2) {
    res.status(400).json({ error: 'Data segmen tidak lengkap (minimal 2 titik koordinat & 2 node berbeda).' });
    return;
  }

  const geoLengthKm = calculatePolylineLengthKm(points);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute(
      `INSERT INTO cable_segments
       (segment_code, name, from_node_id, to_node_id, cable_type, installation_type, cable_capacity, geo_length_km, slack_km, status, source_import, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'manual_map', ?)`,
      [code, name, fromNodeId, toNodeId, cableType, installationType, cableCapacity, geoLengthKm, slackKm, String((req.body && req.body.notes) || '').trim()]
    );
    const segmentId = result.insertId;
    await insertSegmentCoordinates(conn, segmentId, points);
    await seedCoresForSegment(conn, segmentId, cableCapacity);
    await conn.commit();
    res.status(201).json({ id: String(segmentId), code, name, lengthKm: Number((geoLengthKm + slackKm).toFixed(4)) });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

app.put('/api/segments/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM cable_segments WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Segmen tidak ditemukan.' });
    return;
  }

  const code = req.body && req.body.code ? String(req.body.code).trim().toUpperCase() : existing.segment_code;
  const name = req.body && req.body.name ? String(req.body.name).trim() : existing.name;
  const cableType = ['Backbone', 'Feeder', 'Branch'].includes(req.body && req.body.cableType)
    ? req.body.cableType
    : existing.cable_type;
  const installationType = ['Aerial', 'Underground', 'Duct'].includes(req.body && req.body.installationType)
    ? req.body.installationType
    : existing.installation_type;
  const status =
    req.body && ALLOWED_SEG_STATUS.has(req.body.status) ? req.body.status : existing.status;
  const slackKm =
    req.body && req.body.slackKm !== undefined ? Math.max(0, Number(req.body.slackKm) || 0) : Number(existing.slack_km);
  const notes =
    req.body && req.body.notes !== undefined ? String(req.body.notes).trim() : existing.notes || '';
  const rawCapacity = req.body ? req.body.cableCapacity : undefined;
  const cableCapacity =
    rawCapacity !== undefined && rawCapacity !== null && rawCapacity !== ''
      ? Math.min(288, Math.max(2, Math.floor(Number(rawCapacity))))
      : Number(existing.cable_capacity);
  if (!Number.isFinite(cableCapacity) || cableCapacity < 2 || cableCapacity > 288) {
    res.status(400).json({ error: 'Kapasitas core harus antara 2 hingga 288 core.' });
    return;
  }
  const rawCoresPerTube = req.body ? req.body.coresPerTube : undefined;
  const hasCoresPerTube =
    rawCoresPerTube !== undefined && rawCoresPerTube !== null && rawCoresPerTube !== '';
  const coresPerTube = hasCoresPerTube
    ? Math.min(24, Math.max(1, Math.floor(Number(rawCoresPerTube))))
    : 12;
  const applyTubeLayout = Boolean(req.body && req.body.applyTubeLayout) && hasCoresPerTube;

  function computeTubeCoreByPerTube(coreNumber, perTube) {
    const zero = Math.max(0, coreNumber - 1);
    const tubeNumber = Math.floor(zero / perTube) + 1;
    const tubeInfo = getFiberColorInfo((tubeNumber - 1) * 12 + 1);
    const coreInfo = getFiberColorInfo((zero % perTube) + 1);
    return {
      tubeNumber,
      tubeColor: tubeInfo.tubeColor,
      coreColor: coreInfo.coreColor,
    };
  }

  const rawFromId = req.body && req.body.fromNodeId !== undefined ? Number(req.body.fromNodeId) : Number(existing.from_node_id);
  const rawToId = req.body && req.body.toNodeId !== undefined ? Number(req.body.toNodeId) : Number(existing.to_node_id);
  if (!Number.isFinite(rawFromId) || !Number.isFinite(rawToId) || rawFromId <= 0 || rawToId <= 0 || rawFromId === rawToId) {
    res.status(400).json({ error: 'Node awal dan node tujuan harus valid dan tidak boleh sama.' });
    return;
  }
  const snapEndpoints = Boolean(
    req.body && (req.body.snapEndpoints || rawFromId !== Number(existing.from_node_id) || rawToId !== Number(existing.to_node_id))
  );

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let geoLengthKm = Number(existing.geo_length_km);
    let pointsCount = undefined;

    const [nodePairRows] = await conn.execute(
      'SELECT id, latitude, longitude FROM network_nodes WHERE id IN (?, ?)',
      [rawFromId, rawToId]
    );
    const nodePairMap = new Map(
      nodePairRows.map((n) => [Number(n.id), { lat: Number(n.latitude), lng: Number(n.longitude) }])
    );
    if (!nodePairMap.has(rawFromId) || !nodePairMap.has(rawToId)) {
      await conn.rollback();
      res.status(400).json({ error: 'Node awal atau node tujuan tidak ditemukan.' });
      return;
    }

    let workingPoints = null;
    if (Array.isArray(req.body && req.body.points) && req.body.points.length >= 2) {
      const cleanPoints = req.body.points
        .map((p) => ({ lat: Number(p && p.lat), lng: Number(p && p.lng) }))
        .filter(
          (p) =>
            Number.isFinite(p.lat) &&
            Number.isFinite(p.lng) &&
            p.lat >= -90 &&
            p.lat <= 90 &&
            p.lng >= -180 &&
            p.lng <= 180
        );
      if (cleanPoints.length >= 2) {
        workingPoints = cleanPoints;
      }
    }

    if (!workingPoints && snapEndpoints) {
      const [existingCoords] = await conn.execute(
        'SELECT latitude, longitude FROM segment_coordinates WHERE segment_id = ? ORDER BY seq_order ASC',
        [id]
      );
      if (existingCoords.length >= 2) {
        workingPoints = existingCoords.map((c) => ({ lat: Number(c.latitude), lng: Number(c.longitude) }));
      }
    }

    if (workingPoints && workingPoints.length >= 2) {
      if (snapEndpoints) {
        const fromPt = nodePairMap.get(rawFromId);
        const toPt = nodePairMap.get(rawToId);
        workingPoints[0] = { lat: fromPt.lat, lng: fromPt.lng };
        workingPoints[workingPoints.length - 1] = { lat: toPt.lat, lng: toPt.lng };
      }
      geoLengthKm = calculatePolylineLengthKm(workingPoints);
      pointsCount = workingPoints.length;
      await conn.execute('DELETE FROM segment_coordinates WHERE segment_id = ?', [id]);
      await insertSegmentCoordinates(conn, id, workingPoints);
    }

    await conn.execute(
      `UPDATE cable_segments
       SET segment_code=?, name=?, from_node_id=?, to_node_id=?, cable_type=?, installation_type=?, cable_capacity=?, status=?, geo_length_km=?, slack_km=?, notes=?
       WHERE id=?`,
      [code, name, rawFromId, rawToId, cableType, installationType, cableCapacity, status, geoLengthKm, slackKm, notes, id]
    );

    // Trim excess cores if capacity decreased
    await conn.execute('DELETE FROM fiber_cores WHERE segment_id = ? AND core_number > ?', [id, cableCapacity]);

    // Read remaining cores for this segment
    const [existingCoreRows] = await conn.execute(
      'SELECT id, core_number FROM fiber_cores WHERE segment_id = ? ORDER BY core_number ASC',
      [id]
    );
    const presentSet = new Set();
    for (const row of existingCoreRows) {
      const cNum = Number(row.core_number);
      presentSet.add(cNum);
      if (applyTubeLayout) {
        const info = computeTubeCoreByPerTube(cNum, coresPerTube);
        await conn.execute(
          'UPDATE fiber_cores SET tube_number=?, tube_color=?, core_color=? WHERE id=?',
          [info.tubeNumber, info.tubeColor, info.coreColor, row.id]
        );
      }
    }

    // Seed missing cores when capacity increased
    for (let num = 1; num <= cableCapacity; num += 1) {
      if (!presentSet.has(num)) {
        const info = hasCoresPerTube
          ? computeTubeCoreByPerTube(num, coresPerTube)
          : getFiberColorInfo(num);
        await conn.execute(
          `INSERT INTO fiber_cores (segment_id, core_number, tube_number, tube_color, core_color, status, destination_note)
           VALUES (?, ?, ?, ?, ?, 'spare', 'Idle / Kapasitas ditambah')`,
          [id, num, info.tubeNumber, info.tubeColor, info.coreColor]
        );
      }
    }

    await conn.commit();
    res.json({
      id: String(id),
      code,
      name,
      fromNodeId: String(rawFromId),
      toNodeId: String(rawToId),
      cableCapacity,
      status,
      lengthKm: Number((geoLengthKm + slackKm).toFixed(4)),
      ...(pointsCount !== undefined ? { pointsCount } : {}),
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

// Split an existing cable segment right at an intermediate node (e.g., JB/ODC)
app.post('/api/segments/:id/split', requireAuth, wrap(async (req, res) => {
  const segId = Number(req.params.id);
  const splitNodeId = Number(req.body && req.body.nodeId);
  if (!Number.isFinite(segId) || !Number.isFinite(splitNodeId) || splitNodeId <= 0) {
    res.status(400).json({ error: 'ID segmen dan node pemecah wajib valid.' });
    return;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [segRows] = await conn.execute('SELECT * FROM cable_segments WHERE id = ? LIMIT 1', [segId]);
    const seg = segRows[0];
    if (!seg) {
      await conn.rollback();
      res.status(404).json({ error: 'Segmen tidak ditemukan.' });
      return;
    }
    if (Number(seg.from_node_id) === splitNodeId || Number(seg.to_node_id) === splitNodeId) {
      await conn.rollback();
      res.status(400).json({ error: 'Node ini sudah menjadi titik ujung segmen tersebut.' });
      return;
    }

    const [nodeRows] = await conn.execute('SELECT * FROM network_nodes WHERE id IN (?, ?, ?)', [
      splitNodeId,
      seg.from_node_id,
      seg.to_node_id,
    ]);
    const nMap = new Map(nodeRows.map((n) => [Number(n.id), n]));
    const splitNode = nMap.get(splitNodeId);
    const fromNode = nMap.get(Number(seg.from_node_id));
    const toNode = nMap.get(Number(seg.to_node_id));
    if (!splitNode || !fromNode || !toNode) {
      await conn.rollback();
      res.status(404).json({ error: 'Node tidak ditemukan.' });
      return;
    }

    const [coordRows] = await conn.execute(
      'SELECT latitude, longitude FROM segment_coordinates WHERE segment_id = ? ORDER BY seq_order ASC',
      [segId]
    );
    const points = coordRows.map((c) => ({ lat: Number(c.latitude), lng: Number(c.longitude) }));
    if (points.length < 2) {
      await conn.rollback();
      res.status(400).json({ error: 'Segmen tidak memiliki cukup titik koordinat untuk dipecah.' });
      return;
    }

    const split = splitPolylineAtNode(points, { lat: Number(splitNode.latitude), lng: Number(splitNode.longitude) });

    const len1 = calculatePolylineLengthKm(split.firstPoints);
    const len2 = calculatePolylineLengthKm(split.secondPoints);
    const halfSlack = Number((Number(seg.slack_km || 0) / 2).toFixed(4));

    const firstCode = String(seg.segment_code).slice(0, 36);
    const rawSecondCode = `${String(seg.segment_code).slice(0, 32)}-B`;
    const [dupCheck] = await conn.execute('SELECT id FROM cable_segments WHERE segment_code = ? LIMIT 1', [rawSecondCode]);
    const secondCode =
      dupCheck.length > 0
        ? `${String(seg.segment_code).slice(0, 28)}-${Date.now().toString(36).slice(-4).toUpperCase()}`
        : rawSecondCode;

    const firstName = `${fromNode.name} – ${splitNode.name}`.slice(0, 145);
    const secondName = `${splitNode.name} – ${toNode.name}`.slice(0, 145);

    await conn.execute(
      `UPDATE cable_segments SET name=?, to_node_id=?, geo_length_km=?, slack_km=? WHERE id=?`,
      [firstName, splitNodeId, len1, halfSlack, segId]
    );
    await conn.execute('DELETE FROM segment_coordinates WHERE segment_id = ?', [segId]);
    await insertSegmentCoordinates(conn, segId, split.firstPoints);

    const [insSeg] = await conn.execute(
      `INSERT INTO cable_segments
       (segment_code, name, from_node_id, to_node_id, cable_type, installation_type, cable_capacity, geo_length_km, slack_km, status, source_import, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        secondCode,
        secondName,
        splitNodeId,
        Number(seg.to_node_id),
        seg.cable_type,
        seg.installation_type,
        Number(seg.cable_capacity),
        len2,
        halfSlack,
        seg.status,
        seg.source_import || 'manual_map',
        `Hasil pemecahan jalur dari ${seg.segment_code} di ${splitNode.code}`,
      ]
    );
    const secondId = insSeg.insertId;
    await insertSegmentCoordinates(conn, secondId, split.secondPoints);

    // Clone core layout & status from original segment so both halves share the same fiber spec
    const [origCores] = await conn.execute('SELECT * FROM fiber_cores WHERE segment_id = ? ORDER BY core_number ASC', [segId]);
    if (origCores.length > 0) {
      for (const c of origCores) {
        await conn.execute(
          `INSERT INTO fiber_cores
           (segment_id, core_number, tube_number, tube_color, core_color, status, circuit_name, customer_or_link, attenuation_db, destination_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            secondId,
            Number(c.core_number),
            Number(c.tube_number),
            c.tube_color,
            c.core_color,
            c.status,
            c.circuit_name,
            c.customer_or_link,
            c.attenuation_db,
            c.destination_note,
          ]
        );
      }
    } else {
      await seedCoresForSegment(conn, secondId, Number(seg.cable_capacity));
    }

    // Insert second segment right next to original segment in any backbone_routes referencing segId
    const [routeRefRows] = await conn.execute(
      'SELECT DISTINCT route_id FROM route_segments WHERE segment_id = ?',
      [segId]
    );
    for (const ref of routeRefRows) {
      const rId = Number(ref.route_id);
      const [rsRows] = await conn.execute(
        'SELECT segment_id, is_reversed FROM route_segments WHERE route_id = ? ORDER BY seq_order ASC',
        [rId]
      );
      const nextList = [];
      for (const rs of rsRows) {
        if (Number(rs.segment_id) === segId) {
          if (Number(rs.is_reversed)) {
            nextList.push({ segmentId: secondId, isReversed: 1 });
            nextList.push({ segmentId: segId, isReversed: 1 });
          } else {
            nextList.push({ segmentId: segId, isReversed: 0 });
            nextList.push({ segmentId: secondId, isReversed: 0 });
          }
        } else {
          nextList.push({ segmentId: Number(rs.segment_id), isReversed: Number(rs.is_reversed) });
        }
      }
      await conn.execute('DELETE FROM route_segments WHERE route_id = ?', [rId]);
      for (let i = 0; i < nextList.length; i += 1) {
        await conn.execute(
          'INSERT INTO route_segments (route_id, segment_id, seq_order, is_reversed) VALUES (?, ?, ?, ?)',
          [rId, nextList[i].segmentId, i + 1, nextList[i].isReversed]
        );
      }
    }

    await conn.commit();
    res.status(201).json({
      firstSegment: { id: String(segId), code: firstCode, name: firstName, lengthKm: Number((len1 + halfSlack).toFixed(4)) },
      secondSegment: { id: String(secondId), code: secondCode, name: secondName, lengthKm: Number((len2 + halfSlack).toFixed(4)) },
      distanceToLineKm: Number(split.distanceToLineKm.toFixed(4)),
    });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

// --- CORE SPLICES CRUD (JB / ODC) ---
app.post('/api/splices', requireAuth, wrap(async (req, res) => {
  const nodeId = Number(req.body && req.body.nodeId);
  const segmentAId = Number(req.body && req.body.segmentAId);
  const coreANumber = Math.floor(Number(req.body && req.body.coreANumber));
  const segmentBId = Number(req.body && req.body.segmentBId);
  const coreBNumber = Math.floor(Number(req.body && req.body.coreBNumber));
  const trayNumber = Math.max(1, Math.min(24, Math.floor(Number((req.body && req.body.trayNumber) || 1))));
  const status = req.body && ALLOWED_SPLICE_STATUS.has(req.body.status) ? req.body.status : 'spliced';
  const rawLoss = req.body ? req.body.lossDb : null;
  const lossDb = rawLoss === null || rawLoss === '' || rawLoss === undefined ? null : Number(rawLoss);
  const notes = String((req.body && req.body.notes) || '').trim().slice(0, 250);

  if (!nodeId || !segmentAId || !segmentBId || coreANumber < 1 || coreBNumber < 1) {
    res.status(400).json({ error: 'Node, segmen A/B, dan nomor core wajib diisi.' });
    return;
  }
  if (segmentAId === segmentBId && coreANumber === coreBNumber) {
    res.status(400).json({ error: 'Core A dan Core B tidak boleh sama.' });
    return;
  }
  if (lossDb !== null && !Number.isFinite(lossDb)) {
    res.status(400).json({ error: 'Nilai loss dB tidak valid.' });
    return;
  }

  const [result] = await pool.execute(
    `INSERT INTO core_splices (node_id, segment_a_id, core_a_number, segment_b_id, core_b_number, tray_number, status, loss_db, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [nodeId, segmentAId, coreANumber, segmentBId, coreBNumber, trayNumber, status, lossDb, notes]
  );
  const [rows] = await pool.execute('SELECT * FROM core_splices WHERE id = ?', [result.insertId]);
  res.status(201).json(mapSpliceRow(rows[0]));
}));

app.post('/api/splices/auto', requireAuth, wrap(async (req, res) => {
  const nodeId = Number(req.body && req.body.nodeId);
  const segmentAId = Number(req.body && req.body.segmentAId);
  const segmentBId = Number(req.body && req.body.segmentBId);
  const trayNumber = Math.max(1, Math.min(24, Math.floor(Number((req.body && req.body.trayNumber) || 1))));
  const status = req.body && ALLOWED_SPLICE_STATUS.has(req.body.status) ? req.body.status : 'spliced';
  const rawLoss = req.body ? req.body.lossDb : null;
  const lossDb = rawLoss === null || rawLoss === '' || rawLoss === undefined ? 0.05 : Number(rawLoss);

  if (!nodeId || !segmentAId || !segmentBId || segmentAId === segmentBId) {
    res.status(400).json({ error: 'Pilih 2 segmen berbeda yang terhubung ke node ini.' });
    return;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [segRows] = await conn.execute(
      'SELECT id, cable_capacity FROM cable_segments WHERE id IN (?, ?)',
      [segmentAId, segmentBId]
    );
    if (segRows.length < 2) {
      await conn.rollback();
      res.status(404).json({ error: 'Segmen A atau B tidak ditemukan.' });
      return;
    }
    const maxCores = Math.min(
      Number(segRows[0].cable_capacity || 12),
      Number(segRows[1].cable_capacity || 12)
    );
    const requestedCount = Number(req.body && req.body.count);
    const count = Number.isFinite(requestedCount) && requestedCount > 0 ? Math.min(maxCores, Math.floor(requestedCount)) : maxCores;

    let createdCount = 0;
    for (let num = 1; num <= count; num += 1) {
      const [exists] = await conn.execute(
        `SELECT id FROM core_splices
         WHERE node_id = ? AND (
           (segment_a_id = ? AND core_a_number = ? AND segment_b_id = ? AND core_b_number = ?) OR
           (segment_a_id = ? AND core_a_number = ? AND segment_b_id = ? AND core_b_number = ?)
         ) LIMIT 1`,
        [nodeId, segmentAId, num, segmentBId, num, segmentBId, num, segmentAId, num]
      );
      if (exists.length === 0) {
        await conn.execute(
          `INSERT INTO core_splices (node_id, segment_a_id, core_a_number, segment_b_id, core_b_number, tray_number, status, loss_db, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Auto-splice 1-to-1')`,
          [nodeId, segmentAId, num, segmentBId, num, Math.ceil(num / 12) || trayNumber, status, Number.isFinite(lossDb) ? lossDb : null]
        );
        createdCount += 1;
      }
    }
    await conn.commit();
    res.status(201).json({ ok: true, createdCount });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

app.put('/api/splices/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM core_splices WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Data sambungan core tidak ditemukan.' });
    return;
  }
  const segmentAId = req.body && req.body.segmentAId !== undefined ? Number(req.body.segmentAId) : Number(existing.segment_a_id);
  const coreANumber = req.body && req.body.coreANumber !== undefined ? Math.max(1, Math.floor(Number(req.body.coreANumber))) : Number(existing.core_a_number);
  const segmentBId = req.body && req.body.segmentBId !== undefined ? Number(req.body.segmentBId) : Number(existing.segment_b_id);
  const coreBNumber = req.body && req.body.coreBNumber !== undefined ? Math.max(1, Math.floor(Number(req.body.coreBNumber))) : Number(existing.core_b_number);
  const trayNumber = req.body && req.body.trayNumber !== undefined ? Math.max(1, Math.min(24, Math.floor(Number(req.body.trayNumber)))) : Number(existing.tray_number);
  const status = req.body && ALLOWED_SPLICE_STATUS.has(req.body.status) ? req.body.status : existing.status;
  const rawLoss = req.body && req.body.lossDb !== undefined ? req.body.lossDb : existing.loss_db;
  const lossDb = rawLoss === null || rawLoss === '' || rawLoss === undefined ? null : Number(rawLoss);
  const notes = req.body && req.body.notes !== undefined ? String(req.body.notes).trim().slice(0, 250) : existing.notes || '';

  await pool.execute(
    `UPDATE core_splices
     SET segment_a_id=?, core_a_number=?, segment_b_id=?, core_b_number=?, tray_number=?, status=?, loss_db=?, notes=?
     WHERE id=?`,
    [segmentAId, coreANumber, segmentBId, coreBNumber, trayNumber, status, Number.isFinite(lossDb) ? lossDb : null, notes, id]
  );
  const [updated] = await pool.execute('SELECT * FROM core_splices WHERE id = ?', [id]);
  res.json(mapSpliceRow(updated[0]));
}));

app.delete('/api/splices/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await pool.execute('DELETE FROM core_splices WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// --- DC OTBs CRUD ---
app.post('/api/otbs', requireAuth, wrap(async (req, res) => {
  const nodeId = Number(req.body && req.body.nodeId);
  const code = String((req.body && req.body.code) || '').trim().toUpperCase().slice(0, 40);
  const name = String((req.body && req.body.name) || '').trim().slice(0, 120);
  const rackLocation = String((req.body && req.body.rackLocation) || '').trim().slice(0, 80);
  const portCapacity = Math.min(288, Math.max(2, Math.floor(Number((req.body && req.body.portCapacity) || 24))));
  const rawSeg = req.body ? req.body.linkedSegmentId : null;
  const linkedSegmentId = rawSeg !== null && rawSeg !== '' && rawSeg !== undefined ? Number(rawSeg) : null;
  const notes = String((req.body && req.body.notes) || '').trim().slice(0, 250);

  if (!nodeId || !code || !name) {
    res.status(400).json({ error: 'Node DC, kode OTB, dan nama OTB wajib diisi.' });
    return;
  }

  const [result] = await pool.execute(
    `INSERT INTO dc_otbs (node_id, otb_code, name, rack_location, port_capacity, linked_segment_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [nodeId, code, name, rackLocation, portCapacity, linkedSegmentId, notes]
  );
  const [rows] = await pool.execute('SELECT * FROM dc_otbs WHERE id = ?', [result.insertId]);
  res.status(201).json(mapOtbRow(rows[0]));
}));

app.put('/api/otbs/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM dc_otbs WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'OTB tidak ditemukan.' });
    return;
  }
  const code = req.body && req.body.code ? String(req.body.code).trim().toUpperCase().slice(0, 40) : existing.otb_code;
  const name = req.body && req.body.name ? String(req.body.name).trim().slice(0, 120) : existing.name;
  const rackLocation = req.body && req.body.rackLocation !== undefined ? String(req.body.rackLocation).trim().slice(0, 80) : existing.rack_location || '';
  const portCapacity = req.body && req.body.portCapacity !== undefined
    ? Math.min(288, Math.max(2, Math.floor(Number(req.body.portCapacity) || 24)))
    : Number(existing.port_capacity);
  const rawSeg = req.body && req.body.linkedSegmentId !== undefined ? req.body.linkedSegmentId : existing.linked_segment_id;
  const linkedSegmentId = rawSeg !== null && rawSeg !== '' && rawSeg !== undefined ? Number(rawSeg) : null;
  const notes = req.body && req.body.notes !== undefined ? String(req.body.notes).trim().slice(0, 250) : existing.notes || '';

  await pool.execute(
    `UPDATE dc_otbs SET otb_code=?, name=?, rack_location=?, port_capacity=?, linked_segment_id=?, notes=? WHERE id=?`,
    [code, name, rackLocation, portCapacity, linkedSegmentId, notes, id]
  );
  const [updated] = await pool.execute('SELECT * FROM dc_otbs WHERE id = ?', [id]);
  res.json(mapOtbRow(updated[0]));
}));

app.delete('/api/otbs/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await pool.execute('DELETE FROM dc_otbs WHERE id = ?', [id]);
  res.json({ ok: true });
}));

app.delete('/api/segments/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  await pool.execute('DELETE FROM route_segments WHERE segment_id = ?', [id]);
  await pool.execute('DELETE FROM cable_segments WHERE id = ?', [id]);
  res.json({ ok: true });
}));

// --- ROUTES CRUD ---
app.post('/api/routes', requireAuth, wrap(async (req, res) => {
  const code = String(req.body && req.body.code ? req.body.code : '').trim().toUpperCase();
  const name = String(req.body && req.body.name ? req.body.name : '').trim();
  const originNodeId = Number(req.body && req.body.originNodeId);
  const destinationNodeId = Number((req.body && req.body.destinationNodeId) || originNodeId);
  const segmentIds = Array.isArray(req.body && req.body.segmentIds)
    ? Array.from(new Set(req.body.segmentIds.map((v) => String(v))))
    : [];
  const description = String((req.body && req.body.description) || '').trim();

  if (!code || !name || !originNodeId || segmentIds.length === 0) {
    res.status(400).json({ error: 'Kode, nama jalur, asal, dan minimal 1 segmen wajib diisi.' });
    return;
  }

  const { nodes, segments } = await loadAllNetworkData();
  const check = traceOtdrCutAlongChain({
    originNodeId: String(originNodeId),
    segmentIds,
    otdrDistanceKm: 0,
    nodes,
    segments,
    routeName: name,
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.execute(
      `INSERT INTO backbone_routes (route_code, name, origin_node_id, destination_node_id, description)
       VALUES (?, ?, ?, ?, ?)`,
      [code, name, originNodeId, destinationNodeId, description]
    );
    const routeId = result.insertId;
    for (let i = 0; i < check.segmentsBreakdown.length; i += 1) {
      const item = check.segmentsBreakdown[i];
      await conn.execute(
        'INSERT INTO route_segments (route_id, segment_id, seq_order, is_reversed) VALUES (?, ?, ?, ?)',
        [routeId, Number(item.segmentId), i + 1, item.reversed ? 1 : 0]
      );
    }
    await conn.commit();
    res.status(201).json({ id: String(routeId), code, name, totalLengthKm: check.totalChainKm });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

app.put('/api/routes/:id', requireAuth, wrap(async (req, res) => {
  const routeId = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM backbone_routes WHERE id = ? LIMIT 1', [routeId]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Rute tidak ditemukan.' });
    return;
  }

  const code = req.body && req.body.code ? String(req.body.code).trim().toUpperCase() : existing.route_code;
  const name = req.body && req.body.name ? String(req.body.name).trim() : existing.name;
  const originNodeId =
    req.body && req.body.originNodeId ? Number(req.body.originNodeId) : Number(existing.origin_node_id);
  const destinationNodeId =
    req.body && req.body.destinationNodeId ? Number(req.body.destinationNodeId) : Number(existing.destination_node_id);
  const description =
    req.body && req.body.description !== undefined ? String(req.body.description).trim() : existing.description || '';
  const segmentIds = Array.isArray(req.body && req.body.segmentIds)
    ? Array.from(new Set(req.body.segmentIds.map((v) => String(v))))
    : [];

  const { nodes, segments } = await loadAllNetworkData();
  const check = traceOtdrCutAlongChain({
    originNodeId: String(originNodeId),
    segmentIds,
    otdrDistanceKm: 0,
    nodes,
    segments,
    routeName: name,
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `UPDATE backbone_routes SET route_code=?, name=?, origin_node_id=?, destination_node_id=?, description=? WHERE id=?`,
      [code, name, originNodeId, destinationNodeId, description, routeId]
    );
    await conn.execute('DELETE FROM route_segments WHERE route_id = ?', [routeId]);
    for (let i = 0; i < check.segmentsBreakdown.length; i += 1) {
      const item = check.segmentsBreakdown[i];
      await conn.execute(
        'INSERT INTO route_segments (route_id, segment_id, seq_order, is_reversed) VALUES (?, ?, ?, ?)',
        [routeId, Number(item.segmentId), i + 1, item.reversed ? 1 : 0]
      );
    }
    await conn.commit();
    res.json({ id: String(routeId), code, name, totalLengthKm: check.totalChainKm });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

app.delete('/api/routes/:id', requireAuth, wrap(async (req, res) => {
  await pool.execute('DELETE FROM backbone_routes WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
}));

// --- CORES ---
app.put('/api/cores/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM fiber_cores WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Core tidak ditemukan.' });
    return;
  }
  const status =
    req.body && ALLOWED_CORE_STATUS.has(req.body.status) ? req.body.status : existing.status;
  const circuitName =
    req.body && req.body.circuitName !== undefined ? String(req.body.circuitName).trim() : existing.circuit_name;
  const customerOrLink =
    req.body && req.body.customerOrLink !== undefined
      ? String(req.body.customerOrLink).trim()
      : existing.customer_or_link;
  const attRaw = req.body ? req.body.attenuationDb : undefined;
  const attenuationDb =
    attRaw === undefined ? existing.attenuation_db : attRaw === null || attRaw === '' ? null : Number(attRaw);
  const destNote =
    req.body && req.body.destinationNote !== undefined
      ? String(req.body.destinationNote).trim()
      : existing.destination_note;
  const rawTubeNum = req.body ? req.body.tubeNumber : undefined;
  const tubeNumber =
    rawTubeNum !== undefined && rawTubeNum !== null && rawTubeNum !== ''
      ? Math.min(24, Math.max(1, Math.floor(Number(rawTubeNum))))
      : Number(existing.tube_number);
  const tubeColor =
    req.body && req.body.tubeColor !== undefined && String(req.body.tubeColor).trim()
      ? String(req.body.tubeColor).trim().slice(0, 20)
      : existing.tube_color;
  const coreColor =
    req.body && req.body.coreColor !== undefined && String(req.body.coreColor).trim()
      ? String(req.body.coreColor).trim().slice(0, 20)
      : existing.core_color;

  await pool.execute(
    `UPDATE fiber_cores
     SET tube_number=?, tube_color=?, core_color=?, status=?, circuit_name=?, customer_or_link=?, attenuation_db=?, destination_note=?
     WHERE id=?`,
    [
      Number.isFinite(tubeNumber) ? tubeNumber : Number(existing.tube_number),
      tubeColor,
      coreColor,
      status,
      circuitName,
      customerOrLink,
      Number.isFinite(attenuationDb) ? attenuationDb : null,
      destNote,
      id,
    ]
  );
  res.json({ id: String(id), tubeNumber, tubeColor, coreColor, status });
}));

// --- AUTO PATHFINDER (ORIGIN -> DESTINATION MULTI-BRANCH) ---
app.post('/api/find-routes', requireAuth, wrap(async (req, res) => {
  const originNodeId = String((req.body && req.body.originNodeId) || '').trim();
  const targetNodeId = String((req.body && req.body.targetNodeId) || '').trim();
  const viaNodeId = req.body && req.body.viaNodeId ? String(req.body.viaNodeId).trim() : null;
  const excludedSegmentIds = Array.isArray(req.body && req.body.excludedSegmentIds)
    ? req.body.excludedSegmentIds.map((v) => String(v))
    : [];
  const maxPaths = Number(req.body && req.body.maxPaths) || 5;

  if (!originNodeId || !targetNodeId) {
    res.status(400).json({ error: 'Titik asal dan titik akhir wajib dipilih.' });
    return;
  }
  if (originNodeId === targetNodeId) {
    res.status(400).json({ error: 'Titik asal dan titik akhir tidak boleh sama.' });
    return;
  }

  const { segments } = await loadAllNetworkData();
  const [spliceRows] = await pool.query(
    'SELECT node_id AS nodeId, segment_a_id AS segmentAId, segment_b_id AS segmentBId, status FROM core_splices'
  );
  const paths = findAutoConnectedPaths({
    originNodeId,
    targetNodeId,
    segments,
    viaNodeId,
    excludedSegmentIds,
    splices: spliceRows,
    maxPaths,
  });
  res.json({ paths });
}));

// --- MULTI-SEGMENT OTDR TRACE ---
app.post('/api/trace-cut', requireAuth, wrap(async (req, res) => {
  const originNodeId = String((req.body && req.body.originNodeId) || '').trim();
  const routeId = req.body && req.body.routeId ? String(req.body.routeId) : null;
  const direction = req.body && req.body.direction === 'backward' ? 'backward' : 'forward';
  const otdrDistanceKm = Number(req.body && req.body.otdrDistanceKm);
  if (!Number.isFinite(otdrDistanceKm) || otdrDistanceKm < 0) {
    res.status(400).json({ error: 'Jarak OTDR harus berupa angka positif (KM).' });
    return;
  }

  const { nodes, segments, routes } = await loadAllNetworkData();
  let segmentIds = Array.isArray(req.body && req.body.segmentIds)
    ? req.body.segmentIds.map((v) => String(v))
    : [];
  let routeName = 'Jalur Kustom';
  if (routeId) {
    const found = routes.find((r) => r.id === routeId);
    if (found) {
      segmentIds = found.segmentIds;
      routeName = found.name;
    }
  }

  const result = traceOtdrCutAlongChain({
    originNodeId,
    segmentIds,
    otdrDistanceKm,
    nodes,
    segments,
    routeId,
    routeName,
    direction,
  });
  res.json(result);
}));

// --- INCIDENTS & REPORTS ---
app.post('/api/incidents', requireAuth, wrap(async (req, res) => {
  const { nodes, segments, routes } = await loadAllNetworkData();
  const originNodeId = String((req.body && req.body.originNodeId) || '').trim();
  const routeId = req.body && req.body.routeId ? String(req.body.routeId) : null;
  const direction = req.body && req.body.direction === 'backward' ? 'backward' : 'forward';
  const otdrDistanceKm = Number(req.body && req.body.otdrDistanceKm);
  const segIds = Array.isArray(req.body && req.body.segmentIdsChecked)
    ? req.body.segmentIdsChecked.map((v) => String(v))
    : [];

  const trace = traceOtdrCutAlongChain({
    originNodeId,
    segmentIds: segIds,
    otdrDistanceKm,
    nodes,
    segments,
    routeId,
    routeName: (routes.find((r) => r.id === routeId) || {}).name || 'Jalur Kustom',
    direction,
  });

  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const [cntRows] = await pool.query('SELECT COUNT(*) AS cnt FROM fiber_cut_events');
  const ticketCode = `TFC-${dateStr}-${String(Number(cntRows[0].cnt) + 1).padStart(3, '0')}`;
  const affectedCores = String((req.body && req.body.affectedCores) || 'Core belum ditentukan').trim();
  const technicianName = String((req.body && req.body.technicianName) || 'Tim Lapangan').trim();
  const rootCause = String((req.body && req.body.rootCause) || '').trim();
  const severity = ['critical', 'major', 'minor'].includes(req.body && req.body.severity)
    ? req.body.severity
    : 'critical';

  const tgCfg = await getTelegramConfigInternal();
  let telegramSent = 0;
  let telegramError;
  if ((req.body && req.body.sendTelegram) || (tgCfg.autoAlertOnCut && tgCfg.botToken && tgCfg.chatId)) {
    const msg = [
      `<b>ALERT FIBER CUT — ${ticketCode}</b>`,
      `Segmen: ${trace.cutSegmentCode} (${trace.cutSegmentName})`,
      `Asal OTDR: ${trace.originNodeName}`,
      `Jarak OTDR: ${trace.otdrDistanceKm.toFixed(3)} KM / Total: ${trace.totalChainKm.toFixed(3)} KM`,
      `Offset Segmen: +${trace.offsetInsideSegmentKm.toFixed(3)} KM`,
      `Core: ${affectedCores}`,
      `Koordinat: ${trace.lat.toFixed(6)}, ${trace.lng.toFixed(6)}`,
      `Google Maps: ${trace.googleMapsUrl}`,
      `Teknisi: ${technicianName}`,
    ].join('\n');
    const tg = await sendTelegramMessage(tgCfg.botToken, tgCfg.chatId, msg);
    telegramSent = tg.ok ? 1 : 0;
    telegramError = tg.error;
  }

  const [result] = await pool.execute(
    `INSERT INTO fiber_cut_events
     (ticket_code, route_id, origin_node_id, cut_segment_id, otdr_distance_km, total_chain_km, offset_in_segment_km,
      cut_lat, cut_lng, google_maps_url, affected_cores, severity, status, technician_name, root_cause, telegram_sent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    [
      ticketCode,
      routeId ? Number(routeId) : null,
      Number(originNodeId),
      Number(trace.cutSegmentId),
      trace.otdrDistanceKm,
      trace.totalChainKm,
      trace.offsetInsideSegmentKm,
      trace.lat,
      trace.lng,
      trace.googleMapsUrl,
      affectedCores,
      severity,
      technicianName,
      rootCause,
      telegramSent,
    ]
  );

  await pool.execute("UPDATE cable_segments SET status = 'cut' WHERE id = ?", [Number(trace.cutSegmentId)]);

  res.status(201).json({
    incident: {
      id: String(result.insertId),
      ticketCode,
      telegramSent: Boolean(telegramSent),
    },
    telegramError,
  });
}));

app.put('/api/incidents/:id', requireAuth, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [rows] = await pool.execute('SELECT * FROM fiber_cut_events WHERE id = ? LIMIT 1', [id]);
  const existing = rows[0];
  if (!existing) {
    res.status(404).json({ error: 'Tiket insiden tidak ditemukan.' });
    return;
  }
  const nextStatus =
    req.body && ALLOWED_INCIDENT_STATUS.has(req.body.status) ? req.body.status : existing.status;
  const tech =
    req.body && req.body.technicianName !== undefined
      ? String(req.body.technicianName).trim()
      : existing.technician_name;
  const cause =
    req.body && req.body.rootCause !== undefined ? String(req.body.rootCause).trim() : existing.root_cause;
  const notes =
    req.body && req.body.actionNotes !== undefined ? String(req.body.actionNotes).trim() : existing.action_notes;

  await pool.execute(
    `UPDATE fiber_cut_events
     SET status=?, technician_name=?, root_cause=?, action_notes=?,
         resolved_at = CASE WHEN ? = 'resolved' THEN COALESCE(resolved_at, NOW()) ELSE NULL END
     WHERE id=?`,
    [nextStatus, tech, cause, notes, nextStatus, id]
  );

  if (nextStatus === 'resolved') {
    const [openCheck] = await pool.execute(
      "SELECT id FROM fiber_cut_events WHERE cut_segment_id = ? AND status <> 'resolved' LIMIT 1",
      [existing.cut_segment_id]
    );
    if (openCheck.length === 0) {
      await pool.execute("UPDATE cable_segments SET status = 'active' WHERE id = ?", [existing.cut_segment_id]);
    }
    const tgCfg = await getTelegramConfigInternal();
    if (tgCfg.autoAlertOnResolve && tgCfg.botToken && tgCfg.chatId) {
      await sendTelegramMessage(
        tgCfg.botToken,
        tgCfg.chatId,
        `<b>RESOLVED — ${existing.ticket_code}</b>\nPerbaikan selesai. Teknisi: ${tech}\nCatatan: ${notes || '-'}`
      );
    }
  }
  res.json({ id: String(id), status: nextStatus });
}));

// --- KMZ / KML IMPORT ---
app.post('/api/import-geo', requireAuth, wrap(async (req, res) => {
  const importedNodes = Array.isArray(req.body && req.body.points) ? req.body.points.slice(0, 100) : [];
  const importedLines = Array.isArray(req.body && req.body.lines) ? req.body.lines.slice(0, 100) : [];
  const conn = await pool.getConnection();
  let createdNodesCount = 0;
  let createdSegmentsCount = 0;

  try {
    await conn.beginTransaction();
    const [existingNodeRows] = await conn.query('SELECT id, latitude, longitude FROM network_nodes');
    const allNodePts = existingNodeRows.map((n) => ({
      id: Number(n.id),
      lat: Number(n.latitude),
      lng: Number(n.longitude),
    }));

    const stamp = Date.now().toString(36).toUpperCase().slice(-4);

    for (let i = 0; i < importedNodes.length; i += 1) {
      const pt = importedNodes[i];
      const lat = Number(pt && pt.lat);
      const lng = Number(pt && pt.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const typeCand = String((pt && pt.inferredType) || 'JB').toUpperCase();
      const type = ALLOWED_NODE_TYPES.has(typeCand) ? typeCand : 'JB';
      const code = `${type}-KML-${stamp}${String(i + 1).padStart(2, '0')}`;
      const [result] = await conn.execute(
        `INSERT INTO network_nodes (node_code, name, node_type, latitude, longitude, address, description, can_be_otdr_origin)
         VALUES (?, ?, ?, ?, ?, 'Diimpor dari KML/KMZ', ?, 1)`,
        [code, String((pt && pt.name) || 'Titik KML').slice(0, 100), type, lat, lng, String((pt && pt.description) || '').slice(0, 200)]
      );
      allNodePts.push({ id: result.insertId, lat, lng });
      createdNodesCount += 1;
    }

    const findOrCreateNode = async (pt, label, idx) => {
      let best = null;
      let bestDist = Infinity;
      for (const n of allNodePts) {
        const d = haversineKm({ lat: n.lat, lng: n.lng }, pt);
        if (d < bestDist) {
          bestDist = d;
          best = n;
        }
      }
      if (best && bestDist <= 0.15) return best.id;
      const code = `JB-A-${stamp}${String(idx).padStart(2, '0')}`;
      const [result] = await conn.execute(
        `INSERT INTO network_nodes (node_code, name, node_type, latitude, longitude, address, description, can_be_otdr_origin)
         VALUES (?, ?, 'JB', ?, ?, 'Auto-node KML/KMZ', 'Titik otomatis ujung garis KML/KMZ', 1)`,
        [code, label.slice(0, 100), pt.lat, pt.lng]
      );
      allNodePts.push({ id: result.insertId, lat: pt.lat, lng: pt.lng });
      createdNodesCount += 1;
      return result.insertId;
    };

    let autoIdx = 1;
    for (let i = 0; i < importedLines.length; i += 1) {
      const line = importedLines[i];
      const pts = Array.isArray(line && line.points)
        ? line.points
            .map((p) => ({ lat: Number(p && p.lat), lng: Number(p && p.lng) }))
            .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        : [];
      if (pts.length < 2) continue;

      const lineName = String((line && line.name) || `Segmen KML ${i + 1}`).slice(0, 120);
      const fromId = await findOrCreateNode(pts[0], `Awal ${lineName}`, autoIdx++);
      const toId = await findOrCreateNode(pts[pts.length - 1], `Akhir ${lineName}`, autoIdx++);
      if (fromId === toId) continue;

      const geoLen = calculatePolylineLengthKm(pts);
      const segCode = `SEG-K-${stamp}${String(i + 1).padStart(2, '0')}`;
      const cap = Math.min(144, Math.max(2, Number((line && line.cableCapacity) || 24)));
      const [segRes] = await conn.execute(
        `INSERT INTO cable_segments
         (segment_code, name, from_node_id, to_node_id, cable_type, installation_type, cable_capacity, geo_length_km, slack_km, status, source_import, notes)
         VALUES (?, ?, ?, ?, 'Backbone', 'Aerial', ?, ?, 0.03, 'active', 'kmz', ?)`,
        [segCode, lineName, fromId, toId, cap, geoLen, String((line && line.description) || 'Impor KMZ/KML').slice(0, 200)]
      );
      await insertSegmentCoordinates(conn, segRes.insertId, pts);
      await seedCoresForSegment(conn, segRes.insertId, cap);
      createdSegmentsCount += 1;
    }

    await conn.execute(
      `INSERT INTO import_logs (filename, file_type, nodes_created, segments_created)
       VALUES ('upload.kmz', 'kmz', ?, ?)`,
      [createdNodesCount, createdSegmentsCount]
    );
    await conn.commit();
    res.status(201).json({ createdNodesCount, createdSegmentsCount });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

// --- TELEGRAM ---
app.put('/api/telegram/config', requireAuth, wrap(async (req, res) => {
  const current = await getTelegramConfigInternal();
  const nextToken =
    req.body && typeof req.body.botToken === 'string' && req.body.botToken.trim()
      ? req.body.botToken.trim()
      : current.botToken;
  const nextChat =
    req.body && typeof req.body.chatId === 'string' && req.body.chatId.trim()
      ? req.body.chatId.trim()
      : current.chatId;
  const autoCut =
    req.body && typeof req.body.autoAlertOnCut === 'boolean' ? (req.body.autoAlertOnCut ? 1 : 0) : current.autoAlertOnCut ? 1 : 0;
  const autoRes =
    req.body && typeof req.body.autoAlertOnResolve === 'boolean'
      ? req.body.autoAlertOnResolve
        ? 1
        : 0
      : current.autoAlertOnResolve
      ? 1
      : 0;

  await pool.execute(
    `INSERT INTO telegram_settings (id, bot_token_enc, chat_id, auto_alert_cut, auto_alert_resolve)
     VALUES (1, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       bot_token_enc = VALUES(bot_token_enc),
       chat_id = VALUES(chat_id),
       auto_alert_cut = VALUES(auto_alert_cut),
       auto_alert_resolve = VALUES(auto_alert_resolve)`,
    [nextToken, nextChat, autoCut, autoRes]
  );

  const refreshed = await getTelegramConfigInternal();
  res.json(maskTelegramConfig(refreshed));
}));

app.post('/api/telegram/send', requireAuth, wrap(async (req, res) => {
  const message = String((req.body && req.body.message) || '').trim();
  if (!message) {
    res.status(400).json({ error: 'Isi pesan tidak boleh kosong.' });
    return;
  }
  const cfg = await getTelegramConfigInternal();
  const result = await sendTelegramMessage(cfg.botToken, cfg.chatId, message);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ ok: true, lastSentAt: new Date().toISOString() });
}));

// Global sanitized error handler
app.use((err, _req, res, _next) => {
  console.error('[tracer_fiber_cut]', err);
  res.status(400).json({
    error: err && err.message && !err.sql ? err.message : 'Terjadi kesalahan pada server atau database MySQL.',
  });
});

ensureSessionsTable()
  .then(() => {
    console.log('[tracer_fiber_cut] tabel user_sessions MySQL siap digunakan.');
  })
  .catch((err) => {
    console.error('[tracer_fiber_cut] gagal membuat tabel user_sessions:', err.message);
  });

app.listen(PORT, '127.0.0.1', () => {
  console.log(`tracer_fiber_cut backend (MySQL) running on http://127.0.0.1:${PORT} (Node ${process.version})`);
});
