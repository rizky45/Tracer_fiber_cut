export const MYSQL_SCHEMA_SQL = `-- =====================================================================
-- SKEMA DATABASE MYSQL / MARIADB TERORMALISASI: tracer_fiber_cut
-- Kompatibel: MariaDB 10.5+ / MySQL 8.0+ (Raspberry Pi 3 Offline Server)
-- Penyimpanan: 100% MySQL (tanpa file JSON / localStorage / NoSQL lain)
-- =====================================================================

CREATE DATABASE IF NOT EXISTS tracer_fiber_cut
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE tracer_fiber_cut;

-- 1. Autentikasi Admin & Operator Lapangan (RBAC)
CREATE TABLE users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(100) NOT NULL,
  password_hash VARCHAR(255) NOT NULL, -- bcrypt / scrypt salt:hash
  role ENUM('admin', 'teknis') NOT NULL DEFAULT 'teknis',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- 2. Titik Node Jaringan (DC, OLT, ODC, JB Dome, Shelter, Kantor Cabang)
CREATE TABLE network_nodes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  node_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  node_type ENUM('DC', 'OLT', 'ODC', 'JB', 'SHELTER', 'CABANG') NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  address VARCHAR(255) NULL,
  description TEXT NULL,
  can_be_otdr_origin TINYINT(1) NOT NULL DEFAULT 1,
  created_by INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_node_type (node_type),
  INDEX idx_node_coords (latitude, longitude),
  CONSTRAINT fk_nodes_user FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- 3. Segmen Kabel Fiber Optik (A -> ODC, ODC -> B, ODC -> C, JB -> Shelter)
CREATE TABLE cable_segments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  segment_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  from_node_id INT UNSIGNED NOT NULL,
  to_node_id INT UNSIGNED NOT NULL,
  cable_type ENUM('Feeder', 'Backbone', 'Branch') NOT NULL DEFAULT 'Backbone',
  installation_type ENUM('Aerial', 'Underground', 'Duct') NOT NULL DEFAULT 'Aerial',
  cable_capacity SMALLINT UNSIGNED NOT NULL DEFAULT 24,
  geo_length_km DECIMAL(10, 4) NOT NULL DEFAULT 0.0000,
  slack_km DECIMAL(8, 4) NOT NULL DEFAULT 0.0000,
  total_length_km DECIMAL(10, 4) GENERATED ALWAYS AS (geo_length_km + slack_km) STORED,
  status ENUM('active', 'warning', 'cut', 'maintenance') NOT NULL DEFAULT 'active',
  source_import ENUM('manual_map', 'kml', 'kmz') NOT NULL DEFAULT 'manual_map',
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_seg_from (from_node_id),
  INDEX idx_seg_to (to_node_id),
  INDEX idx_seg_status (status),
  CONSTRAINT fk_seg_from FOREIGN KEY (from_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_seg_to FOREIGN KEY (to_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 4. Titik Koordinat Polyline tiap Segmen (terurut seq_order)
CREATE TABLE segment_coordinates (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  segment_id INT UNSIGNED NOT NULL,
  seq_order INT UNSIGNED NOT NULL,
  latitude DECIMAL(10, 7) NOT NULL,
  longitude DECIMAL(10, 7) NOT NULL,
  distance_from_start_km DECIMAL(10, 4) NOT NULL DEFAULT 0.0000,
  UNIQUE KEY uq_seg_seq (segment_id, seq_order),
  INDEX idx_seg_coord_order (segment_id, seq_order),
  CONSTRAINT fk_coord_segment FOREIGN KEY (segment_id) REFERENCES cable_segments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 5. Jalur Backbone Berantai / Multi-Segmen (Tanpa menggandakan segmen lain)
CREATE TABLE backbone_routes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  route_code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  origin_node_id INT UNSIGNED NOT NULL,
  destination_node_id INT UNSIGNED NOT NULL,
  description TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_route_origin FOREIGN KEY (origin_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_route_dest FOREIGN KEY (destination_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 6. Relasi Berurutan Segmen pada tiap Rute Aktif (M:N dengan urutan seq_order)
CREATE TABLE route_segments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  route_id INT UNSIGNED NOT NULL,
  segment_id INT UNSIGNED NOT NULL,
  seq_order SMALLINT UNSIGNED NOT NULL,
  is_reversed TINYINT(1) NOT NULL DEFAULT 0, -- 1 jika traverse dari to_node -> from_node
  UNIQUE KEY uq_route_seg (route_id, segment_id),
  UNIQUE KEY uq_route_seq (route_id, seq_order),
  CONSTRAINT fk_rs_route FOREIGN KEY (route_id) REFERENCES backbone_routes(id) ON DELETE CASCADE,
  CONSTRAINT fk_rs_segment FOREIGN KEY (segment_id) REFERENCES cable_segments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 7. Pendataan Core per Core Kabel Backbone (TIA/EIA-598-D 12 Warna)
CREATE TABLE fiber_cores (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  segment_id INT UNSIGNED NOT NULL,
  core_number SMALLINT UNSIGNED NOT NULL,
  tube_number TINYINT UNSIGNED NOT NULL,
  tube_color VARCHAR(20) NOT NULL,
  core_color VARCHAR(20) NOT NULL,
  status ENUM('active', 'spare', 'cut', 'reserved', 'damaged') NOT NULL DEFAULT 'spare',
  circuit_name VARCHAR(100) NULL,
  customer_or_link VARCHAR(150) NULL,
  attenuation_db DECIMAL(6, 2) NULL,
  destination_note VARCHAR(255) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_segment_core (segment_id, core_number),
  INDEX idx_core_status (status),
  CONSTRAINT fk_core_segment FOREIGN KEY (segment_id) REFERENCES cable_segments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 8. Log Insiden Fiber Cut & Laporan Rekapitulasi Pemeliharaan Harian
CREATE TABLE fiber_cut_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ticket_code VARCHAR(40) NOT NULL UNIQUE,
  route_id INT UNSIGNED NULL,
  origin_node_id INT UNSIGNED NOT NULL,
  cut_segment_id INT UNSIGNED NOT NULL,
  otdr_distance_km DECIMAL(10, 4) NOT NULL,
  total_chain_km DECIMAL(10, 4) NOT NULL,
  offset_in_segment_km DECIMAL(10, 4) NOT NULL,
  cut_lat DECIMAL(10, 7) NOT NULL,
  cut_lng DECIMAL(10, 7) NOT NULL,
  google_maps_url VARCHAR(255) NOT NULL,
  affected_cores VARCHAR(255) NULL,
  severity ENUM('critical', 'major', 'minor') NOT NULL DEFAULT 'critical',
  status ENUM('open', 'dispatch', 'splicing', 'resolved') NOT NULL DEFAULT 'open',
  technician_name VARCHAR(120) NULL,
  root_cause TEXT NULL,
  action_notes TEXT NULL,
  telegram_sent TINYINT(1) NOT NULL DEFAULT 0,
  reported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  INDEX idx_cut_date (reported_at),
  INDEX idx_cut_status (status),
  CONSTRAINT fk_cut_route FOREIGN KEY (route_id) REFERENCES backbone_routes(id) ON DELETE SET NULL,
  CONSTRAINT fk_cut_origin FOREIGN KEY (origin_node_id) REFERENCES network_nodes(id) ON DELETE RESTRICT,
  CONSTRAINT fk_cut_segment FOREIGN KEY (cut_segment_id) REFERENCES cable_segments(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- 9. Konfigurasi Bot Telegram & Log Pengiriman
CREATE TABLE telegram_settings (
  id TINYINT UNSIGNED PRIMARY KEY DEFAULT 1,
  bot_token_enc VARCHAR(255) NULL, -- Dienkripsi AES-256 atau dibaca dari .env
  chat_id VARCHAR(64) NULL,
  auto_alert_cut TINYINT(1) NOT NULL DEFAULT 1,
  auto_alert_resolve TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE import_logs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(180) NOT NULL,
  file_type ENUM('kml', 'kmz') NOT NULL,
  nodes_created INT UNSIGNED NOT NULL DEFAULT 0,
  segments_created INT UNSIGNED NOT NULL DEFAULT 0,
  imported_by INT UNSIGNED NULL,
  imported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_import_user FOREIGN KEY (imported_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- VIEW: Total panjang berantai tiap rute tanpa duplikasi segmen
CREATE OR REPLACE VIEW v_route_total_length AS
SELECT
  r.id AS route_id,
  r.route_code,
  r.name AS route_name,
  COUNT(rs.segment_id) AS segment_count,
  ROUND(SUM(s.total_length_km), 4) AS total_chain_km
FROM backbone_routes r
JOIN route_segments rs ON rs.route_id = r.id
JOIN cable_segments s ON s.id = rs.segment_id
GROUP BY r.id, r.route_code, r.name;

-- VIEW: Analitik ketersediaan core per segmen
CREATE OR REPLACE VIEW v_core_availability AS
SELECT
  s.id AS segment_id,
  s.segment_code,
  s.name AS segment_name,
  s.cable_capacity,
  SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active_cores,
  SUM(CASE WHEN c.status = 'spare' THEN 1 ELSE 0 END) AS spare_cores,
  SUM(CASE WHEN c.status = 'reserved' THEN 1 ELSE 0 END) AS reserved_cores,
  SUM(CASE WHEN c.status IN ('cut', 'damaged') THEN 1 ELSE 0 END) AS fault_cores
FROM cable_segments s
LEFT JOIN fiber_cores c ON c.segment_id = s.id
GROUP BY s.id, s.segment_code, s.name, s.cable_capacity;
`;

