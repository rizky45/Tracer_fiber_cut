#!/usr/bin/env bash
# ==============================================================================
# Auto Backup 24/7 MySQL/MariaDB -> Google Drive (Raspberry Pi 3 / Linux)
# tracer_fiber_cut
# ==============================================================================
# Prasyarat sekali pasang di Raspberry Pi 3:
#   1. sudo apt install -y rclone gzip
#   2. Jalankan: rclone config
#      - Buat remote bernama: gdrive
#      - Pilih storage: Google Drive (drive)
#      - Login akun: rizkyfebriansyah585@gmail.com
#   3. Simpan kredensial MySQL secara aman di ~/.my.cnf (chmod 600 ~/.my.cnf):
#      [client]
#      user=tracer_user
#      password=ISI_PASSWORD_DB_ANDA
#   4. Beri izin eksekusi: chmod +x backup_mysql_to_gdrive.sh
#   5. Tambahkan ke crontab (crontab -e) untuk backup otomatis tiap jam 02:00:
#      0 2 * * * /var/www/html/tracer_fiber_cut/devops/backup_mysql_to_gdrive.sh >> /var/log/tracer_backup.log 2>&1
# ==============================================================================

set -euo pipefail

DB_NAME="${DB_NAME:-tracer_fiber_cut}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/tracer_fiber_cut}"
RCLONE_REMOTE="${RCLONE_REMOTE:-gdrive:tracer_fiber_cut_backups}"
KEEP_LOCAL_DAYS="${KEEP_LOCAL_DAYS:-14}"
TIMESTAMP="$(date +%Y-%m-%d_%H-%M-%S)"
OUT_FILE="${BACKUP_DIR}/backup_${DB_NAME}_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[$(date -Iseconds)] Memulai backup database ${DB_NAME}..."
mysqldump --single-transaction --routines --triggers "${DB_NAME}" | gzip -9 > "${OUT_FILE}"

echo "[$(date -Iseconds)] Mengunggah ${OUT_FILE} ke ${RCLONE_REMOTE}..."
rclone copy "${OUT_FILE}" "${RCLONE_REMOTE}"

# Bersihkan file backup lokal yang lebih tua dari KEEP_LOCAL_DAYS hari
find "${BACKUP_DIR}" -type f -name "backup_${DB_NAME}_*.sql.gz" -mtime +"${KEEP_LOCAL_DAYS}" -delete

echo "[$(date -Iseconds)] Backup selesai & tersimpan di Google Drive."
