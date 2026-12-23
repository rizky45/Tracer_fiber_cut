# Tutorial Update & Re-deploy `tracer_fiber_cut` dari GitHub ke Raspberry Pi 3

Panduan praktis untuk memperbarui aplikasi **`tracer_fiber_cut`** di server **Raspberry Pi 3 (32-bit, Node.js v16.20.2, npm v8.19.4, Apache2, MariaDB, PM2)** langsung dari **GitHub** tanpa perlu build di Windows atau di Raspberry Pi.

> **Alur kerja otomatis:**
> ```text
> Push / Sync ke GitHub (branch main)
>           │
>           ▼
>   GitHub Actions (.github/workflows/build-dist.yml)
>   Build frontend dist/ di cloud (Node 22)
>           │
>           ▼
>   Branch `deploy-dist` (berisi frontend/dist, backend tanpa .env & node_modules, database, devops)
>           │
>           ▼
>   Raspberry Pi 3 menarik `deploy-dist` → update file → npm install --omit=dev → pm2 restart tracer-fiber
> ```

---

## 1. Pengaturan Awal di GitHub (Cukup Sekali)

1. Sync / push proyek ini dari AI Studio ke repository GitHub Anda.
2. Buka repository di GitHub → **Settings** → **Actions** → **General**.
3. Gulir ke bagian **Workflow permissions**, pilih:
   - **Read and write permissions**
   - Klik **Save**.
4. Buka tab **Actions** → pilih workflow **Build Frontend Dist for Raspberry Pi 3**.
   - Workflow akan otomatis jalan setiap ada push ke `main` (atau klik **Run workflow** untuk menjalankannya secara manual).
   - Tunggu sampai muncul centang hijau ✅ — artinya branch **`deploy-dist`** sudah siap dipakai.

---

## 2. Backup Database Sebelum Update (Disarankan)

Masuk ke Raspberry Pi via SSH:
```bash
ssh pi@<IP-RASPBERRY-PI>
```

Simpan backup database MySQL terlebih dahulu:
```bash
mkdir -p ~/backup_tfc
mysqldump -u tfc_user -p -h 127.0.0.1 --single-transaction tracer_fiber_cut \
  > ~/backup_tfc/tracer_fiber_cut_$(date +%Y%m%d_%H%M).sql
```
> **Tenang:** Proses update di bawah ini **tidak pernah menyentuh** database MySQL maupun file rahasia `backend/.env`.

---

## 3. Cara Update / Re-deploy di Raspberry Pi 3

### Opsi A — Repository GitHub **Public**
Jalankan perintah ini di SSH Raspberry Pi (ganti `<USERNAME>` dan `<REPO>` sesuai repo GitHub Anda):

```bash
rm -rf /tmp/tfc-update
git clone --depth 1 --branch deploy-dist https://github.com/<USERNAME>/<REPO>.git /tmp/tfc-update

# 1. Update frontend hasil build (dist/)
rm -rf /var/www/html/tracer_fiber_cut/frontend/dist/*
cp -r /tmp/tfc-update/frontend/dist/. /var/www/html/tracer_fiber_cut/frontend/dist/

# 2. Update backend (tanpa menimpa .env & node_modules)
cp -r /tmp/tfc-update/backend/src/. /var/www/html/tracer_fiber_cut/backend/src/
cp /tmp/tfc-update/backend/package.json /var/www/html/tracer_fiber_cut/backend/package.json
cp /tmp/tfc-update/backend/ecosystem.config.js /var/www/html/tracer_fiber_cut/backend/ecosystem.config.js

# 3. Update folder database & devops (opsional, untuk arsip)
cp -r /tmp/tfc-update/database/. /var/www/html/tracer_fiber_cut/database/
cp -r /tmp/tfc-update/devops/. /var/www/html/tracer_fiber_cut/devops/

# 4. Pastikan hak akses Apache2 & dependency backend lengkap
sudo chmod -R 755 /var/www/html/tracer_fiber_cut/frontend/dist
cd /var/www/html/tracer_fiber_cut/backend
npm install --omit=dev

# 5. Restart PM2 & bersihkan folder sementara
pm2 restart tracer-fiber
rm -rf /tmp/tfc-update
```

### Opsi B — Repository GitHub **Private**
Jika repository bersifat **Private**, gunakan salah satu cara berikut:
- **Cara 1 (Fine-grained Personal Access Token):**
  Buat token di GitHub → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** dengan izin **Contents: Read-only** khusus untuk repo ini. Saat menjalankan `git clone`:
  ```bash
  git clone --depth 1 --branch deploy-dist https://<USERNAME>@github.com/<USERNAME>/<REPO>.git /tmp/tfc-update
  ```
  *(Masukkan token tersebut ketika diminta password — jangan simpan token di script permanen.)*
- **Cara 2 (SSH Deploy Key — Lebih Aman & Tanpa Ketik Token):**
  ```bash
  ssh-keygen -t ed25519 -C "rpi3-tracer-fiber" -f ~/.ssh/id_tfc -N ""
  cat ~/.ssh/id_tfc.pub
  ```
  Salin outputnya ke GitHub → **Repo Settings → Deploy keys → Add deploy key** (cukup *Read-only*), lalu clone memakai:
  ```bash
  GIT_SSH_COMMAND="ssh -i ~/.ssh/id_tfc" git clone --depth 1 --branch deploy-dist git@github.com:<USERNAME>/<REPO>.git /tmp/tfc-update
  ```

---

## 4. Verifikasi Setelah Update

Jalankan pengecekan berikut di Raspberry Pi:
```bash
# Cek status PM2 (harus "online")
pm2 status

# Cek log terbaru (pastikan tidak ada error module / MySQL)
pm2 logs tracer-fiber --lines 25 --nostream

# Cek API & koneksi proxy Apache2
curl http://127.0.0.1:3001/api/health
curl http://127.0.0.1/api/health
```