export const DIRECTORY_STRUCTURE = `/var/www/html/tracer_fiber_cut/
├── backend/                          # Node.js v16.20.2 + Express + mysql2
│   ├── src/
│   │   ├── config/
│   │   │   ├── database.js           # Pool koneksi MySQL lokal (127.0.0.1:3306)
│   │   │   └── env.js                # Loader dotenv + validasi variabel
│   │   ├── middleware/
│   │   │   ├── authMiddleware.js     # Verifikasi JWT Bearer untuk Admin/Mobile API
│   │   │   └── uploadMiddleware.js   # Multer validasi .kml / .kmz (max 10 MB)
│   │   ├── services/
│   │   │   ├── geoService.js         # Haversine KM + interpolasi OTDR multi-segmen
│   │   │   ├── kmzService.js         # Ekstraksi AdmZip + fast-xml-parser KML
│   │   │   └── telegramService.js    # Notifikasi bot Telegram (auto-retry queue)
│   │   ├── controllers/
│   │   │   ├── authController.js     # Login scrypt/bcrypt + RBAC
│   │   │   ├── nodeController.js     # CRUD DC / OLT / ODC / JB / Shelter
│   │   │   ├── segmentController.js  # CRUD segmen + polyline koordinat
│   │   │   ├── routeController.js    # Konfigurasi percabangan multi-segmen
│   │   │   ├── coreController.js     # Pendataan core per core (TIA-598-D)
│   │   │   ├── traceController.js    # Endpoint pelacakan fiber cut OTDR
│   │   │   └── reportController.js   # Rekapitulasi harian & ekspor CSV
│   │   ├── routes/
│   │   │   └── api.js                # Router /api/v1/* (Web + Mobile App)
│   │   └── server.js                 # Entry point Express port 3001
│   ├── tests/
│   │   ├── geoService.test.js        # Unit test Haversine & multi-segmen
│   │   └── traceApi.test.js          # Integration test Supertest + MySQL test DB
│   ├── .env                          # Kredensial DB & Telegram (chmod 600)
│   ├── ecosystem.config.js           # Konfigurasi PM2 untuk Raspberry Pi 3
│   └── package.json                  # Dependency kompatibel Node 16.20.2 / npm 8.19.4
├── frontend/                         # Build statis React + Vite + Leaflet OSM
│   ├── dist/                         # Output build yang disajikan Apache2 langsung
│   └── src/                          # Source React + OpenStreetMap + Charts
├── tiles/                            # (Opsional Offline) Tile OpenStreetMap lokal
│   └── {z}/{x}/{y}.png               # Area operasional ter-cache (tanpa internet)
├── database/
│   ├── schema_tracer_fiber_cut.sql   # Skema tabel terormalisasi + view
│   └── backup_daily.sh               # Cronjob mysqldump harian (rotasi 14 hari)
├── devops/
│   ├── apache2/
│   │   └── tracer_fiber_cut.conf     # VirtualHost + ReverseProxy /api -> :3001
│   └── systemd/
│       └── pm2-pi.service            # Auto-start saat Raspberry Pi 3 reboot
└── docs/
    ├── API_MOBILE.md
    ├── PANDUAN_OPERATOR_LAPANGAN.md
    └── TROUBLESHOOTING.md`;

