# Backend `tracer_fiber_cut` — Raspberry Pi 3 (32-bit `armv7l`)

Folder ini **siap dijalankan langsung di Raspberry Pi 3 OS 32-bit** dengan:
- **Node.js v16.20.2** & **npm v8.19.4**
- **MariaDB / MySQL lokal** (100% tersimpan di MySQL, tanpa database lain)
- **Apache2 Reverse Proxy** (`/api` → `http://127.0.0.1:3001/api`)
- Tanpa library native C++ (`bcrypt`, `sharp`, dll.) — menggunakan `crypto.scryptSync` & `https` bawaan Node 16 sehingga `npm install` cepat dan aman di ARMv7 32-bit.

## Langkah Cepat di Raspberry Pi 3

```bash
# 1. Impor skema MySQL terlebih dahulu
mysql -u tfc_user -p tracer_fiber_cut < /var/www/html/tracer_fiber_cut/database/schema_tracer_fiber_cut.sql

# 2. Install dependency backend langsung di Raspberry Pi (JANGAN copy node_modules dari Windows!)
cd /var/www/html/tracer_fiber_cut/backend
cp .env.example .env
nano .env   # isi MYSQL_PASSWORD, SESSION_SECRET, dll.
chmod 600 .env
npm install --omit=dev

# 3. Uji modul & jalankan via PM2
npm run check
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd
```

## Cek Kesehatan API
```bash
curl http://127.0.0.1:3001/api/health
```