Jika muncul `"ok": true`:
1. Buka web aplikasi di browser operator.
2. Tekan **`Ctrl + Shift + R`** (hard refresh) agar browser memuat file frontend terbaru.
3. Login (atau refresh `F5` — session database `user_sessions` otomatis menjaga status login).

---

## 5. (Opsional) Buat Script Update 1 Perintah (`update_tfc.sh`)

Agar update berikutnya cukup mengetik `./update_tfc.sh`:

```bash
nano ~/update_tfc.sh
```

Isi dengan (ganti `REPO_URL` dengan URL repository Anda):
```bash
#!/usr/bin/env bash
set -euo pipefail

REPO_URL="https://github.com/<USERNAME>/<REPO>.git"
APP_DIR="/var/www/html/tracer_fiber_cut"
TMP_DIR="/tmp/tfc-update"

echo "=== [1/5] Mengambil build terbaru dari branch deploy-dist ==="
rm -rf "$TMP_DIR"
git clone --depth 1 --branch deploy-dist "$REPO_URL" "$TMP_DIR"

echo "=== [2/5] Memperbarui frontend/dist ==="
rm -rf "$APP_DIR/frontend/dist/"*
cp -r "$TMP_DIR/frontend/dist/." "$APP_DIR/frontend/dist/"
chmod -R 755 "$APP_DIR/frontend/dist"

echo "=== [3/5] Memperbarui backend (tanpa menyentuh .env) ==="
cp -r "$TMP_DIR/backend/src/." "$APP_DIR/backend/src/"
cp "$TMP_DIR/backend/package.json" "$APP_DIR/backend/package.json"
cp "$TMP_DIR/backend/ecosystem.config.js" "$APP_DIR/backend/ecosystem.config.js"

echo "=== [4/5] Memeriksa dependency & restart PM2 ==="
cd "$APP_DIR/backend"
npm install --omit=dev
pm2 restart tracer-fiber

echo "=== [5/5] Membersihkan file sementara & cek API ==="
rm -rf "$TMP_DIR"
sleep 2
curl -fsS http://127.0.0.1:3001/api/health
echo ""
echo "SELESAI! Silakan tekan Ctrl+Shift+R di browser."
```

Simpan (`Ctrl+O`, `Enter`, `Ctrl+X`), lalu beri izin eksekusi:
```bash
chmod +x ~/update_tfc.sh
```

Untuk update berikutnya kapan saja, cukup jalankan:
```bash
~/update_tfc.sh
```

---

## 6. Jika Ada Perubahan Skema SQL Baru (Jarang Terjadi)

Jika di update tertentu ada tabel atau kolom baru di `database/schema_tracer_fiber_cut.sql`:
- Aplikasi sudah dirancang memakai `CREATE TABLE IF NOT EXISTS` (seperti tabel `user_sessions`), jadi umumnya **tidak perlu impor ulang SQL**.
- Bila memang diminta menjalankan SQL manual, **backup dulu** lalu jalankan:
  ```bash
  mysql -u tfc_user -p -h 127.0.0.1 tracer_fiber_cut < /var/www/html/tracer_fiber_cut/database/schema_tracer_fiber_cut.sql
  ```

---

## 7. Jika Ingin Re-deploy Penuh dari Nol

1. Pastikan folder berikut ada:
   ```bash
   sudo mkdir -p /var/www/html/tracer_fiber_cut/{frontend/dist,backend,database,devops/apache2,tiles}
   sudo chown -R $USER:$USER /var/www/html/tracer_fiber_cut
   ```
2. Jalankan perintah clone & copy seperti pada **Bagian 3**.
3. Jika file `backend/.env` belum ada:
   ```bash
   cd /var/www/html/tracer_fiber_cut/backend
   cp .env.example .env
   nano .env   # isi MYSQL_PASSWORD & SESSION_SECRET
   chmod 600 .env
   ```
4. Jalankan:
   ```bash
   cd /var/www/html/tracer_fiber_cut/backend
   npm install --omit=dev
   pm2 start ecosystem.config.js
   pm2 save
   ```
5. Pastikan Apache2 mengarah ke `frontend/dist` dan reverse proxy `/api`:
   ```bash
   sudo apache2ctl configtest
   sudo systemctl restart apache2
   ```

---

## 8. Rollback & Troubleshooting Cepat

| Masalah | Penyebab | Solusi |
|---|---|---|
| `Cannot find module 'mysql2/promise'` | `node_modules/` belum ter-install / hilang | `cd /var/www/html/tracer_fiber_cut/backend && npm install --omit=dev && pm2 restart tracer-fiber` |
| GitHub Actions gagal push `deploy-dist` (403) | Izin Workflow masih *Read-only* | GitHub → **Settings → Actions → General → Workflow permissions** → pilih **Read and write permissions** |
| Branch `deploy-dist` belum muncul | Workflow belum pernah jalan | Tab **Actions** → **Build Frontend Dist for Raspberry Pi 3** → klik **Run workflow** |
| Muncul *Server Backend Tidak Merespons* di browser | PM2 crash / mati | Cek `pm2 logs tracer-fiber --lines 30` dan pastikan MySQL berjalan (`sudo systemctl status mariadb`) |
| Tampilan web tidak berubah setelah update | Cache browser lama | Tekan **`Ctrl + Shift + R`** di browser |
| `git` tidak terpasang di Raspberry Pi | Paket belum ada | `sudo apt update && sudo apt install -y git` |
| Kembalikan database dari backup | Perlu rollback data | `mysql -u tfc_user -p -h 127.0.0.1 tracer_fiber_cut < ~/backup_tfc/NAMA_FILE.sql` |