export const BACKEND_RPI3_CODE = `// backend/src/config/database.js (Node.js v16.20.2 + mysql2/promise)
const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE || 'tracer_fiber_cut',
  waitForConnections: true,
  connectionLimit: 6, // Hemat RAM pada Raspberry Pi 3 (1 GB RAM)
  queueLimit: 20,
  decimalNumbers: true,
});

module.exports = pool;

// -------------------------------------------------------------------
// backend/src/services/geoService.js (Multi-Segment OTDR Interpolation)
// -------------------------------------------------------------------
const R_KM = 6371.0088;

function haversineKm(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return R_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function interpolateOnSegment(points, offsetKm, slackKm = 0) {
  let geoTotal = 0;
  for (let i = 0; i < points.length - 1; i++) {
    geoTotal += haversineKm(points[i], points[i + 1]);
  }
  const effectiveTotal = geoTotal + slackKm;
  const targetGeoKm = effectiveTotal > 0 ? (offsetKm / effectiveTotal) * geoTotal : 0;

  let walked = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const leg = haversineKm(points[i], points[i + 1]);
    if (walked + leg >= targetGeoKm || i === points.length - 2) {
      const ratio = leg > 0 ? Math.min(1, Math.max(0, (targetGeoKm - walked) / leg)) : 0;
      return {
        lat: Number((points[i].lat + (points[i + 1].lat - points[i].lat) * ratio).toFixed(6)),
        lng: Number((points[i].lng + (points[i + 1].lng - points[i].lng) * ratio).toFixed(6)),
      };
    }
    walked += leg;
  }
  return points[points.length - 1];
}

// backend/src/controllers/traceController.js
// Query berantai hanya menjumlahkan segmen yang ada di route_segments (tanpa duplikasi cabang lain)
async function traceFromDatabase(pool, { originNodeId, segmentIds, otdrDistanceKm }) {
  const uniqueIds = [...new Set(segmentIds)];
  const placeholders = uniqueIds.map(() => '?').join(',');
  const [segments] = await pool.query(
    \`SELECT * FROM cable_segments WHERE id IN (\${placeholders})\`,
    uniqueIds
  );
  const [coords] = await pool.query(
    \`SELECT segment_id, latitude AS lat, longitude AS lng
     FROM segment_coordinates
     WHERE segment_id IN (\${placeholders})
     ORDER BY segment_id, seq_order ASC\`,
    uniqueIds
  );
  // Urutkan sesuai active chain, validasi from_node_id <-> to_node_id, lalu interpolasi
  // ...return { cutSegmentId, offsetKm, lat, lng, googleMapsUrl };
}`;

