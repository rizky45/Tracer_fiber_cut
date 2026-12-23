# Panduan Lengkap Instalasi `tracer_fiber_cut` di Raspberry Pi 3 (32-bit)

Panduan ini disusun langkah demi langkah untuk memasang aplikasi web **`tracer_fiber_cut`** dari komputer **Windows** ke server offline **Raspberry Pi 3 (OS 32-bit `armv7l`)** dengan:
- **Node.js `v16.20.2`** & **npm `v8.19.4`**
- **Apache2** (`DocumentRoot /var/www/html/tracer_fiber_cut/frontend/dist`)
- **MariaDB / MySQL lokal** (100% data tersimpan di MySQL)
- **PM2** untuk menjaga backend tetap hidup otomatis saat reboot

> **Kenapa build frontend di Windows?**
> RAM Raspberry Pi 3 hanya 1 GB dan Vite/TypeScript terbaru membutuhkan Node versi baru serta memori besar. Jadi **build `dist/` dilakukan di Windows**, lalu hanya hasil `dist/` yang dikirim ke Raspberry Pi. Untuk `backend/`, dependency di-install **langsung di Raspberry Pi** (JANGAN menyalin folder `node_modules/` dari Windows).

---

## Daftar Isi
1. [Arsitektur Folder di Raspberry Pi](#1-arsitektur-folder-di-raspberry-pi)
2. [Persiapan & Build Frontend di Windows](#2-persiapan--build-frontend-di-windows)
3. [Persiapan Sistem di Raspberry Pi 3 (32-bit)](#3-persiapan-sistem-di-raspberry-pi-3-32-bit)
4. [Instalasi Node.js v16.20.2 & npm v8.19.4 (ARMv7 32-bit)](#4-instalasi-nodejs-v16202--npm-v8194-armv7-32-bit)
5. [Instalasi & Konfigurasi MariaDB / MySQL](#5-instalasi--konfigurasi-mariadb--mysql)
6. [Transfer File dari Windows ke Raspberry Pi](#6-transfer-file-dari-windows-ke-raspberry-pi)
7. [Impor Skema Database MySQL](#7-impor-skema-database-mysql)
8. [Konfigurasi & Jalankan Backend dengan PM2](#8-konfigurasi--jalankan-backend-dengan-pm2)
9. [Konfigurasi Apache2 Reverse Proxy](#9-konfigurasi-apache2-reverse-proxy)
10. [Verifikasi & Akses Pertama Kali (Setup Admin)](#10-verifikasi--akses-pertama-kali-setup-admin)
11. [Mode Offline Penuh (Tile Peta Lokal)](#11-mode-offline-penuh-tile-peta-lokal)
12. [Keamanan Dasar & Hardening](#12-keamanan-dasar--hardening)
13. [Update Aplikasi di Masa Mendatang](#13-update-aplikasi-di-masa-mendatang)
14. [Backup & Restore Database MySQL](#14-backup--restore-database-mysql)
15. [Troubleshooting Masalah Umum](#15-troubleshooting-masalah-umum)

---

## 1. Arsitektur Folder di Raspberry Pi

Pastikan susunan folder di Raspberry Pi **persis seperti ini** agar cocok dengan `devops/apache2/tracer_fiber_cut.conf`:

```text
/var/www/html/tracer_fiber_cut/
├── frontend/
│   └── dist/                          ← hasil `npm run build` dari Windows (index.html + assets/)
├── backend/
│   ├── .env                           ← konfigurasi rahasia (dibuat dari .env.example)
│   ├── .env.example
│   ├── ecosystem.config.js            ← konfigurasi PM2 (limit RAM 384MB)
│   ├── package.json
│   ├── node_modules/                  ← di-install LANGSUNG di Raspberry Pi
│   └── src/
│       ├── server.js
│       ├── config/database.js
│       ├── middleware/auth.js
│       └── services/
│           ├── geoService.js
│           └── telegramService.js
├── database/
│   └── schema_tracer_fiber_cut.sql    ← skema 10 tabel + 2 view MySQL/MariaDB
├── devops/
│   └── apache2/
│       └── tracer_fiber_cut.conf      ← VirtualHost Apache2
└── tiles/                             ← (opsional) tile OpenStreetMap offline
```

Alur koneksi:
- Browser operator → `http://<IP-RASPBERRY-PI>/` → dilayani **Apache2** dari `frontend/dist/`
- Request API (`/api/*`) → di-proxy **Apache2** ke `http://127.0.0.1:3001/api` → **Express (Node 16 / PM2)** → **MySQL lokal (`127.0.0.1:3306`)**

---

## 2. Persiapan & Build Frontend di Windows

### 2.1. Prasyarat di Windows
- **Node.js v20 LTS atau v22 LTS** (unduh dari https://nodejs.org)
- Ekstrak file ZIP proyek `tracer_fiber_cut` ke folder tanpa spasi, misalnya: `C:\tracer_fiber_cut`
- (Opsional) **WinSCP** atau gunakan perintah `scp` bawaan PowerShell/Terminal Windows

### 2.2. Build Frontend di PowerShell / Command Prompt
Buka Terminal / PowerShell di folder proyek:

```powershell
cd C:\tracer_fiber_cut

# Pastikan Node versi 20/22 aktif
node -v

# Install dependency proyek (hanya di Windows untuk proses build)
npm install

# Build production ke folder dist\
npm run build
```

Pastikan folder `C:\tracer_fiber_cut\dist\` terbentuk dan di dalamnya terdapat:
- `index.html`
- folder `assets\` (file `.js` dan `.css`)

> **Tips:** Jika ingin mengecek ulang sebelum kirim, pastikan tidak ada error pada output `npm run build`.

---

## 3. Persiapan Sistem di Raspberry Pi 3 (32-bit)

Login ke Raspberry Pi via SSH dari PowerShell Windows:

```powershell
ssh pi@<IP-RASPBERRY-PI>
```
*(Ganti `pi` dan `<IP-RASPBERRY-PI>` sesuai username & alamat IP lokal Raspberry Pi Anda, misal `192.168.1.50`.)*

### 3.1. Cek Arsitektur OS (Pastikan 32-bit `armv7l`)
```bash
uname -m
cat /etc/os-release | head -n 4
```
Output `uname -m` biasanya `armv7l` (Raspberry Pi OS 32-bit).

### 3.2. Update Paket & Install Apache2, MariaDB, Alat Bantu
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y apache2 mariadb-server curl xz-utils unzip nano ufw
```

### 3.3. Aktifkan Swap (Sangat Disarankan untuk RAM 1 GB)
Mencegah Raspberry Pi kehabisan memori saat instalasi paket:
```bash
sudo dphys-swapfile swapoff || true
sudo sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=1024/' /etc/dphys-swapfile
sudo dphys-swapfile setup || true
sudo dphys-swapfile swapon || true
free -h
```

### 3.4. Buat Struktur Folder Aplikasi
```bash
sudo mkdir -p /var/www/html/tracer_fiber_cut/frontend/dist
sudo mkdir -p /var/www/html/tracer_fiber_cut/backend
sudo mkdir -p /var/www/html/tracer_fiber_cut/database
sudo mkdir -p /var/www/html/tracer_fiber_cut/devops/apache2
sudo mkdir -p /var/www/html/tracer_fiber_cut/tiles

# Berikan kepemilikan ke user aktif ($USER) agar mudah upload & kelola
sudo chown -R $USER:$USER /var/www/html/tracer_fiber_cut
```

---

## 4. Instalasi Node.js v16.20.2 & npm v8.19.4 (ARMv7 32-bit)

Gunakan paket resmi binary `linux-armv7l` dari `nodejs.org` (tidak perlu compile):

```bash
cd /tmp
curl -fsSLO https://nodejs.org/dist/v16.20.2/node-v16.20.2-linux-armv7l.tar.xz
sudo tar -xJf node-v16.20.2-linux-armv7l.tar.xz -C /usr/local --strip-components=1
rm -f node-v16.20.2-linux-armv7l.tar.xz

# Verifikasi versi
node -v   # Harus tampil: v16.20.2
npm -v    # Harus tampil: 8.19.4
```

*(Jika Raspberry Pi tidak terhubung internet saat pemasangan, unduh file `node-v16.20.2-linux-armv7l.tar.xz` di Windows lalu kirim ke `/tmp/` memakai `scp` / WinSCP, kemudian jalankan perintah `sudo tar -xJf ...` di atas.)*

### 4.1. Install PM2 secara Global
```bash
sudo npm install -g pm2@5.3.1
pm2 -v
```

---

## 5. Instalasi & Konfigurasi MariaDB / MySQL

### 5.1. Pastikan Service MariaDB Aktif
```bash
sudo systemctl enable mariadb
sudo systemctl start mariadb
sudo systemctl status mariadb --no-pager
```

### 5.2. Amankan Instalasi MariaDB (Opsional namun Disarankan)
```bash
sudo mysql_secure_installation
```
Panduan jawaban umum:
- Enter current password for root: tekan **Enter**
- Switch to unix_socket authentication: **Y**
- Change the root password: **Y** (simpan password baik-baik)
- Remove anonymous users: **Y**
- Disallow root login remotely: **Y**
- Remove test database: **Y**
- Reload privilege tables: **Y**

### 5.3. Buat Database & User Khusus Aplikasi
Masuk ke console MySQL:
```bash
sudo mysql -u root -p
```

Jalankan perintah SQL berikut (ganti `GANTI_PASSWORD_KUAT_ANDA` dengan password acak kuat):
```sql
CREATE DATABASE IF NOT EXISTS tracer_fiber_cut
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'tfc_user'@'127.0.0.1'
  IDENTIFIED BY 'GANTI_PASSWORD_KUAT_ANDA';

CREATE USER IF NOT EXISTS 'tfc_user'@'localhost'
  IDENTIFIED BY 'GANTI_PASSWORD_KUAT_ANDA';

GRANT ALL PRIVILEGES ON tracer_fiber_cut.* TO 'tfc_user'@'127.0.0.1';
GRANT ALL PRIVILEGES ON tracer_fiber_cut.* TO 'tfc_user'@'localhost';

FLUSH PRIVILEGES;
EXIT;
```

### 5.4. Pastikan MariaDB Hanya Listen di `127.0.0.1`
Periksa baris `bind-address`:
```bash
grep -rn "bind-address" /etc/mysql/
```
Pastikan bernilai `127.0.0.1` (bukan `0.0.0.0`) agar database tidak terbuka ke jaringan luar.

---

## 6. Transfer File dari Windows ke Raspberry Pi

> **PENTING:** Jangan pernah menyalin folder `node_modules/` dari Windows ke Raspberry Pi. Kirim **hanya** file/folder berikut:
> - `dist\` → ke `/var/www/html/tracer_fiber_cut/frontend/dist/`
> - `backend\` (tanpa `node_modules` & `.env`) → ke `/var/www/html/tracer_fiber_cut/backend/`
> - `database\` → ke `/var/www/html/tracer_fiber_cut/database/`
> - `devops\apache2\tracer_fiber_cut.conf` → ke `/var/www/html/tracer_fiber_cut/devops/apache2/`

### Opsi A — Menggunakan PowerShell `scp` (Cepat & Tanpa Aplikasi Tambahan)
Jalankan dari **PowerShell Windows**:

```powershell
$PI = "pi@<IP-RASPBERRY-PI>"
$DST = "/var/www/html/tracer_fiber_cut"

# 1. Kirim hasil build frontend (isi folder dist/)
scp -r C:\tracer_fiber_cut\dist\* "${PI}:${DST}/frontend/dist/"

# 2. Kirim folder backend
scp -r C:\tracer_fiber_cut\backend\* "${PI}:${DST}/backend/"
scp C:\tracer_fiber_cut\backend\.env.example "${PI}:${DST}/backend/"

# 3. Kirim skema database
scp -r C:\tracer_fiber_cut\database\* "${PI}:${DST}/database/"

# 4. Kirim konfigurasi Apache2
scp C:\tracer_fiber_cut\devops\apache2\tracer_fiber_cut.conf "${PI}:${DST}/devops/apache2/"
```

### Opsi B — Menggunakan WinSCP (Antarmuka Drag & Drop)
1. Buka **WinSCP** → Protocol: `SFTP`, Host: `<IP-RASPBERRY-PI>`, Port: `22`, Login user Pi Anda.
2. Masuk ke panel kanan: `/var/www/html/tracer_fiber_cut/`.
3. Drag & drop sesuai pemetaan folder di atas (aktifkan tampilan hidden files di WinSCP agar `.env.example` ikut tersalin).

---

## 7. Impor Skema Database MySQL

Kembali ke SSH Raspberry Pi:

```bash
cd /var/www/html/tracer_fiber_cut

# Cek file SQL ada
ls -la database/schema_tracer_fiber_cut.sql

# Impor ke database tracer_fiber_cut (masukkan password tfc_user)
mysql -u tfc_user -p -h 127.0.0.1 tracer_fiber_cut < database/schema_tracer_fiber_cut.sql
```

Verifikasi seluruh tabel & view berhasil dibuat (harus muncul **10 tabel + 2 view**):
```bash
mysql -u tfc_user -p -h 127.0.0.1 -e "USE tracer_fiber_cut; SHOW FULL TABLES;"
```

Daftar tabel yang harus ada:
- `users`, `network_nodes`, `cable_segments`, `segment_points`, `cable_cores`
- `backbone_routes`, `route_segments`, `fiber_cut_events`, `telegram_settings`, `import_logs`
- View: `v_backbone_core_summary`, `v_route_total_length`

---

## 8. Konfigurasi & Jalankan Backend dengan PM2

### 8.1. Buat `SESSION_SECRET` Acak & Isi File `.env`
```bash
cd /var/www/html/tracer_fiber_cut/backend

cp .env.example .env

# Generate string acak 64 karakter hex untuk SESSION_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Salin hasil string acak tersebut, lalu edit `.env`:
```bash
nano .env
```

Contoh isi `.env`:
```env
PORT=3001
SESSION_SECRET=ISI_DENGAN_64_KARAKTER_HEX_ACAK_TADI

# Kosongkan ADMIN_PASSWORD agar akun Super Admin dibuat lewat form setup pertama di web
ADMIN_USERNAME=admin
ADMIN_PASSWORD=

MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=tracer_fiber_cut
MYSQL_USER=tfc_user
MYSQL_PASSWORD=GANTI_PASSWORD_KUAT_ANDA

# Opsional: bisa dikosongkan dan diatur nanti dari menu Rekap Harian
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

Kunci hak akses file `.env`:
```bash
chmod 600 /var/www/html/tracer_fiber_cut/backend/.env
```

### 8.2. Install Dependency Backend Langsung di Raspberry Pi
```bash
cd /var/www/html/tracer_fiber_cut/backend
npm install --omit=dev
```
*(Seluruh dependency adalah pure JavaScript: `dotenv`, `express`, `mysql2` — tidak membutuhkan compiler C++.)*

### 8.3. Uji Modul Geografis OTDR & Jalankan dengan PM2
```bash
# Uji cepat modul kalkulasi OTDR
npm run check

# Jalankan backend dengan PM2 (otomatis limit memori 384MB agar ramah RAM 1GB)
pm2 start ecosystem.config.js

# Simpan daftar proses & aktifkan autostart saat Raspberry Pi reboot
pm2 save
pm2 startup systemd
```
> Setelah menjalankan `pm2 startup systemd`, PM2 akan menampilkan satu baris perintah `sudo env PATH=...`. **Salin dan jalankan baris tersebut**, lalu jalankan `pm2 save` sekali lagi.

### 8.4. Cek Status & Kesehatan API Backend
```bash
pm2 status
pm2 logs tracer-fiber --lines 20 --nostream

curl http://127.0.0.1:3001/api/health
```
Output yang diharapkan (kurang lebih):
```json
{"status":"ok","database":"connected", ...}
```

---

## 9. Konfigurasi Apache2 Reverse Proxy

### 9.1. Aktifkan Modul Apache2 yang Dibutuhkan
```bash
sudo a2enmod proxy proxy_http rewrite headers
```

### 9.2. Pasang File VirtualHost
```bash
sudo cp /var/www/html/tracer_fiber_cut/devops/apache2/tracer_fiber_cut.conf \
  /etc/apache2/sites-available/tracer_fiber_cut.conf

# Nonaktifkan site default agar akses via IP langsung masuk ke tracer_fiber_cut
sudo a2dissite 000-default.conf

# Aktifkan site tracer_fiber_cut
sudo a2ensite tracer_fiber_cut.conf

# Pastikan syntax Apache2 valid (harus tampil: Syntax OK)
sudo apache2ctl configtest

# Terapkan perubahan & aktifkan saat boot
sudo systemctl enable apache2
sudo systemctl restart apache2
```

### 9.3. Pastikan Izin Akses Folder Frontend untuk Apache2 (`www-data`)
```bash
sudo chmod 755 /var/www/html/tracer_fiber_cut
sudo chmod 755 /var/www/html/tracer_fiber_cut/frontend
sudo chmod -R 755 /var/www/html/tracer_fiber_cut/frontend/dist
sudo chmod 755 /var/www/html/tracer_fiber_cut/tiles
```

---

## 10. Verifikasi & Akses Pertama Kali (Setup Admin)

### 10.1. Uji dari Terminal Raspberry Pi
```bash
# Cek HTTP frontend (harus 200 OK)
curl -I http://127.0.0.1/

# Cek reverse proxy /api -> port 3001
curl http://127.0.0.1/api/health
```

### 10.2. Buka di Browser Laptop / HP (Satu Jaringan LAN)
Kunjungi:
```text
http://<IP-RASPBERRY-PI>/
```

Pada **kunjungan pertama** (saat tabel `users` masih kosong dan `ADMIN_PASSWORD` di `.env` dikosongkan):
1. Aplikasi otomatis menampilkan halaman **Setup Akun Administrator Pertama**.
2. Isi username, nama lengkap, dan password Admin yang kuat.
3. Setelah login sebagai **Admin**, buka menu **Pengguna** untuk mendaftarkan akun tim lapangan dengan peran **`teknis`** (akun `teknis` otomatis tidak melihat menu **Pengguna** dan **Blueprint RPi3**).

*(Opsional: tambahkan baris `<IP-RASPBERRY-PI> tracer-fiber.local` di file `C:\Windows\System32\drivers\etc\hosts` agar bisa diakses dengan `http://tracer-fiber.local/`.)*

---

## 11. Mode Offline Penuh (Tile Peta Lokal)

Saat Raspberry Pi benar-benar terputus dari internet:
1. Aplikasi, login, database MySQL, pelacakan OTDR, export KML/CSV, dan upload KMZ/KML tetap bekerja **100% offline**.
2. Untuk menampilkan gambar latar peta OpenStreetMap tanpa internet, simpan file tile berformat `{z}/{x}/{y}.png` ke dalam:
   ```text
   /var/www/html/tracer_fiber_cut/tiles/{z}/{x}/{y}.png
   ```
   Apache2 sudah menyiapkan alias otomatis di `http://<IP-RASPBERRY-PI>/tiles/{z}/{x}/{y}.png`.

> **Catatan Telegram Bot:** Notifikasi Telegram membutuhkan akses keluar ke `https://api.telegram.org` (tidak akan terkirim saat jaringan benar-benar terisolasi tanpa internet, namun tiket gangguan tetap tersimpan rapi di MySQL).

---

## 12. Keamanan Dasar & Hardening

Jalankan firewall sederhana agar hanya port HTTP (80) dan SSH (22) yang terbuka di jaringan lokal:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw enable
sudo ufw status
```

Checklist keamanan penting:
- **Jangan membuka port `3001` atau `3306`** di firewall (keduanya hanya untuk akses lokal `127.0.0.1`).
- Pastikan file `/var/www/html/tracer_fiber_cut/backend/.env` selalu berizin `chmod 600`.
- Gunakan password berbeda antara user Linux (`pi`), user MySQL (`tfc_user`), dan akun Web Admin.
- Secara berkala perbarui password dan backup database.

---

## 13. Update Aplikasi di Masa Mendatang

### Update Tampilan Web (Frontend)
1. Di Windows: jalankan `npm run build`.
2. Kirim isi `dist\` ke Raspberry Pi (menimpa isi lama di `/var/www/html/tracer_fiber_cut/frontend/dist/`).
3. Di browser operator: lakukan **Hard Refresh** (`Ctrl + Shift + R`). Tidak perlu restart PM2.

### Update API (Backend)
1. Kirim file yang berubah di folder `backend\src\` (jangan menimpa file `.env` yang sudah ada di Pi!).
2. Di Raspberry Pi:
   ```bash
   cd /var/www/html/tracer_fiber_cut/backend
   npm install --omit=dev   # jalankan hanya jika package.json berubah
   pm2 restart tracer-fiber
   pm2 logs tracer-fiber --lines 20 --nostream
   ```

---

## 14. Backup & Restore Database MySQL

### Backup Manual
```bash
mkdir -p ~/backup_tfc
mysqldump -u tfc_user -p -h 127.0.0.1 --single-transaction tracer_fiber_cut \
  > ~/backup_tfc/tracer_fiber_cut_$(date +%Y%m%d_%H%M).sql
```

### Restore dari Backup
```bash
mysql -u tfc_user -p -h 127.0.0.1 tracer_fiber_cut < ~/backup_tfc/NAMA_FILE_BACKUP.sql
```

---

## 15. Troubleshooting Masalah Umum

| Gejala | Penyebab Umum | Solusi Cepat |
|---|---|---|
| Browser menampilkan `503 Service Unavailable` saat akses `/api/...` | Backend PM2 mati atau port `3001` belum jalan | Cek `pm2 status` dan `pm2 logs tracer-fiber`; jalankan `pm2 restart tracer-fiber` |
| `403 Forbidden` saat membuka web | Izin folder `frontend/dist` kurang atau path `DocumentRoot` salah | Cek isi `/var/www/html/tracer_fiber_cut/frontend/dist/index.html` dan jalankan `sudo chmod -R 755 /var/www/html/tracer_fiber_cut/frontend/dist` |
| `404 Not Found` saat refresh halaman selain `/` | Modul Apache2 `rewrite` belum aktif | Jalankan `sudo a2enmod rewrite && sudo systemctl restart apache2` |
| Backend error `ER_ACCESS_DENIED_ERROR` | Password/username MySQL di `.env` tidak cocok | Periksa `backend/.env` dan uji login `mysql -u tfc_user -p -h 127.0.0.1 tracer_fiber_cut` |
| Backend error `ER_NO_SUCH_TABLE` | File `schema_tracer_fiber_cut.sql` belum diimpor | Jalankan langkah [7. Impor Skema Database MySQL](#7-impor-skema-database-mysql) |
| Gagal `npm install` di Raspberry Pi karena memori penuh | RAM 1 GB penuh & swap belum aktif | Aktifkan swap 1 GB (bagian 3.3), lalu ulangi `npm install --omit=dev` |
| Upload KMZ besar ditolak (`413`) | Ukuran file melebihi batas 12 MB | Kompres KMZ di bawah 10 MB (batas default parser frontend & `LimitRequestBody 12582880`) |
| Cek log error Apache2 | Diagnostik proxy / permission | `sudo tail -n 50 /var/log/apache2/tracer_fiber_cut_error.log` |

---

### Ringkasan Perintah Pemantauan Harian
```bash
pm2 status                                          # Status backend Node.js
pm2 logs tracer-fiber --lines 50                    # Log realtime backend
sudo systemctl status apache2 mariadb --no-pager    # Status web server & database
df -h && free -h                                    # Sisa ruang SD card & RAM
curl http://127.0.0.1/api/health                    # Cek API + koneksi MySQL lewat Apache2
```
