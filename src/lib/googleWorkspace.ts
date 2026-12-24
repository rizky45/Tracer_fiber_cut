import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * Minimum least-privilege Google Workspace scopes:
 * - drive.file: only create/manage backup folders and files created by this app
 * - gmail.send: only send backup summary/attachment emails requested by the user
 */
export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

export const DEFAULT_BACKUP_FOLDER_NAME = 'tracer_fiber_cut_backups';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'consent select_account' });

let isSigningIn = false;
// Strictly in-memory token cache — NEVER persisted to localStorage or sessionStorage
let cachedAccessToken: string | null = null;

export function initGoogleWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signInGoogleWorkspace(): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal mendapatkan akses Google Workspace. Silakan coba lagi.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleWorkspace(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export interface DriveBackupFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdTime: string;
  webViewLink: string;
}

async function parseGoogleError(res: Response, fallback: string): Promise<Error> {
  try {
    const data = await res.json();
    const msg = data?.error?.message || fallback;
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    return err;
  } catch {
    const err = new Error(fallback) as Error & { status?: number };
    err.status = res.status;
    return err;
  }
}

/**
 * Finds or creates the dedicated `tracer_fiber_cut_backups` folder in Google Drive.
 */
export async function ensureBackupFolder(
  accessToken: string,
  folderName = DEFAULT_BACKUP_FOLDER_NAME
): Promise<string> {
  const safeName = folderName.replace(/[^a-zA-Z0-9_-]/g, '_');
  const query = encodeURIComponent(
    `name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=5`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!searchRes.ok) {
    throw await parseGoogleError(searchRes, 'Gagal mencari folder backup di Google Drive.');
  }
  const searchData = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (searchData.files && searchData.files.length > 0) {
    return searchData.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw await parseGoogleError(createRes, 'Gagal membuat folder backup di Google Drive.');
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

/**
 * Uploads a database backup file (.json or .sql) into the Google Drive backup folder.
 */
export async function uploadBackupToDrive(params: {
  accessToken: string;
  folderId: string;
  filename: string;
  content: string;
  mimeType: string;
}): Promise<DriveBackupFile> {
  const boundary = `tfc_backup_${Date.now().toString(36)}`;
  const metadata = {
    name: params.filename,
    parents: [params.folderId],
    mimeType: params.mimeType,
  };

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${params.mimeType}; charset=UTF-8`,
    '',
    params.content,
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,createdTime,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (!res.ok) {
    throw await parseGoogleError(res, 'Gagal mengunggah file backup ke Google Drive.');
  }
  const data = (await res.json()) as {
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    createdTime?: string;
    webViewLink?: string;
  };
  return {
    id: data.id,
    name: data.name,
    mimeType: data.mimeType || params.mimeType,
    sizeBytes: Number(data.size || new TextEncoder().encode(params.content).length),
    createdTime: data.createdTime || new Date().toISOString(),
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

/**
 * Lists backup files created by this app in the dedicated Drive folder (newest first).
 */
export async function listDriveBackups(
  accessToken: string,
  folderId: string
): Promise<DriveBackupFile[]> {
  const safeId = folderId.replace(/[^a-zA-Z0-9_-]/g, '');
  const query = encodeURIComponent(`'${safeId}' in parents and trashed=false`);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&orderBy=createdTime desc&pageSize=30&fields=files(id,name,mimeType,size,createdTime,webViewLink)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    throw await parseGoogleError(res, 'Gagal memuat daftar backup dari Google Drive.');
  }
  const data = (await res.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      createdTime?: string;
      webViewLink?: string;
    }>;
  };
  return (data.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    sizeBytes: Number(f.size || 0),
    createdTime: f.createdTime || '',
    webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
  }));
}

/**
 * Deletes a specific backup file from Google Drive.
 * Callers MUST show an explicit user confirmation dialog before invoking this function.
 */
export async function deleteDriveBackup(accessToken: string, fileId: string): Promise<void> {
  const safeId = encodeURIComponent(fileId);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${safeId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok && res.status !== 204) {
    throw await parseGoogleError(res, 'Gagal menghapus file backup dari Google Drive.');
  }
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function utf8ToBase64Url(text: string): string {
  return utf8ToBase64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function foldBase64(b64: string): string {
  return b64.match(/.{1,76}/g)?.join('\r\n') || b64;
}

/**
 * Sends a database backup notification + optional file attachment via Gmail API.
 * Callers MUST obtain explicit user confirmation (or explicitly confirmed schedule) before sending.
 */
export async function sendBackupEmailViaGmail(params: {
  accessToken: string;
  to: string;
  subject: string;
  bodyText: string;
  filename?: string;
  attachmentContent?: string;
  attachmentMimeType?: string;
}): Promise<{ id: string }> {
  const to = params.to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw new Error('Alamat email tujuan tidak valid.');
  }

  const encodedSubject = `=?UTF-8?B?${utf8ToBase64(params.subject)}?=`;
  const boundary = `tfc_mail_${Date.now().toString(36)}`;
  const attachBytes = params.attachmentContent
    ? new TextEncoder().encode(params.attachmentContent).length
    : 0;
  const shouldAttach =
    Boolean(params.filename && params.attachmentContent && params.attachmentMimeType) &&
    attachBytes <= 14 * 1024 * 1024; // Stay well under Gmail 25 MB encoded limit

  let rawMessage: string;
  if (shouldAttach) {
    const safeFilename = (params.filename || 'backup.json').replace(/["\r\n]/g, '');
    rawMessage = [
      `To: ${to}`,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      foldBase64(utf8ToBase64(params.bodyText)),
      `--${boundary}`,
      `Content-Type: ${params.attachmentMimeType}; name="${safeFilename}"`,
      `Content-Disposition: attachment; filename="${safeFilename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      foldBase64(utf8ToBase64(params.attachmentContent || '')),
      `--${boundary}--`,
      '',
    ].join('\r\n');
  } else {
    rawMessage = [
      `To: ${to}`,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      foldBase64(utf8ToBase64(params.bodyText)),
      '',
    ].join('\r\n');
  }

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: utf8ToBase64Url(rawMessage) }),
  });

  if (!res.ok) {
    throw await parseGoogleError(res, 'Gagal mengirim email backup melalui Gmail.');
  }
  const data = (await res.json()) as { id: string };
  return { id: data.id };
}