export const APACHE2_CONFIG = `# /etc/apache2/sites-available/tracer_fiber_cut.conf
<VirtualHost *:80>
    ServerName tracer-fiber.local
    DocumentRoot /var/www/html/tracer_fiber_cut/frontend/dist

    <Directory /var/www/html/tracer_fiber_cut/frontend/dist>
        Options -Indexes +FollowSymLinks
        AllowOverride All
        Require all granted
        # Fallback SPA React Router
        RewriteEngine On
        RewriteCond %{REQUEST_FILENAME} !-f
        RewriteCond %{REQUEST_FILENAME} !-d
        RewriteRule . /index.html [L]
    </Directory>

    # Serve tile OpenStreetMap lokal (mode offline penuh tanpa internet)
    Alias /tiles /var/www/html/tracer_fiber_cut/tiles
    <Directory /var/www/html/tracer_fiber_cut/tiles>
        Require all granted
        Header set Cache-Control "public, max-age=2592000"
    </Directory>

    # Reverse Proxy ke Backend Express (Node 16.20.2 / PM2 di port 3001)
    ProxyPreserveHost On
    ProxyPass /api http://127.0.0.1:3001/api
    ProxyPassReverse /api http://127.0.0.1:3001/api

    # Batas upload KMZ/KML 12 MB
    LimitRequestBody 12582880

    ErrorLog \${APACHE_LOG_DIR}/tracer_fiber_cut_error.log
    CustomLog \${APACHE_LOG_DIR}/tracer_fiber_cut_access.log combined
</VirtualHost>`;

