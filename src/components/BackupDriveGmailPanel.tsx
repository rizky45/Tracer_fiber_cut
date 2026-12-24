import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CloudUpload,
  Copy,
  Check,
  Database,
  Download,
  ExternalLink,
  Mail,
  RefreshCw,
  Terminal,
  Trash2,
  LogOut,
  Clock,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import { getAuthToken } from '../lib/api.ts';
import {
  DEFAULT_BACKUP_FOLDER_NAME,
  deleteDriveBackup,
  ensureBackupFolder,
  getGoogleAccessToken,
  initGoogleWorkspaceAuth,
  listDriveBackups,
  sendBackupEmailViaGmail,
  signInGoogleWorkspace,
  signOutGoogleWorkspace,
  uploadBackupToDrive,
  type DriveBackupFile,
} from '../lib/googleWorkspace.ts';

export type BackupFormat = 'json' | 'sql';

interface BackupPrefs {
  enabled: boolean;
  intervalHours: number;
  recipientEmail: string;
  uploadDrive: boolean;
  sendEmail: boolean;
  format: BackupFormat;
  lastRunAt: string | null;
  lastStatus: string | null;
}

const PREFS_KEY = 'tfc_auto_backup_prefs_v1';
const DEFAULT_EMAIL = 'rizkyfebriansyah585@gmail.com';

const DEFAULT_PREFS: BackupPrefs = {
  enabled: false,
  intervalHours: 24,
  recipientEmail: DEFAULT_EMAIL,
  uploadDrive: true,
  sendEmail: true,
  format: 'json',
  lastRunAt: null,
  lastStatus: null,
};

function loadPrefs(): BackupPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<BackupPrefs>;
    return {
      enabled: Boolean(parsed.enabled),
      intervalHours: [1, 6, 12, 24].includes(Number(parsed.intervalHours))
        ? Number(parsed.intervalHours)
        : 24,
      recipientEmail:
        typeof parsed.recipientEmail === 'string' && parsed.recipientEmail.trim()
          ? parsed.recipientEmail.trim()
          : DEFAULT_EMAIL,
      uploadDrive: parsed.uploadDrive !== false,
      sendEmail: parsed.sendEmail !== false,
      format: parsed.format === 'sql' ? 'sql' : 'json',
      lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
      lastStatus: typeof parsed.lastStatus === 'string' ? parsed.lastStatus : null,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Belum pernah';
  try {
    return new Date(iso).toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return iso;
  }
}

interface BackupDriveGmailPanelProps {
  stats: {
    nodes: number;
    segments: number;
    routes: number;
    cores: number;
    splices: number;
    otbs: number;
    incidents: number;
  };
  onToast: (type: 'ok' | 'err', text: string) => void;
}

type ConfirmDialogState =
  | { kind: 'run_now' }
  | { kind: 'enable_auto' }
  | { kind: 'delete_file'; file: DriveBackupFile }
  | null;

const CRON_SCRIPT_SNIPPET = `# 1. Install rclone di Raspberry Pi 3
sudo apt install -y rclone gzip
# 2. Konfigurasi remote Google Drive bernama "gdrive" (login rizkyfebriansyah585@gmail.com)
rclone config
# 3. Simpan kredensial MySQL aman (chmod 600 ~/.my.cnf)
#    [client]
#    user=tracer_user
#    password=PASSWORD_DB_ANDA
# 4. Jalankan otomatis setiap hari pukul 02:00 (crontab -e)
0 2 * * * /var/www/html/tracer_fiber_cut/devops/backup_mysql_to_gdrive.sh >> /var/log/tracer_backup.log 2>&1`;