export const INSTALL_RPI3_GUIDE = `# 1. Persiapan Sistem Raspberry Pi OS (32-bit/64-bit)
sudo apt update && sudo apt upgrade -y
sudo apt install -y apache2 mariadb-server git curl build-essential

# 2. Aktifkan modul Apache2 yang diperlukan
sudo a2enmod rewrite proxy proxy_http headers
sudo systemctl enable apache2 mariadb

# 3. Instal Node.js v16.20.2 & npm v8.19.4 via NVM
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
source ~/.bashrc
nvm install 16.20.2
nvm use 16.20.2
nvm alias default 16.20.2
node -v   # pastikan v16.20.2
npm -v    # pastikan 8.19.4

# 4. Amankan MariaDB / MySQL & Impor Skema tracer_fiber_cut
sudo mysql_secure_installation
sudo mysql -u root -p <<'SQL'
CREATE DATABASE tracer_fiber_cut CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'tfc_user'@'localhost' IDENTIFIED BY 'GANTI_PASSWORD_KUAT_DISINI';
GRANT ALL PRIVILEGES ON tracer_fiber_cut.* TO 'tfc_user'@'localhost';
FLUSH PRIVILEGES;
SQL
mysql -u tfc_user -p tracer_fiber_cut < /var/www/html/tracer_fiber_cut/database/schema_tracer_fiber_cut.sql

# 5. Setup Backend Express + PM2 (Hemat RAM untuk Raspberry Pi 3 1GB)
cd /var/www/html/tracer_fiber_cut/backend
npm ci --omit=dev
cp .env.example .env && chmod 600 .env
# Batasi heap Node 16 agar Pi 3 stabil: max-old-space-size=384
npm install -g pm2
pm2 start ecosystem.config.js --env production
pm2 save
pm2 startup systemd   # jalankan perintah output yang muncul

# 6. Aktifkan VirtualHost Apache2
sudo cp /var/www/html/tracer_fiber_cut/devops/apache2/tracer_fiber_cut.conf /etc/apache2/sites-available/
sudo a2dissite 000-default.conf
sudo a2ensite tracer_fiber_cut.conf
sudo apache2ctl configtest
sudo systemctl restart apache2

# 7. Backup Harian MySQL Otomatis (Crontab jam 02:00)
# 0 2 * * * /var/www/html/tracer_fiber_cut/database/backup_daily.sh`;

export const MOBILE_API_DOCS = [
  {
    method: 'POST',
    path: '/api/auth/login',
    auth: 'Publik',
    desc: 'Login aplikasi mobile teknisi/admin untuk mendapatkan Bearer Token (valid 12 jam).',
    request: `{
  "username": "admin",
  "password": "********"
}`,
    response: `{
  "token": "eyJzdWIiOiJhZG1pbiIsImlhdCI6...<hmac>",
  "username": "admin"
}`,
  },
  {
    method: 'GET',
    path: '/api/bootstrap',
    auth: 'Bearer Token',
    desc: 'Sinkronisasi offline awal seluruh node (DC/OLT/ODC/JB), segmen kabel, rute berantai, core, dan insiden aktif.',
    request: '// Tanpa body (Header: Authorization: Bearer <token>)',
    response: `{
  "nodes": [ { "id": "node-dc-kuningan", "code": "DC-KNG-01", "type": "DC", "lat": -6.23834, "lng": 106.82615 } ],
  "segments": [ { "id": "seg-a-jb1", "code": "SEG-01", "lengthKm": 2.38, "cableCapacity": 48 } ],
  "routes": [ { "id": "route-dc-bintaro", "totalLengthKm": 9.84, "segmentIds": ["seg-a-jb1","seg-jb1-odc1","seg-odc1-kby","seg-kby-btr"] } ]
}`,
  },
  {
    method: 'POST',
    path: '/api/trace-cut',
    auth: 'Bearer Token',
    desc: 'Hitung koordinat GPS titik putus kabel fiber dari pembacaan OTDR (KM) sepanjang jalur multi-segmen aktif tanpa menggandakan cabang lain.',
    request: `{
  "originNodeId": "node-dc-kuningan",
  "routeId": "route-dc-bintaro",
  "otdrDistanceKm": 8.65
}`,
    response: `{
  "totalChainKm": 9.84,
  "cutSegmentCode": "SEG-04",
  "cutSegmentName": "Cabang Shelter Kebayoran – Bintaro",
  "offsetInsideSegmentKm": 2.15,
  "lat": -6.25918,
  "lng": 106.76895,
  "googleMapsUrl": "https://www.google.com/maps?q=-6.259180,106.768950"
}`,
  },
  {
    method: 'POST',
    path: '/api/incidents',
    auth: 'Bearer Token',
    desc: 'Buat tiket gangguan fiber cut dari lapangan sekaligus memicu alert otomatis ke Bot Telegram grup NOC.',
    request: `{
  "originNodeId": "node-dc-kuningan",
  "routeId": "route-dc-bintaro",
  "segmentIdsChecked": ["seg-a-jb1","seg-jb1-odc1","seg-odc1-kby","seg-kby-btr"],
  "otdrDistanceKm": 8.65,
  "affectedCores": "Core 1-4 (Tube 1 Biru)",
  "technicianName": "Raka Pratama",
  "sendTelegram": true
}`,
    response: `{
  "incident": { "ticketCode": "TFC-20261221-004", "status": "open", "telegramSent": true }
}`,
  },
  {
    method: 'PUT',
    path: '/api/incidents/:id',
    auth: 'Bearer Token',
    desc: 'Perbarui progres perbaikan di lapangan (open -> dispatch -> splicing -> resolved) & otomatis pulihkan status segmen.',
    request: `{
  "status": "resolved",
  "rootCause": "Kabel putus akibat galian proyek",
  "actionNotes": "Re-splicing selesai, redaman -0.19 dB"
}`,
    response: `{
  "id": "inc-001",
  "status": "resolved",
  "resolvedAt": "2026-12-21T11:20:00Z"
}`,
  },
];