export function BackupDriveGmailPanel({ stats, onToast }: BackupDriveGmailPanelProps) {
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<BackupPrefs>(loadPrefs);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveBackupFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [runningBackup, setRunningBackup] = useState(false);
  const [downloadingLocal, setDownloadingLocal] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(null);
  const [copiedCron, setCopiedCron] = useState(false);

  const updatePrefs = useCallback((patch: Partial<BackupPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const unsub = initGoogleWorkspaceAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
      },
      () => {
        setGoogleUser(null);
        setAccessToken(null);
        setFolderId(null);
        setDriveFiles([]);
      }
    );
    return unsub;
  }, []);

  const refreshDriveFiles = useCallback(
    async (tokenOverride?: string, folderOverride?: string) => {
      const tok = tokenOverride || accessToken || getGoogleAccessToken();
      if (!tok) return;
      setLoadingFiles(true);
      setAuthNotice(null);
      try {
        const fId = folderOverride || folderId || (await ensureBackupFolder(tok));
        setFolderId(fId);
        const files = await listDriveBackups(tok, fId);
        setDriveFiles(files);
      } catch (err) {
        const e = err as Error & { status?: number };
        if (e.status === 401) {
          setAccessToken(null);
          setGoogleUser(null);
          setAuthNotice('Sesi Google berakhir. Silakan hubungkan kembali akun Google Anda.');
        } else {
          setAuthNotice(e.message || 'Gagal memuat daftar file di Google Drive.');
        }
      } finally {
        setLoadingFiles(false);
      }
    },
    [accessToken, folderId]
  );

  useEffect(() => {
    if (accessToken) {
      void refreshDriveFiles(accessToken);
    }
  }, [accessToken, refreshDriveFiles]);

  const fetchBackupPayload = useCallback(
    async (format: BackupFormat): Promise<{ content: string; filename: string; mimeType: string }> => {
      const headers: Record<string, string> = { 'X-Requested-With': 'tracer_fiber_cut' };
      const appToken = getAuthToken();
      if (appToken) {
        headers.Authorization = `Bearer ${appToken}`;
      }
      const res = await fetch(`/api/backup/export?format=${format}`, {
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) {
        let message = 'Gagal mengambil data backup dari server.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) message = data.error;
        } catch {
          // ignore
        }
        throw new Error(message);
      }
      const content = await res.text();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const ext = format === 'sql' ? 'sql' : 'json';
      const mimeType = format === 'sql' ? 'application/sql' : 'application/json';
      return {
        content,
        filename: `backup_tracer_fiber_cut_${stamp}.${ext}`,
        mimeType,
      };
    },
    []
  );

  const executeBackup = useCallback(async () => {
    const tok = accessToken || getGoogleAccessToken();
    if (!tok) {
      setAuthNotice('Hubungkan akun Google terlebih dahulu untuk mengunggah ke Drive atau mengirim Gmail.');
      return;
    }
    if (!prefs.uploadDrive && !prefs.sendEmail) {
      onToast('err', 'Aktifkan minimal satu tujuan: Google Drive atau Gmail.');
      return;
    }

    setRunningBackup(true);
    setAuthNotice(null);
    try {
      const { content, filename, mimeType } = await fetchBackupPayload(prefs.format);
      const nowIso = new Date().toISOString();
      let driveFile: DriveBackupFile | null = null;

      if (prefs.uploadDrive) {
        const fId = folderId || (await ensureBackupFolder(tok));
        setFolderId(fId);
        driveFile = await uploadBackupToDrive({
          accessToken: tok,
          folderId: fId,
          filename,
          content,
          mimeType,
        });
      }

      if (prefs.sendEmail) {
        const sizeLabel = formatBytes(new TextEncoder().encode(content).length);
        const bodyLines = [
          'Backup database aplikasi tracer_fiber_cut berhasil dibuat.',
          '',
          `Waktu Backup   : ${formatTimestamp(nowIso)}`,
          `Nama File      : ${filename} (${sizeLabel})`,
          `Format         : ${prefs.format.toUpperCase()}`,
          `Ringkasan Data : ${stats.nodes} node, ${stats.segments} segmen, ${stats.routes} rute, ${stats.cores} core, ${stats.splices} sambungan JB/ODC, ${stats.otbs} OTB DC, ${stats.incidents} insiden`,
          driveFile
            ? `Google Drive   : ${driveFile.webViewLink}`
            : 'Google Drive   : Tidak diunggah (opsi nonaktif)',
          '',
          'Catatan Keamanan: Backup ini tidak menyertakan hash password pengguna, token sesi, atau token Bot Telegram.',
          'Jika ukuran file <= 14 MB, file backup juga dilampirkan langsung pada email ini.',
        ];
        await sendBackupEmailViaGmail({
          accessToken: tok,
          to: prefs.recipientEmail,
          subject: `[tracer_fiber_cut] Backup Database ${nowIso.slice(0, 10)} (${prefs.format.toUpperCase()})`,
          bodyText: bodyLines.join('\n'),
          filename,
          attachmentContent: content,
          attachmentMimeType: mimeType,
        });
      }

      const actions: string[] = [];
      if (prefs.uploadDrive) actions.push('Google Drive');
      if (prefs.sendEmail) actions.push(`Gmail (${prefs.recipientEmail})`);
      const statusText = `Berhasil dikirim ke ${actions.join(' & ')} (${filename})`;
      updatePrefs({ lastRunAt: nowIso, lastStatus: statusText });
      onToast('ok', statusText);

      if (prefs.uploadDrive) {
        await refreshDriveFiles(tok);
      }
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) {
        setAccessToken(null);
        setGoogleUser(null);
        setAuthNotice('Sesi Google berakhir. Silakan klik "Sign in with Google" lagi.');
      } else {
        updatePrefs({ lastStatus: `Gagal: ${e.message}` });
        onToast('err', e.message || 'Backup ke Google Drive/Gmail gagal.');
      }
    } finally {
      setRunningBackup(false);
    }
  }, [accessToken, folderId, prefs, stats, fetchBackupPayload, refreshDriveFiles, updatePrefs, onToast]);

  // Scheduled auto-backup while tab stays open & Google is connected with user-confirmed toggle
  useEffect(() => {
    if (!prefs.enabled || !accessToken) return;
    const intervalMs = prefs.intervalHours * 60 * 60 * 1000;
    const timer = window.setInterval(() => {
      if (!runningBackup) {
        void executeBackup();
      }
    }, Math.min(intervalMs, 24 * 60 * 60 * 1000));
    return () => window.clearInterval(timer);
  }, [prefs.enabled, prefs.intervalHours, accessToken, runningBackup, executeBackup]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthNotice(null);
    try {
      const { user, accessToken: tok } = await signInGoogleWorkspace();
      setGoogleUser(user);
      setAccessToken(tok);
      onToast('ok', `Terhubung ke akun Google ${user.email || ''}.`);
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Login Google dibatalkan atau terblokir. Izinkan popup browser lalu coba lagi.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleLocalDownload = async (format: BackupFormat) => {
    setDownloadingLocal(true);
    try {
      const { content, filename, mimeType } = await fetchBackupPayload(format);
      const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      onToast('ok', `File backup lokal ${filename} berhasil diunduh.`);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Gagal mengunduh backup lokal.');
    } finally {
      setDownloadingLocal(false);
    }
  };

  const handleConfirmDeleteDrive = async (file: DriveBackupFile) => {
    const tok = accessToken || getGoogleAccessToken();
    if (!tok) return;
    setDeletingId(file.id);
    try {
      await deleteDriveBackup(tok, file.id);
      setDriveFiles((prev) => prev.filter((f) => f.id !== file.id));
      onToast('ok', `File ${file.name} dihapus dari Google Drive.`);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Gagal menghapus file di Google Drive.');
    } finally {
      setDeletingId(null);
      setConfirmDialog(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Backup Database ke Google Drive &amp; Gmail
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {stats.nodes} node · {stats.segments} segmen · {stats.routes} rute · {stats.cores} core ·{' '}
            {stats.splices} sambungan · {stats.otbs} OTB DC
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={downloadingLocal}
            onClick={() => void handleLocalDownload('json')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh .JSON
          </button>
          <button
            type="button"
            disabled={downloadingLocal}
            onClick={() => void handleLocalDownload('sql')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Database className="w-3.5 h-3.5" />
            Unduh .SQL
          </button>
        </div>
      </div>

      {/* Privacy & Security Notice */}
      <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-teal-50/70 border border-teal-200 text-xs text-teal-900">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-teal-700" />
        <p className="leading-relaxed">
          File backup hanya mencakup data operasional jaringan (node, segmen, rute, core, sambungan JB/ODC, OTB DC, dan insiden) —{' '}
          <strong>tidak pernah menyertakan hash password, token sesi, atau token Bot Telegram</strong>. Akses Google hanya menyimpan file di folder{' '}
          <span className="font-mono font-semibold">{DEFAULT_BACKUP_FOLDER_NAME}</span> dan mengirim email atas konfirmasi Anda. Token Google hanya disimpan di memori sesi browser.
        </p>
      </div>

      {authNotice && (
        <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          {authNotice}
        </div>
      )}

      {/* Google Connection Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        {!accessToken || !googleUser ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">
                Hubungkan Akun Google (Drive &amp; Gmail)
              </h2>
              <p className="text-xs text-slate-600 max-w-xl leading-relaxed">
                Masuk dengan akun Google Anda (mis. <strong>{DEFAULT_EMAIL}</strong>) untuk menyimpan file backup otomatis ke folder Google Drive dan mengirim salinan ke Gmail.
              </p>
            </div>
            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="inline-flex items-center gap-3 px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-800 text-sm font-medium border border-slate-300 rounded-lg shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>{signingIn ? 'Menghubungkan...' : 'Sign in with Google'}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="min-w-0">
                <div className="text-xs text-emerald-700 font-semibold">Terhubung ke Google Drive &amp; Gmail</div>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {googleUser.displayName || 'Akun Google'} ·{' '}
                  <span className="font-mono font-normal text-slate-600">{googleUser.email}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={runningBackup}
                  onClick={() => setConfirmDialog({ kind: 'run_now' })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <CloudUpload className="w-4 h-4" />
                  {runningBackup ? 'Memproses Backup...' : 'Backup & Kirim Sekarang'}
                </button>
                <button
                  type="button"
                  onClick={() => void signOutGoogleWorkspace()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Putuskan
                </button>
              </div>
            </div>

            {/* Schedule & Destination Config */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email Tujuan Backup (Gmail)</label>
                <input
                  type="email"
                  value={prefs.recipientEmail}
                  onChange={(e) => updatePrefs({ recipientEmail: e.target.value })}
                  placeholder={DEFAULT_EMAIL}
                  className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Interval Auto Backup (Browser Terbuka)</label>
                <select
                  value={prefs.intervalHours}
                  onChange={(e) => updatePrefs({ intervalHours: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                >
                  <option value={1}>Setiap 1 Jam</option>
                  <option value={6}>Setiap 6 Jam</option>
                  <option value={12}>Setiap 12 Jam</option>
                  <option value={24}>Setiap 24 Jam (Harian)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Format File Backup</label>
                <select
                  value={prefs.format}
                  onChange={(e) => updatePrefs({ format: e.target.value === 'sql' ? 'sql' : 'json' })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                >
                  <option value="json">JSON Lengkap (.json)</option>
                  <option value="sql">MySQL Dump (.sql)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1 text-xs">
              <div className="flex flex-wrap items-center gap-5 text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.uploadDrive}
                    onChange={(e) => updatePrefs({ uploadDrive: e.target.checked })}
                  />
                  <span>Unggah ke Google Drive</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.sendEmail}
                    onChange={(e) => updatePrefs({ sendEmail: e.target.checked })}
                  />
                  <span>Kirim salinan ke Gmail</span>
                </label>
                <label className="inline-flex items-center gap-2 font-semibold text-teal-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.enabled}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setConfirmDialog({ kind: 'enable_auto' });
                      } else {
                        updatePrefs({ enabled: false });
                        onToast('ok', 'Auto backup terjadwal dinonaktifkan.');
                      }
                    }}
                  />
                  <Clock className="w-3.5 h-3.5" />
                  <span>Aktifkan Auto Backup</span>
                </label>
              </div>

              <div className="text-[11px] text-slate-500">
                Terakhir: <strong className="text-slate-700">{formatTimestamp(prefs.lastRunAt)}</strong>
              </div>
            </div>

            {prefs.lastStatus && (
              <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                Status terakhir: {prefs.lastStatus}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Drive Backup History List */}
      {accessToken && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Riwayat Backup di Google Drive ({driveFiles.length})
              </h3>
              <p className="text-[11px] text-slate-500 font-mono">
                Folder: {DEFAULT_BACKUP_FOLDER_NAME}
              </p>
            </div>
            <button
              type="button"
              disabled={loadingFiles}
              onClick={() => void refreshDriveFiles()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              Segarkan
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="px-5 py-2.5">Nama File</th>
                  <th className="px-4 py-2.5">Ukuran</th>
                  <th className="px-4 py-2.5">Waktu Unggah</th>
                  <th className="px-5 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingFiles && driveFiles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      Memuat daftar file backup dari Google Drive...
                    </td>
                  </tr>
                ) : driveFiles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-slate-500">
                      Belum ada file backup di folder Google Drive. Klik &ldquo;Backup &amp; Kirim Sekarang&rdquo; untuk membuat backup pertama.
                    </td>
                  </tr>
                ) : (
                  driveFiles.map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50">
                      <td className="px-5 py-2.5 font-mono font-medium text-slate-900">{f.name}</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">
                        {formatBytes(f.sizeBytes)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                        {formatTimestamp(f.createdTime)}
                      </td>
                      <td className="px-5 py-2.5 text-right whitespace-nowrap space-x-3">
                        <a
                          href={f.webViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                        >
                          Buka <ExternalLink className="w-3 h-3" />
                        </a>
                        <button
                          type="button"
                          disabled={deletingId === f.id}
                          onClick={() => setConfirmDialog({ kind: 'delete_file', file: f })}
                          className="inline-flex items-center gap-1 font-medium text-red-600 hover:text-red-800 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          Hapus
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 24/7 Headless Raspberry Pi 3 Cron Guide */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Terminal className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Auto Backup 24/7 di Raspberry Pi 3 (Tanpa Perlu Buka Browser)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Jadwal otomatis di atas berjalan selama tab browser terbuka. Agar MySQL di Raspberry Pi 3 tetap ter-backup otomatis setiap malam pukul 02:00 ke Google Drive <strong>{DEFAULT_EMAIL}</strong> meski tidak ada yang membuka aplikasi, gunakan skrip{' '}
                <span className="font-mono text-slate-800">devops/backup_mysql_to_gdrive.sh</span>:
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(CRON_SCRIPT_SNIPPET);
              setCopiedCron(true);
              setTimeout(() => setCopiedCron(false), 1800);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0 cursor-pointer"
          >
            {copiedCron ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
            {copiedCron ? 'Disalin' : 'Salin'}
          </button>
        </div>
        <pre className="p-3.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
          {CRON_SCRIPT_SNIPPET}
        </pre>
      </div>

      {/* Explicit Confirmation Modal for Workspace Mutations */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[1250] flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-amber-100 text-amber-800 shrink-0">
                {confirmDialog.kind === 'delete_file' ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <Mail className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-slate-900">
                  {confirmDialog.kind === 'run_now'
                    ? 'Konfirmasi Backup & Kirim Email'
                    : confirmDialog.kind === 'enable_auto'
                    ? 'Aktifkan Auto Backup Terjadwal?'
                    : 'Hapus File Backup dari Google Drive?'}
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {confirmDialog.kind === 'run_now' && (
                    <>
                      Sistem akan membuat backup database ({prefs.format.toUpperCase()})
                      {prefs.uploadDrive ? ` dan mengunggahnya ke folder Google Drive "${DEFAULT_BACKUP_FOLDER_NAME}"` : ''}
                      {prefs.sendEmail ? ` serta mengirim email beserta lampiran (≤14 MB) ke ${prefs.recipientEmail}` : ''}. Lanjutkan?
                    </>
                  )}
                  {confirmDialog.kind === 'enable_auto' && (
                    <>
                      Selama tab aplikasi terbuka dan akun Google terhubung, backup ({prefs.format.toUpperCase()}) akan otomatis dijalankan setiap{' '}
                      <strong>{prefs.intervalHours} jam</strong>
                      {prefs.uploadDrive ? ' ke Google Drive' : ''}
                      {prefs.sendEmail ? ` dan dikirim ke ${prefs.recipientEmail}` : ''}.
                    </>
                  )}
                  {confirmDialog.kind === 'delete_file' && (
                    <>
                      File <strong className="font-mono">{confirmDialog.file.name}</strong> akan dihapus permanen dari folder Google Drive Anda. Tindakan ini tidak dapat dibatalkan.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const current = confirmDialog;
                  setConfirmDialog(null);
                  if (current.kind === 'run_now') {
                    void executeBackup();
                  } else if (current.kind === 'enable_auto') {
                    updatePrefs({ enabled: true });
                    onToast('ok', `Auto backup diaktifkan setiap ${prefs.intervalHours} jam.`);
                  } else if (current.kind === 'delete_file') {
                    void handleConfirmDeleteDrive(current.file);
                  }
                }}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer ${
                  confirmDialog.kind === 'delete_file'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-teal-700 hover:bg-teal-800'
                }`}
              >
                {confirmDialog.kind === 'delete_file' ? 'Ya, Hapus File' : 'Ya, Konfirmasi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