export const UNIT_AND_INTEGRATION_TESTS = `// tests/geoService.test.js (Jest Unit Test)
const { haversineKm, traceOtdrCutAlongChain } = require('../src/services/geoService');

describe('Multi-Segment OTDR & Haversine Engine', () => {
  test('menghitung panjang A -> ODC -> B tanpa menjumlahkan cabang ODC -> C', () => {
    const nodes = [
      { id: 'A', name: 'DC', lat: -6.20, lng: 106.80 },
      { id: 'ODC', name: 'ODC-1', lat: -6.21, lng: 106.80 },
      { id: 'B', name: 'Shelter B', lat: -6.22, lng: 106.80 },
      { id: 'C', name: 'Shelter C', lat: -6.21, lng: 106.82 },
    ];
    const segments = [
      { id: 's1', code: 'S1', fromNodeId: 'A', toNodeId: 'ODC', lengthKm: 1.11, slackKm: 0, points: [nodes[0], nodes[1]] },
      { id: 's2', code: 'S2', fromNodeId: 'ODC', toNodeId: 'B', lengthKm: 1.11, slackKm: 0, points: [nodes[1], nodes[2]] },
      { id: 's3', code: 'S3', fromNodeId: 'ODC', toNodeId: 'C', lengthKm: 2.21, slackKm: 0, points: [nodes[1], nodes[3]] },
    ];
    const res = traceOtdrCutAlongChain({
      originNodeId: 'A',
      segmentIds: ['s1', 's2'],
      otdrDistanceKm: 1.66,
      nodes,
      segments,
    });
    expect(res.totalChainKm).toBeCloseTo(2.22, 2); // S3 tidak ikut dijumlahkan
    expect(res.cutSegmentId).toBe('s2');
    expect(res.offsetInsideSegmentKm).toBeCloseTo(0.55, 2);
    expect(res.googleMapsUrl).toMatch(/^https:\\/\\/www\\.google\\.com\\/maps\\?q=/);
  });

  test('menolak duplikasi ID segmen dalam 1 rantai rute', () => {
    // Pass ['s1', 's1', 's2'] -> sistem otomatis deduplikasi agar panjang tidak terhitung 2x
    // Expected totalChainKm === length(s1) + length(s2)
  });

  test('mendukung pengukuran balik (reverse traversal) dari node tujuan (B -> ODC -> A)', () => {
    // originNodeId: 'B', segmentIds: ['s2', 's1'], otdrDistanceKm: 0.4 -> cut berada di segmen s2
  });
});

// tests/traceApi.test.js (Supertest Integration Test)
// 1. POST /api/auth/login tanpa token pada /api/trace-cut harus mengembalikan HTTP 401
// 2. POST /api/segments dengan < 2 koordinat mengembalikan HTTP 400
// 3. POST /api/trace-cut dengan otdrDistanceKm > totalChainKm menandai outOfRange: true
// 4. Upload KMZ korup/bukan ZIP mengembalikan error deskriptif tanpa crash server`;

export const TROUBLESHOOTING_ITEMS = [
  {
    issue: '502 Bad Gateway di Apache2 (http://tracer-fiber.local)',
    cause: 'Service backend Node.js (PM2) di port 3001 mati atau sedang restart setelah reboot Pi 3.',
    fix: 'Cek status dengan `pm2 status` dan `pm2 logs tracer-fiber`. Pastikan port 3001 aktif dengan `ss -tulpn | grep 3001`, lalu jalankan `sudo systemctl restart apache2`.',
  },
  {
    issue: 'MySQL ECONNREFUSED 127.0.0.1:3306',
    cause: 'Service MariaDB belum jalan, kehabisan memori di Raspberry Pi 3, atau bind-address tidak mengarah ke localhost.',
    fix: 'Jalankan `sudo systemctl status mariadb`. Jika memori penuh, aktifkan swapfile 1 GB di SD Card / USB SSD dan kurangi `innodb_buffer_pool_size = 128M` di `/etc/mysql/mariadb.conf.d/50-server.cnf`.',
  },
  {
    issue: 'JavaScript heap out of memory saat build atau import KMZ besar',
    cause: 'Raspberry Pi 3 hanya memiliki RAM 1 GB sehingga default heap Node.js 16 bisa terlampaui.',
    fix: 'Jalankan build frontend React di laptop/PC terlebih dahulu lalu upload folder `dist/`. Di Pi 3 set `NODE_OPTIONS="--max-old-space-size=384"` di `ecosystem.config.js`.',
  },
  {
    issue: 'Peta OpenStreetMap blank / abu-abu saat server 100% offline',
    cause: 'Perangkat operator tidak memiliki akses internet ke `tile.openstreetmap.org`.',
    fix: 'Unduh tile area operasional ke folder `/var/www/html/tracer_fiber_cut/tiles/{z}/{x}/{y}.png` dan arahkan URL tile layer Leaflet ke `/tiles/{z}/{x}/{y}.png`.',
  },
  {
    issue: 'Upload file KMZ/KML ditolak (HTTP 413 Request Entity Too Large)',
    cause: 'Ukuran file melebihi batas Apache2 `LimitRequestBody` atau batas `express.json`.',
    fix: 'Pastikan `LimitRequestBody 12582880` (12 MB) aktif di `tracer_fiber_cut.conf` dan hapus metadata foto/overlay tidak perlu di Google Earth sebelum ekspor KMZ.',
  },
  {
    issue: 'Pesan Bot Telegram tidak terkirim dari server offline',
    cause: 'Raspberry Pi 3 berada di LAN terisolasi tanpa rute keluar ke `api.telegram.org`, atau token/chat_id salah.',
    fix: 'Uji koneksi dengan `curl -s https://api.telegram.org/bot<TOKEN>/getMe`. Pastikan bot sudah dimasukkan sebagai Admin grup target dan tanggal/jam Pi 3 tersinkronisasi (NTP/RTC) agar TLS valid.',
  },
];

export const OPERATOR_SOP_STEPS = [
  {
    step: '1. Login & Verifikasi Peta',
    detail: 'Masuk sebagai Admin/Operator. Peta GIS OpenStreetMap langsung menampilkan seluruh titik DC, OLT, ODC, JB Dome, Shelter, dan garis segmen kabel aktif (biru/teal) maupun bermasalah (kuning/merah).',
  },
  {
    step: '2. Pilih Titik Asal Ukur OTDR',
    detail: 'Klik langsung marker titik asal di peta (bisa DC Datacenter, OLT Cabang, ODC, atau JB Dome) atau pilih lewat panel "Lacak Fiber Cut". Setiap node terhubung memiliki koordinat GPS presisi.',
  },
  {
    step: '3. Pilih Rute Berantai / Percabangan',
    detail: 'Jika 1 feeder utama bercabang di ODC atau JB Dome ke beberapa tujuan (misal ODC → Shelter B atau ODC → Cabang C), pilih rute aktif yang diukur OTDR. Sistem hanya menjumlahkan panjang KM pada segmen di jalur tersebut tanpa menggandakan cabang lain.',
  },
  {
    step: '4. Masukkan Jarak OTDR (KM)',
    detail: 'Ketik angka hasil pembacaan OTDR dalam Kilometer (contoh: 8.650 KM). Sistem otomatis menghitung segmen mana yang putus, offset jarak di dalam segmen tersebut, node terdekat, koordinat GPS, serta tautan Google Maps.',
  },
  {
    step: '5. Buka Google Maps & Kirim Alert Telegram',
    detail: 'Klik "Buka Google Maps" untuk navigasi teknisi lapangan atau klik "Simpan Tiket & Kirim Telegram" agar tim NOC dan splicer langsung menerima koordinat titik putus.',
  },
  {
    step: '6. Update Status & Catat Redaman Core',
    detail: 'Setelah splicing selesai, perbarui status tiket menjadi "Selesai" di menu Rekap Harian, lalu perbarui status dan redaman (dB) pada core terdampak di menu Manajemen Core.',
  },
];
