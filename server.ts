import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  calculatePolylineLengthKm,
  findAutoConnectedPaths,
  getFiberColorInfo,
  splitPolylineAtNode,
  traceOtdrCutAlongChain,
} from './src/lib/geo.ts';
import type {
  AppUserPublic,
  BackboneRoute,
  CableSegment,
  CoreSplice,
  CoreStatus,
  DcOtb,
  FiberCore,
  FiberCutEvent,
  IncidentStatus,
  NetworkNode,
  NodeType,
  SegmentStatus,
  SpliceStatus,
  TraceDirection,
  UserRole,
} from './src/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT ?? 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ENV_ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim();
const ENV_ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();

interface StoredUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  saltHex: string;
  hashHex: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface VerifiedSession {
  userId: string;
  sub: string;
  fullName: string;
  role: UserRole;
}

interface StoredSession {
  tokenHash: string;
  userId: string;
  username: string;
  fullName: string;
  role: UserRole;
  expiresAt: number;
}

const SESSION_COOKIE_NAME = 'tfc_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const users: StoredUser[] = [];
const userSessions = new Map<string, StoredSession>();

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function parseCookies(cookieHeader: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractAuthToken(req: express.Request): { token: string; source: 'bearer' | 'cookie' | null } {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie || '');
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], source: 'cookie' };
  }
  return { token: '', source: null };
}

function isSecureRequest(req: express.Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function buildCookieHeader(req: express.Request, value: string, maxAgeSeconds: number): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function createPreviewSession(
  req: express.Request,
  res: express.Response,
  session: { userId: string; username: string; fullName: string; role: UserRole }
): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const now = Date.now();
  for (const [k, s] of userSessions.entries()) {
    if (s.expiresAt <= now) userSessions.delete(k);
  }
  userSessions.set(tokenHash, {
    tokenHash,
    userId: session.userId,
    username: session.username,
    fullName: session.fullName,
    role: session.role,
    expiresAt: now + SESSION_TTL_MS,
  });
  res.setHeader('Set-Cookie', buildCookieHeader(req, rawToken, Math.floor(SESSION_TTL_MS / 1000)));
  return rawToken;
}

function resolvePreviewSession(req: express.Request): { session: VerifiedSession | null; source: 'bearer' | 'cookie' | null } {
  const { token, source } = extractAuthToken(req);
  if (!token) return { session: null, source: null };
  const stored = userSessions.get(hashSessionToken(token));
  if (stored && stored.expiresAt > Date.now()) {
    if (stored.userId !== 'env-admin') {
      const user = users.find((u) => u.id === stored.userId);
      if (!user || !user.isActive) {
        userSessions.delete(stored.tokenHash);
        return { session: null, source };
      }
      return {
        source,
        session: {
          userId: user.id,
          sub: user.username,
          fullName: user.fullName,
          role: user.role,
        },
      };
    }
    return {
      source,
      session: {
        userId: stored.userId,
        sub: stored.username,
        fullName: stored.fullName,
        role: stored.role,
      },
    };
  }
  if (source === 'bearer') {
    const legacy = verifyToken(token);
    if (legacy) return { session: legacy, source };
  }
  return { session: null, source };
}

function verifyCsrfForCookieMutation(req: express.Request): boolean {
  const method = req.method.toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return true;
  if (req.headers['x-requested-with']) return true;
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

function toPublicUser(u: StoredUser): AppUserPublic {
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    role: u.role,
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
  };
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function verifyPasswordScrypt(password: string, saltHex: string, expectedHex: string): boolean {
  const actual = Buffer.from(hashPasswordScrypt(password, saltHex), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function safeCompareString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(session: { userId: string; username: string; fullName: string; role: UserRole }): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: session.userId,
      sub: session.username,
      name: session.fullName,
      role: session.role,
      iat: Date.now(),
      exp: Date.now() + 12 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token: string): VerifiedSession | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!safeCompareString(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      sub?: string;
      name?: string;
      role?: UserRole;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    if (parsed.role !== 'admin' && parsed.role !== 'teknis') return null;
    return {
      userId: parsed.uid || 'env-admin',
      sub: parsed.sub,
      fullName: parsed.name || parsed.sub,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

// -----------------------------------------------------------------------------
// In-Memory Normalized Store (mirrors MySQL schema tables 1:1 for live preview)
// -----------------------------------------------------------------------------

interface TelegramRuntimeConfig {
  botToken: string;
  chatId: string;
  autoAlertOnCut: boolean;
  autoAlertOnResolve: boolean;
  lastSentAt: string | null;
}

const telegramConfig: TelegramRuntimeConfig = {
  botToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  chatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
  autoAlertOnCut: true,
  autoAlertOnResolve: true,
  lastSentAt: null,
};

function getTelegramPublic() {
  const masked =
    telegramConfig.chatId.length > 4
      ? `${telegramConfig.chatId.slice(0, 2)}••••${telegramConfig.chatId.slice(-2)}`
      : telegramConfig.chatId
      ? '••••'
      : '';
  return {
    configured: Boolean(telegramConfig.botToken && telegramConfig.chatId),
    chatIdMasked: masked,
    botTokenSet: Boolean(telegramConfig.botToken),
    autoAlertOnCut: telegramConfig.autoAlertOnCut,
    autoAlertOnResolve: telegramConfig.autoAlertOnResolve,
    lastSentAt: telegramConfig.lastSentAt,
  };
}

// Geographically real Jakarta-area Fiber Backbone topology demonstrating:
// DC -> JB-01 -> ODC-01 -> [Branch B: ODC-01 -> Shelter Senayan -> Cabang Bintaro]
//                       -> [Branch C: ODC-01 -> JB-02 -> OLT Cawang -> Cabang Bekasi]
const nodes: NetworkNode[] = [
  {
    id: 'node-dc-kuningan',
    code: 'DC-KNG-01',
    name: 'Datacenter Cyber Kuningan',
    type: 'DC',
    lat: -6.23834,
    lng: 106.82615,
    address: 'Jl. Kuningan Barat No. 8, Jakarta Selatan',
    description: 'Server OLT Core Datacenter utama (asal ukur OTDR Backbone)',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'node-jb-sudirman',
    code: 'JB-SDR-01',
    name: 'JB Dome Semanggi Barat',
    type: 'JB',
    lat: -6.22481,
    lng: 106.81142,
    address: 'Simpang Semanggi, Jl. Jend. Sudirman',
    description: 'Joint Box Dome 48C percabangan feeder ke ODC Senayan & OLT Slipi',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:05:00Z',
  },
  {
    id: 'node-odc-senayan',
    code: 'ODC-SNY-01',
    name: 'ODC Senayan City',
    type: 'ODC',
    lat: -6.22731,
    lng: 106.79784,
    address: 'Jl. Asia Afrika Lot 19, Senayan',
    description: 'Optical Distribution Cabinet percabangan utama ke arah Barat & Selatan',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:10:00Z',
  },
  {
    id: 'node-shelter-kby',
    code: 'SHL-KBY-01',
    name: 'Shelter Kebayoran Lama',
    type: 'SHELTER',
    lat: -6.24495,
    lng: 106.78105,
    address: 'Jl. Ciledug Raya No. 45, Kebayoran Lama',
    description: 'Shelter repeater & distribusi backbone cabang Bintaro',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:15:00Z',
  },
  {
    id: 'node-cab-bintaro',
    code: 'CAB-BTR-01',
    name: 'Kantor Cabang Bintaro',
    type: 'CABANG',
    lat: -6.27192,
    lng: 106.75948,
    address: 'Jl. Bintaro Utama Raya Sektor 3A',
    description: 'Kantor Cabang & OLT akses pelanggan area Bintaro',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:20:00Z',
  },
  {
    id: 'node-olt-tebet',
    code: 'OLT-TBT-01',
    name: 'OLT Shelter Tebet',
    type: 'OLT',
    lat: -6.22618,
    lng: 106.85482,
    address: 'Jl. Prof. Dr. Soepomo, Tebet',
    description: 'Node OLT cabang Timur menuju Cawang',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:25:00Z',
  },
  {
    id: 'node-jb-cawang',
    code: 'JB-CWG-02',
    name: 'JB Dome Simpang Cawang',
    type: 'JB',
    lat: -6.24655,
    lng: 106.87324,
    address: 'Jl. Letjen MT Haryono, Cawang',
    description: 'JB Dome persimpangan arah Kalimalang & Pondok Gede',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:30:00Z',
  },
  {
    id: 'node-cab-kalimalang',
    code: 'CAB-KLM-01',
    name: 'Kantor Cabang Kalimalang',
    type: 'CABANG',
    lat: -6.24895,
    lng: 106.90612,
    address: 'Jl. Raya Kalimalang No. 112, Jakarta Timur',
    description: 'Server OLT Kantor Cabang Kalimalang',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:35:00Z',
  },
  {
    id: 'node-shl-pgd',
    code: 'SHL-PGD-01',
    name: 'Shelter Pondok Gede',
    type: 'SHELTER',
    lat: -6.28048,
    lng: 106.88912,
    address: 'Jl. Raya Pondok Gede No. 22',
    description: 'Shelter ujung Selatan-Timur dari percabangan JB Dome Cawang',
    canBeOtdrOrigin: true,
    createdAt: '2026-12-01T08:40:00Z',
  },
];

function makeSegment(
  partial: Omit<CableSegment, 'lengthKm' | 'createdAt'> & { slackKm?: number }
): CableSegment {
  const geoLen = calculatePolylineLengthKm(partial.points);
  const slackKm = partial.slackKm ?? 0;
  return {
    ...partial,
    slackKm,
    lengthKm: Number((geoLen + slackKm).toFixed(4)),
    createdAt: '2026-12-01T09:00:00Z',
  };
}

const segments: CableSegment[] = [
  makeSegment({
    id: 'seg-a-jb1',
    code: 'SEG-01',
    name: 'Feeder DC Kuningan – JB Semanggi',
    fromNodeId: 'node-dc-kuningan',
    toNodeId: 'node-jb-sudirman',
    points: [
      { lat: -6.23834, lng: 106.82615 },
      { lat: -6.23415, lng: 106.82365 },
      { lat: -6.23052, lng: 106.82112 },
      { lat: -6.22814, lng: 106.81655 },
      { lat: -6.22481, lng: 106.81142 },
    ],
    slackKm: 0.08,
    cableCapacity: 48,
    cableType: 'Feeder',
    installationType: 'Duct',
    status: 'active',
    color: '#0f766e',
    notes: 'Feeder utama Duct 48C dari OLT Datacenter menuju JB Dome Semanggi.',
  }),
  makeSegment({
    id: 'seg-jb1-odc1',
    code: 'SEG-02',
    name: 'Backbone JB Semanggi – ODC Senayan',
    fromNodeId: 'node-jb-sudirman',
    toNodeId: 'node-odc-senayan',
    points: [
      { lat: -6.22481, lng: 106.81142 },
      { lat: -6.22562, lng: 106.80705 },
      { lat: -6.22688, lng: 106.80245 },
      { lat: -6.22731, lng: 106.79784 },
    ],
    slackKm: 0.06,
    cableCapacity: 24,
    cableType: 'Backbone',
    installationType: 'Underground',
    status: 'active',
    color: '#0284c7',
    notes: 'Menghubungkan JB Semanggi Barat ke ODC Senayan City.',
  }),
  makeSegment({
    id: 'seg-odc1-kby',
    code: 'SEG-03',
    name: 'Cabang ODC Senayan – Shelter Kebayoran',
    fromNodeId: 'node-odc-senayan',
    toNodeId: 'node-shelter-kby',
    points: [
      { lat: -6.22731, lng: 106.79784 },
      { lat: -6.23214, lng: 106.79458 },
      { lat: -6.23718, lng: 106.78972 },
      { lat: -6.24142, lng: 106.78485 },
      { lat: -6.24495, lng: 106.78105 },
    ],
    slackKm: 0.05,
    cableCapacity: 24,
    cableType: 'Branch',
    installationType: 'Aerial',
    status: 'active',
    color: '#2563eb',
    notes: 'Jalur udara melewati Hang Lekir & Pakubuwono.',
  }),
  makeSegment({
    id: 'seg-kby-btr',
    code: 'SEG-04',
    name: 'Cabang Shelter Kebayoran – Bintaro',
    fromNodeId: 'node-shelter-kby',
    toNodeId: 'node-cab-bintaro',
    points: [
      { lat: -6.24495, lng: 106.78105 },
      { lat: -6.25085, lng: 106.77595 },
      { lat: -6.25715, lng: 106.77068 },
      { lat: -6.26382, lng: 106.76542 },
      { lat: -6.27192, lng: 106.75948 },
    ],
    slackKm: 0.1,
    cableCapacity: 12,
    cableType: 'Branch',
    installationType: 'Aerial',
    status: 'cut',
    color: '#dc2626',
    notes: 'Terdapat insiden fiber putus akibat galian utilitas di sekitar Tanah Kusir.',
  }),
  makeSegment({
    id: 'seg-dc-tbt',
    code: 'SEG-05',
    name: 'Feeder DC Kuningan – OLT Tebet',
    fromNodeId: 'node-dc-kuningan',
    toNodeId: 'node-olt-tebet',
    points: [
      { lat: -6.23834, lng: 106.82615 },
      { lat: -6.23695, lng: 106.83215 },
      { lat: -6.23482, lng: 106.83985 },
      { lat: -6.23142, lng: 106.84695 },
      { lat: -6.22618, lng: 106.85482 },
    ],
    slackKm: 0.08,
    cableCapacity: 48,
    cableType: 'Feeder',
    installationType: 'Duct',
    status: 'active',
    color: '#0f766e',
    notes: 'Feeder Timur jalur Gatot Subroto – Tebet.',
  }),
  makeSegment({
    id: 'seg-tbt-cwg',
    code: 'SEG-06',
    name: 'Backbone OLT Tebet – JB Cawang',
    fromNodeId: 'node-olt-tebet',
    toNodeId: 'node-jb-cawang',
    points: [
      { lat: -6.22618, lng: 106.85482 },
      { lat: -6.23215, lng: 106.85942 },
      { lat: -6.23892, lng: 106.86552 },
      { lat: -6.24655, lng: 106.87324 },
    ],
    slackKm: 0.05,
    cableCapacity: 24,
    cableType: 'Backbone',
    installationType: 'Underground',
    status: 'active',
    color: '#0284c7',
    notes: 'Percabangan di JB Dome Simpang Cawang menuju Kalimalang dan Pondok Gede.',
  }),
  makeSegment({
    id: 'seg-cwg-klm',
    code: 'SEG-07',
    name: 'Cabang JB Cawang – Kalimalang',
    fromNodeId: 'node-jb-cawang',
    toNodeId: 'node-cab-kalimalang',
    points: [
      { lat: -6.24655, lng: 106.87324 },
      { lat: -6.24712, lng: 106.88195 },
      { lat: -6.24785, lng: 106.89012 },
      { lat: -6.24845, lng: 106.89845 },
      { lat: -6.24895, lng: 106.90612 },
    ],
    slackKm: 0.06,
    cableCapacity: 24,
    cableType: 'Branch',
    installationType: 'Aerial',
    status: 'active',
    color: '#2563eb',
    notes: 'Cabang 1 dari JB Dome Cawang.',
  }),
  makeSegment({
    id: 'seg-cwg-pgd',
    code: 'SEG-08',
    name: 'Cabang JB Cawang – Shelter Pondok Gede',
    fromNodeId: 'node-jb-cawang',
    toNodeId: 'node-shl-pgd',
    points: [
      { lat: -6.24655, lng: 106.87324 },
      { lat: -6.25492, lng: 106.87685 },
      { lat: -6.26345, lng: 106.88122 },
      { lat: -6.27192, lng: 106.88512 },
      { lat: -6.28048, lng: 106.88912 },
    ],
    slackKm: 0.07,
    cableCapacity: 12,
    cableType: 'Branch',
    installationType: 'Aerial',
    status: 'warning',
    color: '#d97706',
    notes: 'Redaman meningkat +2.1 dB pada core 3-4, jadwal inspeksi rutin.',
  }),
];

function computeRouteLength(segmentIds: string[]): number {
  const segMap = new Map(segments.map((s) => [s.id, s]));
  const seen = new Set<string>();
  let total = 0;
  for (const id of segmentIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    total += segMap.get(id)?.lengthKm ?? 0;
  }
  return Number(total.toFixed(4));
}

const routes: BackboneRoute[] = [
  {
    id: 'route-dc-bintaro',
    code: 'RT-BARAT-01',
    name: 'DC Kuningan → JB Semanggi → ODC Senayan → Bintaro',
    originNodeId: 'node-dc-kuningan',
    destinationNodeId: 'node-cab-bintaro',
    segmentIds: ['seg-a-jb1', 'seg-jb1-odc1', 'seg-odc1-kby', 'seg-kby-btr'],
    totalLengthKm: computeRouteLength(['seg-a-jb1', 'seg-jb1-odc1', 'seg-odc1-kby', 'seg-kby-btr']),
    description: 'Rute berantai lengkap Barat dari OLT Core DC hingga Kantor Cabang Bintaro.',
    createdAt: '2026-12-01T09:10:00Z',
  },
  {
    id: 'route-dc-kalimalang',
    code: 'RT-TIMUR-01',
    name: 'DC Kuningan → OLT Tebet → JB Cawang → Kalimalang',
    originNodeId: 'node-dc-kuningan',
    destinationNodeId: 'node-cab-kalimalang',
    segmentIds: ['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-klm'],
    totalLengthKm: computeRouteLength(['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-klm']),
    description: 'Cabang 1 dari percabangan JB Dome Simpang Cawang ke arah Kalimalang.',
    createdAt: '2026-12-01T09:15:00Z',
  },
  {
    id: 'route-dc-pgd',
    code: 'RT-TIMUR-02',
    name: 'DC Kuningan → OLT Tebet → JB Cawang → Pondok Gede',
    originNodeId: 'node-dc-kuningan',
    destinationNodeId: 'node-shl-pgd',
    segmentIds: ['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-pgd'],
    totalLengthKm: computeRouteLength(['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-pgd']),
    description: 'Cabang 2 dari percabangan JB Dome Simpang Cawang menuju Shelter Pondok Gede.',
    createdAt: '2026-12-01T09:20:00Z',
  },
];

// Generate realistic core-by-core inventory for every segment
const cores: FiberCore[] = [];
function seedCoresForSegment(seg: CableSegment) {
  const count = seg.cableCapacity;
  for (let i = 1; i <= count; i += 1) {
    const info = getFiberColorInfo(i);
    let status: CoreStatus = 'spare';
    let circuitName = '';
    let customerOrLink = '';
    let attenuationDb: number | null = Number((0.28 * seg.lengthKm + 0.15).toFixed(2));

    if (seg.status === 'cut' && i <= 4) {
      status = 'cut';
      circuitName = `BB-BTR-10G-${i}`;
      customerOrLink = i === 1 ? 'Uplink OLT Bintaro Primary' : i === 2 ? 'Uplink OLT Bintaro Backup' : `Metro-E Cabang ${i}`;
      attenuationDb = null;
    } else if (seg.status === 'warning' && (i === 3 || i === 4)) {
      status = 'damaged';
      circuitName = `BB-PGD-1G-${i}`;
      customerOrLink = 'Shelter Pondok Gede Link';
      attenuationDb = Number((0.28 * seg.lengthKm + 2.4).toFixed(2));
    } else if (i <= Math.floor(count * 0.45)) {
      status = 'active';
      circuitName = `${seg.code}-C${String(i).padStart(2, '0')}`;
      customerOrLink = i <= 2 ? 'Backbone 10G DWDM' : i <= 6 ? 'Metro-E Shelter' : 'Corporate Link';
    } else if (i === Math.floor(count * 0.45) + 1 || i === Math.floor(count * 0.45) + 2) {
      status = 'reserved';
      circuitName = `RSV-${seg.code}-${i}`;
      customerOrLink = 'Cadangan Ekspansi ODC';
    } else {
      attenuationDb = null;
    }

    cores.push({
      id: `core-${seg.id}-${i}`,
      segmentId: seg.id,
      coreNumber: i,
      tubeNumber: info.tubeNumber,
      tubeColor: info.tubeColor,
      coreColor: info.coreColor,
      status,
      circuitName,
      customerOrLink,
      attenuationDb,
      destinationNote: status === 'spare' ? 'Idle / Siap Splicing' : `Tersambung di ${seg.name}`,
      updatedAt: '2026-12-21T09:00:00Z',
    });
  }
}

for (const seg of segments) {
  seedCoresForSegment(seg);
}

// Seed initial fiber cut incidents (daily maintenance recap)
const incidents: FiberCutEvent[] = [
  {
    id: 'inc-001',
    ticketCode: 'TFC-20261221-001',
    routeId: 'route-dc-bintaro',
    originNodeId: 'node-dc-kuningan',
    segmentIdsChecked: ['seg-a-jb1', 'seg-jb1-odc1', 'seg-odc1-kby', 'seg-kby-btr'],
    cutSegmentId: 'seg-kby-btr',
    cutSegmentName: 'Cabang Shelter Kebayoran – Bintaro',
    otdrDistanceKm: 8.65,
    totalChainKm: computeRouteLength(['seg-a-jb1', 'seg-jb1-odc1', 'seg-odc1-kby', 'seg-kby-btr']),
    offsetInsideSegmentKm: 2.15,
    cutLat: -6.25918,
    cutLng: 106.76895,
    googleMapsUrl: 'https://www.google.com/maps?q=-6.259180,106.768950',
    affectedCores: 'Core 1, 2, 3, 4 (Tube 1 Biru)',
    status: 'dispatch',
    severity: 'critical',
    technicianName: 'Raka Pratama & Tim Splicer A',
    rootCause: 'Galian proyek saluran air (indikasi putus total)',
    actionNotes: 'Tim dalam perjalanan membawa fusion splicer & closure 24C cadangan.',
    telegramSent: false,
    reportedAt: '2026-12-21T07:45:00Z',
    resolvedAt: null,
  },
  {
    id: 'inc-002',
    ticketCode: 'TFC-20261220-004',
    routeId: 'route-dc-pgd',
    originNodeId: 'node-dc-kuningan',
    segmentIdsChecked: ['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-pgd'],
    cutSegmentId: 'seg-cwg-pgd',
    cutSegmentName: 'Cabang JB Cawang – Shelter Pondok Gede',
    otdrDistanceKm: 8.15,
    totalChainKm: computeRouteLength(['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-pgd']),
    offsetInsideSegmentKm: 1.85,
    cutLat: -6.26105,
    cutLng: 106.87992,
    googleMapsUrl: 'https://www.google.com/maps?q=-6.261050,106.879920',
    affectedCores: 'Core 3, 4 (Macrobending / High Loss)',
    status: 'open',
    severity: 'major',
    technicianName: 'Budi Santoso',
    rootCause: 'Kabel udara tertekan dahan pohon dekat Jl. Jatiwaringin',
    actionNotes: 'Monitoring redaman +2.4 dB, dijadwalkan perapian slack pagi ini.',
    telegramSent: false,
    reportedAt: '2026-12-20T16:20:00Z',
    resolvedAt: null,
  },
  {
    id: 'inc-003',
    ticketCode: 'TFC-20261219-002',
    routeId: 'route-dc-kalimalang',
    originNodeId: 'node-dc-kuningan',
    segmentIdsChecked: ['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-klm'],
    cutSegmentId: 'seg-cwg-klm',
    cutSegmentName: 'Cabang JB Cawang – Kalimalang',
    otdrDistanceKm: 7.45,
    totalChainKm: computeRouteLength(['seg-dc-tbt', 'seg-tbt-cwg', 'seg-cwg-klm']),
    offsetInsideSegmentKm: 1.15,
    cutLat: -6.24745,
    cutLng: 106.88585,
    googleMapsUrl: 'https://www.google.com/maps?q=-6.247450,106.885850',
    affectedCores: 'Core 1, 2 (Tube 1 Biru)',
    status: 'resolved',
    severity: 'critical',
    technicianName: 'Deni Wijaya',
    rootCause: 'Tersangkut truk kontainer di persimpangan Kalimalang',
    actionNotes: 'Sudah re-splicing 24C + pasang JB Closure baru, redaman normal -0.18 dB.',
    telegramSent: true,
    reportedAt: '2026-12-19T14:10:00Z',
    resolvedAt: '2026-12-19T17:35:00Z',
  },
];

// Initial seeded core splices inside JB & ODC nodes for preview
const ALLOWED_SPLICE_STATUS: ReadonlySet<SpliceStatus> = new Set([
  'spliced',
  'passthrough',
  'drop',
  'cut',
  'spare',
]);

const splices: CoreSplice[] = [
  {
    id: 'spl-001',
    nodeId: 'node-jb-sudirman',
    segmentAId: 'seg-a-jb1',
    coreANumber: 1,
    segmentBId: 'seg-jb1-odc1',
    coreBNumber: 1,
    trayNumber: 1,
    status: 'spliced',
    lossDb: 0.04,
    notes: 'Backbone Utama DC Kuningan – ODC Senayan',
    updatedAt: '2026-12-20T09:00:00Z',
  },
  {
    id: 'spl-002',
    nodeId: 'node-jb-sudirman',
    segmentAId: 'seg-a-jb1',
    coreANumber: 2,
    segmentBId: 'seg-jb1-odc1',
    coreBNumber: 2,
    trayNumber: 1,
    status: 'spliced',
    lossDb: 0.05,
    notes: 'Backbone Utama Pair (RX)',
    updatedAt: '2026-12-20T09:00:00Z',
  },
  {
    id: 'spl-003',
    nodeId: 'node-jb-sudirman',
    segmentAId: 'seg-a-jb1',
    coreANumber: 3,
    segmentBId: 'seg-jb1-odc1',
    coreBNumber: 3,
    trayNumber: 1,
    status: 'passthrough',
    lossDb: 0.02,
    notes: 'Express menuju Bintaro',
    updatedAt: '2026-12-20T09:00:00Z',
  },
  {
    id: 'spl-004',
    nodeId: 'node-jb-cawang',
    segmentAId: 'seg-tbt-cwg',
    coreANumber: 1,
    segmentBId: 'seg-cwg-klm',
    coreBNumber: 1,
    trayNumber: 1,
    status: 'spliced',
    lossDb: 0.06,
    notes: 'Cabang Kalimalang Core 1',
    updatedAt: '2026-12-20T09:10:00Z',
  },
  {
    id: 'spl-005',
    nodeId: 'node-jb-cawang',
    segmentAId: 'seg-tbt-cwg',
    coreANumber: 3,
    segmentBId: 'seg-cwg-pgd',
    coreBNumber: 1,
    trayNumber: 1,
    status: 'drop',
    lossDb: 0.09,
    notes: 'Percabangan ke Shelter Pondok Gede',
    updatedAt: '2026-12-20T09:10:00Z',
  },
];

// Initial seeded OTB units inside DC nodes for preview
const otbs: DcOtb[] = [
  {
    id: 'otb-001',
    nodeId: 'node-dc-kuningan',
    code: 'OTB-BARAT-01',
    name: 'OTB Feeder Barat (Semanggi)',
    rackLocation: 'Rack A1 · U12–U15',
    portCapacity: 48,
    linkedSegmentId: 'seg-a-jb1',
    notes: 'Terminasi utama kabel Feeder Duct 48C arah JB Semanggi & Senayan',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-20T10:00:00Z',
  },
  {
    id: 'otb-002',
    nodeId: 'node-dc-kuningan',
    code: 'OTB-TIMUR-01',
    name: 'OTB Feeder Timur (Tebet)',
    rackLocation: 'Rack A1 · U16–U19',
    portCapacity: 48,
    linkedSegmentId: 'seg-dc-tbt',
    notes: 'Terminasi kabel Feeder Duct 48C arah OLT Tebet & JB Cawang',
    createdAt: '2026-12-01T10:05:00Z',
    updatedAt: '2026-12-20T10:05:00Z',
  },
];

// -----------------------------------------------------------------------------
// Helper: Send Real Telegram Bot Notification (strictly to api.telegram.org)
// -----------------------------------------------------------------------------

async function sendTelegramMessage(text: string): Promise<{ ok: boolean; error?: string }> {
  if (!telegramConfig.botToken || !telegramConfig.chatId) {
    return { ok: false, error: 'Token Bot Telegram atau Chat ID belum dikonfigurasi.' };
  }
  const url = `https://api.telegram.org/bot${encodeURIComponent(telegramConfig.botToken)}/sendMessage`;
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramConfig.chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
    });
    const json = (await resp.json()) as { ok?: boolean; description?: string };
    if (!resp.ok || !json.ok) {
      return { ok: false, error: json.description || `HTTP ${resp.status}` };
    }
    telegramConfig.lastSentAt = new Date().toISOString();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal terhubung ke Telegram API.' };
  }
}

// -----------------------------------------------------------------------------
// Express App Setup
// -----------------------------------------------------------------------------

const app = express();
app.use(express.json({ limit: '12mb' }));

// Security headers suitable for preview iframe
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Public health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'tracer_fiber_cut', timestamp: new Date().toISOString() });
});

// Auth status check
app.get('/api/auth/status', (req, res) => {
  const hasAdmin = users.some((u) => u.role === 'admin' && u.isActive);
  const requiresSetup = !ENV_ADMIN_PASSWORD && !hasAdmin;
  const { session } = resolvePreviewSession(req);
  res.json({
    requiresSetup,
    authenticated: Boolean(session),
    username: session?.sub ?? null,
    fullName: session?.fullName ?? null,
    role: session?.role ?? null,
    envPasswordActive: Boolean(ENV_ADMIN_PASSWORD),
  });
});

// First-run admin setup/claim route (atomic one-time lock)
app.post('/api/auth/setup', (req, res) => {
  const hasAdmin = users.some((u) => u.role === 'admin' && u.isActive);
  if (ENV_ADMIN_PASSWORD || hasAdmin) {
    res.status(409).json({ error: 'Akun admin sudah dikonfigurasi. Silakan login.' });
    return;
  }
  const username = String(req.body?.username || 'admin').trim().toLowerCase();
  const fullName = String(req.body?.fullName || 'Administrator Utama').trim();
  const password = String(req.body?.password || '');
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'Username harus 3–40 karakter (huruf kecil, angka, titik, atau underscore).' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password admin minimal 6 karakter.' });
    return;
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = hashPasswordScrypt(password, saltHex);
  const adminUser: StoredUser = {
    id: uid('usr'),
    username,
    fullName: fullName || username,
    role: 'admin',
    saltHex,
    hashHex,
    isActive: true,
    lastLoginAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  users.push(adminUser);
  const token = createPreviewSession(req, res, {
    userId: adminUser.id,
    username: adminUser.username,
    fullName: adminUser.fullName,
    role: adminUser.role,
  });
  res.status(201).json({
    token,
    username: adminUser.username,
    fullName: adminUser.fullName,
    role: adminUser.role,
  });
});

// Login route (supports ENV admin, registered admin, and teknis accounts)
app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  // Check env-configured super admin first
  if (ENV_ADMIN_PASSWORD && safeCompareString(username, ENV_ADMIN_USERNAME.toLowerCase())) {
    if (!safeCompareString(password, ENV_ADMIN_PASSWORD)) {
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }
    const token = createPreviewSession(req, res, {
      userId: 'env-admin',
      username: ENV_ADMIN_USERNAME,
      fullName: 'Administrator Utama',
      role: 'admin',
    });
    res.json({
      token,
      username: ENV_ADMIN_USERNAME,
      fullName: 'Administrator Utama',
      role: 'admin',
    });
    return;
  }

  const found = users.find((u) => u.username === username);
  if (!found) {
    if (!ENV_ADMIN_PASSWORD && users.length === 0) {
      res.status(400).json({ error: 'Akun admin belum diinisialisasi. Buat akun admin terlebih dahulu.' });
      return;
    }
    res.status(401).json({ error: 'Username atau password salah.' });
    return;
  }

  if (!found.isActive) {
    res.status(403).json({ error: 'Akun ini sedang dinonaktifkan oleh administrator.' });
    return;
  }

  if (!verifyPasswordScrypt(password, found.saltHex, found.hashHex)) {
    res.status(401).json({ error: 'Username atau password salah.' });
    return;
  }

  found.lastLoginAt = new Date().toISOString();
  const token = createPreviewSession(req, res, {
    userId: found.id,
    username: found.username,
    fullName: found.fullName,
    role: found.role,
  });
  res.json({
    token,
    username: found.username,
    fullName: found.fullName,
    role: found.role,
  });
});

app.post('/api/auth/logout', (req, res) => {
  const { token, source } = extractAuthToken(req);
  if (source === 'cookie' && !verifyCsrfForCookieMutation(req)) {
    res.status(403).json({ error: 'Permintaan logout tidak valid.' });
    return;
  }
  if (token) {
    userSessions.delete(hashSessionToken(token));
  }
  res.setHeader('Set-Cookie', buildCookieHeader(req, '', 0));
  res.json({ ok: true });
});

// Auth middleware for all protected API endpoints
function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const { session, source } = resolvePreviewSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sesi login tidak valid. Silakan login kembali.' });
    return;
  }
  if (source === 'cookie' && !verifyCsrfForCookieMutation(req)) {
    res.status(403).json({ error: 'Permintaan tidak valid (proteksi CSRF).' });
    return;
  }
  (req as express.Request & { authUser?: VerifiedSession }).authUser = session;
  next();
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  requireAuth(req, res, () => {
    const authUser = (req as express.Request & { authUser?: VerifiedSession }).authUser;
    if (!authUser || authUser.role !== 'admin') {
      res.status(403).json({ error: 'Akses ditolak. Menu ini hanya untuk akun Administrator.' });
      return;
    }
    next();
  });
}

// --- USER MANAGEMENT (ADMIN ONLY) ---
app.get('/api/users', requireAdmin, (_req, res) => {
  res.json(users.map(toPublicUser));
});

app.post('/api/users', requireAdmin, (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const fullName = String(req.body?.fullName || '').trim();
  const password = String(req.body?.password || '');
  const role = req.body?.role === 'admin' ? 'admin' : 'teknis';

  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'Username harus 3–40 karakter (huruf kecil, angka, titik, dash, atau underscore).' });
    return;
  }
  if (fullName.length < 2) {
    res.status(400).json({ error: 'Nama lengkap wajib diisi.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password minimal 6 karakter.' });
    return;
  }
  if (users.some((u) => u.username === username)) {
    res.status(409).json({ error: `Username "${username}" sudah terdaftar.` });
    return;
  }

  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = hashPasswordScrypt(password, saltHex);
  const user: StoredUser = {
    id: uid('usr'),
    username,
    fullName,
    role,
    saltHex,
    hashHex,
    isActive: true,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  res.status(201).json(toPublicUser(user));
});

app.put('/api/users/:id', requireAdmin, (req, res) => {
  const authUser = (req as express.Request & { authUser?: VerifiedSession }).authUser;
  const idx = users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  const existing = users[idx];
  const nextRole: UserRole =
    req.body?.role === 'admin' || req.body?.role === 'teknis' ? req.body.role : existing.role;
  const nextActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : existing.isActive;
  const nextFullName = req.body?.fullName !== undefined ? String(req.body.fullName).trim() : existing.fullName;

  // Prevent locking out the last active admin
  if (existing.role === 'admin' && (nextRole !== 'admin' || !nextActive)) {
    const otherActiveAdmins = users.filter(
      (u) => u.id !== existing.id && u.role === 'admin' && u.isActive
    ).length;
    if (otherActiveAdmins === 0 && !ENV_ADMIN_PASSWORD) {
      res.status(400).json({ error: 'Tidak dapat menonaktifkan atau menurunkan role admin terakhir.' });
      return;
    }
    if (authUser && authUser.userId === existing.id && !nextActive) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
      return;
    }
  }

  let saltHex = existing.saltHex;
  let hashHex = existing.hashHex;
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 6) {
      res.status(400).json({ error: 'Password baru minimal 6 karakter.' });
      return;
    }
    saltHex = crypto.randomBytes(16).toString('hex');
    hashHex = hashPasswordScrypt(req.body.password, saltHex);
  }

  const updated: StoredUser = {
    ...existing,
    fullName: nextFullName || existing.fullName,
    role: nextRole,
    isActive: nextActive,
    saltHex,
    hashHex,
  };
  users[idx] = updated;
  if (!nextActive || hashHex !== existing.hashHex) {
    for (const [k, s] of userSessions.entries()) {
      if (s.userId === existing.id) userSessions.delete(k);
    }
  }
  res.json(toPublicUser(updated));
});

app.delete('/api/users/:id', requireAdmin, (req, res) => {
  const authUser = (req as express.Request & { authUser?: VerifiedSession }).authUser;
  const idx = users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    return;
  }
  const target = users[idx];
  if (authUser && authUser.userId === target.id) {
    res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan.' });
    return;
  }
  if (target.role === 'admin') {
    const otherAdmins = users.filter((u) => u.id !== target.id && u.role === 'admin' && u.isActive).length;
    if (otherAdmins === 0 && !ENV_ADMIN_PASSWORD) {
      res.status(400).json({ error: 'Tidak dapat menghapus admin aktif terakhir.' });
      return;
    }
  }
  for (const [k, s] of userSessions.entries()) {
    if (s.userId === target.id) userSessions.delete(k);
  }
  users.splice(idx, 1);
  res.json({ ok: true });
});

// Bootstrap all GIS & operational data
app.get('/api/bootstrap', requireAuth, (_req, res) => {
  // Recompute route totals dynamically to guarantee zero stale values
  const freshRoutes = routes.map((r) => ({
    ...r,
    totalLengthKm: computeRouteLength(r.segmentIds),
  }));
  res.json({
    nodes,
    segments,
    routes: freshRoutes,
    cores,
    splices,
    otbs,
    incidents,
    telegram: getTelegramPublic(),
  });
});

// --- ADMIN DATABASE BACKUP EXPORT (JSON / SQL, excludes passwords, sessions & secrets) ---
function escapeSqlVal(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  const s = String(val)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\0/g, '\\0');
  return `'${s}'`;
}

app.get('/api/backup/export', requireAdmin, (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase() === 'sql' ? 'sql' : 'json';
  const exportedAt = new Date().toISOString();
  const stamp = exportedAt.replace(/[:.]/g, '-').slice(0, 19);
  const freshRoutes = routes.map((r) => ({
    ...r,
    totalLengthKm: computeRouteLength(r.segmentIds),
  }));

  const payload = {
    app: 'tracer_fiber_cut',
    version: '1.0',
    exportedAt,
    summary: {
      nodes: nodes.length,
      segments: segments.length,
      routes: freshRoutes.length,
      cores: cores.length,
      splices: splices.length,
      otbs: otbs.length,
      incidents: incidents.length,
    },
    data: {
      nodes,
      segments,
      routes: freshRoutes,
      cores,
      splices,
      otbs,
      incidents,
    },
  };

  if (format === 'sql') {
    const lines: string[] = [
      `-- tracer_fiber_cut backup snapshot (preview)`,
      `-- Exported at: ${exportedAt}`,
      `-- Excludes users password hashes, sessions, and telegram tokens`,
      'SET NAMES utf8mb4;',
      'SET FOREIGN_KEY_CHECKS = 0;',
      '',
    ];
    for (const n of nodes) {
      lines.push(
        `INSERT INTO network_nodes (node_code, name, node_type, latitude, longitude, address, description, can_be_otdr_origin) VALUES (${escapeSqlVal(n.code)}, ${escapeSqlVal(n.name)}, ${escapeSqlVal(n.type)}, ${escapeSqlVal(n.lat)}, ${escapeSqlVal(n.lng)}, ${escapeSqlVal(n.address)}, ${escapeSqlVal(n.description)}, ${escapeSqlVal(n.canBeOtdrOrigin)});`
      );
    }
    lines.push('');
    for (const s of segments) {
      lines.push(
        `INSERT INTO cable_segments (segment_code, name, cable_type, installation_type, cable_capacity, geo_length_km, slack_km, status, notes) VALUES (${escapeSqlVal(s.code)}, ${escapeSqlVal(s.name)}, ${escapeSqlVal(s.cableType)}, ${escapeSqlVal(s.installationType)}, ${escapeSqlVal(s.cableCapacity)}, ${escapeSqlVal(s.lengthKm)}, ${escapeSqlVal(s.slackKm)}, ${escapeSqlVal(s.status)}, ${escapeSqlVal(s.notes)});`
      );
    }
    lines.push('', 'SET FOREIGN_KEY_CHECKS = 1;', '');
    const sqlText = lines.join('\n');
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="backup_tracer_fiber_cut_${stamp}.sql"`);
    res.send(sqlText);
    return;
  }

  const jsonText = JSON.stringify(payload, null, 2);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="backup_tracer_fiber_cut_${stamp}.json"`);
  res.send(jsonText);
});

// --- NODES CRUD ---
const ALLOWED_NODE_TYPES: ReadonlySet<NodeType> = new Set([
  'DC',
  'OLT',
  'ODC',
  'JB',
  'SHELTER',
  'CABANG',
]);

app.post('/api/nodes', requireAuth, (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const type = String(req.body?.type || 'JB').toUpperCase() as NodeType;
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const address = String(req.body?.address || '').trim();
  const description = String(req.body?.description || '').trim();
  const canBeOtdrOrigin = req.body?.canBeOtdrOrigin !== false;

  if (!code || !name || !ALLOWED_NODE_TYPES.has(type)) {
    res.status(400).json({ error: 'Kode, nama, dan tipe node (DC/OLT/ODC/JB/SHELTER/CABANG) wajib valid.' });
    return;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Koordinat lintang/bujur tidak valid.' });
    return;
  }
  const node: NetworkNode = {
    id: uid('node'),
    code,
    name,
    type,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    address,
    description,
    canBeOtdrOrigin,
    createdAt: new Date().toISOString(),
  };
  nodes.push(node);
  res.status(201).json(node);
});

app.put('/api/nodes/:id', requireAuth, (req, res) => {
  const idx = nodes.findIndex((n) => n.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Node tidak ditemukan.' });
    return;
  }
  const existing = nodes[idx];
  const lat = req.body?.lat !== undefined ? Number(req.body.lat) : existing.lat;
  const lng = req.body?.lng !== undefined ? Number(req.body.lng) : existing.lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Koordinat tidak valid.' });
    return;
  }
  const updated: NetworkNode = {
    ...existing,
    code: req.body?.code ? String(req.body.code).trim().toUpperCase() : existing.code,
    name: req.body?.name ? String(req.body.name).trim() : existing.name,
    type:
      req.body?.type && ALLOWED_NODE_TYPES.has(String(req.body.type).toUpperCase() as NodeType)
        ? (String(req.body.type).toUpperCase() as NodeType)
        : existing.type,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    address: req.body?.address !== undefined ? String(req.body.address).trim() : existing.address,
    description:
      req.body?.description !== undefined ? String(req.body.description).trim() : existing.description,
    canBeOtdrOrigin:
      req.body?.canBeOtdrOrigin !== undefined ? Boolean(req.body.canBeOtdrOrigin) : existing.canBeOtdrOrigin,
  };
  nodes[idx] = updated;
  res.json(updated);
});

app.delete('/api/nodes/:id', requireAuth, (req, res) => {
  const used = segments.some((s) => s.fromNodeId === req.params.id || s.toNodeId === req.params.id);
  if (used) {
    res.status(409).json({ error: 'Node masih dipakai oleh segmen kabel aktif. Hapus/ubah segmen terlebih dahulu.' });
    return;
  }
  const idx = nodes.findIndex((n) => n.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Node tidak ditemukan.' });
    return;
  }
  nodes.splice(idx, 1);
  res.json({ ok: true });
});

// --- SEGMENTS CRUD ---
app.post('/api/segments', requireAuth, (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const fromNodeId = String(req.body?.fromNodeId || '').trim();
  const toNodeId = String(req.body?.toNodeId || '').trim();
  const slackKm = Math.max(0, Number(req.body?.slackKm || 0));
  const cableCapacity = Math.min(288, Math.max(2, Number(req.body?.cableCapacity || 12)));
  const cableType = (['Backbone', 'Feeder', 'Branch'].includes(req.body?.cableType)
    ? req.body.cableType
    : 'Backbone') as CableSegment['cableType'];
  const installationType = (['Aerial', 'Underground', 'Duct'].includes(req.body?.installationType)
    ? req.body.installationType
    : 'Aerial') as CableSegment['installationType'];
  const rawPoints = Array.isArray(req.body?.points) ? req.body.points : [];

  if (!code || !name) {
    res.status(400).json({ error: 'Kode dan nama segmen wajib diisi.' });
    return;
  }
  if (!nodes.some((n) => n.id === fromNodeId) || !nodes.some((n) => n.id === toNodeId)) {
    res.status(400).json({ error: 'Node asal atau node tujuan segmen tidak valid.' });
    return;
  }
  if (fromNodeId === toNodeId) {
    res.status(400).json({ error: 'Node asal dan tujuan tidak boleh sama.' });
    return;
  }
  const cleanPoints = rawPoints
    .map((p: { lat?: unknown; lng?: unknown }) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
    .filter(
      (p: { lat: number; lng: number }) =>
        Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat >= -90 && p.lat <= 90 && p.lng >= -180 && p.lng <= 180
    );

  if (cleanPoints.length < 2) {
    res.status(400).json({ error: 'Minimal 2 titik koordinat diperlukan untuk segmen kabel.' });
    return;
  }

  const segColor =
    cableType === 'Feeder' ? '#0f766e' : cableType === 'Backbone' ? '#0284c7' : '#2563eb';
  const seg = makeSegment({
    id: uid('seg'),
    code,
    name,
    fromNodeId,
    toNodeId,
    points: cleanPoints,
    slackKm,
    cableCapacity,
    cableType,
    installationType,
    status: 'active',
    color: segColor,
    notes: String(req.body?.notes || '').trim(),
  });
  segments.push(seg);
  // Seed initial core rows automatically
  for (let i = 1; i <= seg.cableCapacity; i += 1) {
    const info = getFiberColorInfo(i);
    cores.push({
      id: `core-${seg.id}-${i}`,
      segmentId: seg.id,
      coreNumber: i,
      tubeNumber: info.tubeNumber,
      tubeColor: info.tubeColor,
      coreColor: info.coreColor,
      status: 'spare',
      circuitName: '',
      customerOrLink: '',
      attenuationDb: null,
      destinationNote: 'Idle / Baru dibuat',
      updatedAt: new Date().toISOString(),
    });
  }
  res.status(201).json(seg);
});

app.put('/api/segments/:id', requireAuth, (req, res) => {
  const idx = segments.findIndex((s) => s.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Segmen tidak ditemukan.' });
    return;
  }
  const existing = segments[idx];
  const allowedStatus: ReadonlySet<SegmentStatus> = new Set(['active', 'warning', 'cut', 'maintenance']);
  const nextStatus =
    req.body?.status && allowedStatus.has(req.body.status) ? (req.body.status as SegmentStatus) : existing.status;
  const nextSlack = req.body?.slackKm !== undefined ? Math.max(0, Number(req.body.slackKm)) : existing.slackKm;
  const rawPoints = Array.isArray(req.body?.points) ? req.body.points : null;
  const nextPoints = rawPoints
    ? rawPoints
        .map((p: { lat?: unknown; lng?: unknown }) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
        .filter(
          (p: { lat: number; lng: number }) =>
            Number.isFinite(p.lat) &&
            Number.isFinite(p.lng) &&
            p.lat >= -90 &&
            p.lat <= 90 &&
            p.lng >= -180 &&
            p.lng <= 180
        )
    : existing.points;

  const nextCableType = (['Backbone', 'Feeder', 'Branch'].includes(req.body?.cableType)
    ? req.body.cableType
    : existing.cableType) as CableSegment['cableType'];
  const nextInstallationType = (['Aerial', 'Underground', 'Duct'].includes(req.body?.installationType)
    ? req.body.installationType
    : existing.installationType) as CableSegment['installationType'];
  const nextCode = req.body?.code ? String(req.body.code).trim().toUpperCase() : existing.code;
  const rawCapacity = req.body?.cableCapacity;
  const nextCapacity =
    rawCapacity !== undefined && rawCapacity !== null && rawCapacity !== ''
      ? Math.min(288, Math.max(2, Math.floor(Number(rawCapacity))))
      : existing.cableCapacity;
  if (!Number.isFinite(nextCapacity) || nextCapacity < 2 || nextCapacity > 288) {
    res.status(400).json({ error: 'Kapasitas core harus antara 2 hingga 288 core.' });
    return;
  }

  const rawCoresPerTube = req.body?.coresPerTube;
  const hasCoresPerTube =
    rawCoresPerTube !== undefined && rawCoresPerTube !== null && rawCoresPerTube !== '';
  const coresPerTube = hasCoresPerTube
    ? Math.min(24, Math.max(1, Math.floor(Number(rawCoresPerTube))))
    : 12;
  const applyTubeLayout = Boolean(req.body?.applyTubeLayout) && hasCoresPerTube;

  const nextFromNodeId = req.body?.fromNodeId ? String(req.body.fromNodeId).trim() : existing.fromNodeId;
  const nextToNodeId = req.body?.toNodeId ? String(req.body.toNodeId).trim() : existing.toNodeId;
  const fromNode = nodes.find((n) => n.id === nextFromNodeId);
  const toNode = nodes.find((n) => n.id === nextToNodeId);
  if (!fromNode || !toNode || nextFromNodeId === nextToNodeId) {
    res.status(400).json({ error: 'Node awal dan node tujuan harus valid dan tidak boleh sama.' });
    return;
  }

  const snapEndpoints = Boolean(
    req.body?.snapEndpoints || nextFromNodeId !== existing.fromNodeId || nextToNodeId !== existing.toNodeId
  );

  const finalPoints =
    nextPoints.length >= 2
      ? nextPoints.map((p: { lat: number; lng: number }) => ({ lat: p.lat, lng: p.lng }))
      : existing.points.map((p) => ({ lat: p.lat, lng: p.lng }));

  if (snapEndpoints && finalPoints.length >= 2) {
    finalPoints[0] = { lat: fromNode.lat, lng: fromNode.lng };
    finalPoints[finalPoints.length - 1] = { lat: toNode.lat, lng: toNode.lng };
  }

  const updated: CableSegment = {
    ...existing,
    code: nextCode || existing.code,
    name: req.body?.name ? String(req.body.name).trim() : existing.name,
    fromNodeId: nextFromNodeId,
    toNodeId: nextToNodeId,
    cableType: nextCableType,
    installationType: nextInstallationType,
    cableCapacity: nextCapacity,
    status: nextStatus,
    slackKm: nextSlack,
    points: finalPoints,
    lengthKm: Number((calculatePolylineLengthKm(finalPoints) + nextSlack).toFixed(4)),
    color:
      nextStatus === 'cut'
        ? '#dc2626'
        : nextStatus === 'warning'
        ? '#d97706'
        : nextStatus === 'maintenance'
        ? '#64748b'
        : nextCableType === 'Feeder'
        ? '#0f766e'
        : nextCableType === 'Backbone'
        ? '#0284c7'
        : '#2563eb',
    notes: req.body?.notes !== undefined ? String(req.body.notes).trim() : existing.notes,
  };
  segments[idx] = updated;

  const getTubeCoreByPerTube = (coreNumber: number, perTube: number) => {
    const zero = Math.max(0, coreNumber - 1);
    const tubeNumber = Math.floor(zero / perTube) + 1;
    const tubeInfo = getFiberColorInfo((tubeNumber - 1) * 12 + 1);
    const coreInfo = getFiberColorInfo((zero % perTube) + 1);
    return {
      tubeNumber,
      tubeColor: tubeInfo.tubeColor,
      coreColor: coreInfo.coreColor,
    };
  };

  // Trim excess cores if capacity was reduced
  for (let i = cores.length - 1; i >= 0; i -= 1) {
    if (cores[i].segmentId === updated.id && cores[i].coreNumber > nextCapacity) {
      cores.splice(i, 1);
    }
  }

  // Optionally relayout tube & color mapping for existing cores while preserving circuit data
  const existingCoreNumbers = new Set<number>();
  for (const c of cores) {
    if (c.segmentId !== updated.id) continue;
    existingCoreNumbers.add(c.coreNumber);
    if (applyTubeLayout) {
      const info = getTubeCoreByPerTube(c.coreNumber, coresPerTube);
      c.tubeNumber = info.tubeNumber;
      c.tubeColor = info.tubeColor;
      c.coreColor = info.coreColor;
      c.updatedAt = new Date().toISOString();
    }
  }

  // Append spare cores if capacity was increased
  for (let num = 1; num <= nextCapacity; num += 1) {
    if (!existingCoreNumbers.has(num)) {
      const info = hasCoresPerTube
        ? getTubeCoreByPerTube(num, coresPerTube)
        : getFiberColorInfo(num);
      cores.push({
        id: `core-${updated.id}-${num}`,
        segmentId: updated.id,
        coreNumber: num,
        tubeNumber: info.tubeNumber,
        tubeColor: info.tubeColor,
        coreColor: info.coreColor,
        status: 'spare',
        circuitName: '',
        customerOrLink: '',
        attenuationDb: null,
        destinationNote: 'Idle / Kapasitas ditambah',
        updatedAt: new Date().toISOString(),
      });
    }
  }

  for (const r of routes) {
    if (r.segmentIds.includes(updated.id)) {
      r.totalLengthKm = computeRouteLength(r.segmentIds);
    }
  }
  res.json(updated);
});

// Split an existing cable segment right at an intermediate node (e.g., JB/ODC)
app.post('/api/segments/:id/split', requireAuth, (req, res) => {
  const segIdx = segments.findIndex((s) => s.id === req.params.id);
  if (segIdx === -1) {
    res.status(404).json({ error: 'Segmen tidak ditemukan.' });
    return;
  }
  const seg = segments[segIdx];
  const splitNodeId = String(req.body?.nodeId || '').trim();
  const splitNode = nodes.find((n) => n.id === splitNodeId);
  const fromNode = nodes.find((n) => n.id === seg.fromNodeId);
  const toNode = nodes.find((n) => n.id === seg.toNodeId);
  if (!splitNode || !fromNode || !toNode) {
    res.status(404).json({ error: 'Node pemecah atau node ujung tidak ditemukan.' });
    return;
  }
  if (seg.fromNodeId === splitNodeId || seg.toNodeId === splitNodeId) {
    res.status(400).json({ error: 'Node ini sudah menjadi titik ujung segmen tersebut.' });
    return;
  }

  const split = splitPolylineAtNode(seg.points, { lat: splitNode.lat, lng: splitNode.lng });

  const halfSlack = Number((seg.slackKm / 2).toFixed(4));
  const rawSecondCode = `${seg.code}-B`;
  const secondCode = segments.some((s) => s.code === rawSecondCode)
    ? `${seg.code}-${Date.now().toString(36).slice(-3).toUpperCase()}`
    : rawSecondCode;

  const firstUpdated = makeSegment({
    ...seg,
    name: `${fromNode.name} – ${splitNode.name}`,
    toNodeId: splitNodeId,
    points: split.firstPoints,
    slackKm: halfSlack,
  });
  segments[segIdx] = firstUpdated;

  const secondSeg = makeSegment({
    id: uid('seg'),
    code: secondCode,
    name: `${splitNode.name} – ${toNode.name}`,
    fromNodeId: splitNodeId,
    toNodeId: seg.toNodeId,
    points: split.secondPoints,
    slackKm: halfSlack,
    cableCapacity: seg.cableCapacity,
    cableType: seg.cableType,
    installationType: seg.installationType,
    status: seg.status,
    color: seg.color,
    notes: `Hasil pemecahan jalur dari ${seg.code} di ${splitNode.code}`,
  });
  segments.push(secondSeg);

  const origCores = cores.filter((c) => c.segmentId === seg.id);
  for (const c of origCores) {
    cores.push({
      ...c,
      id: `core-${secondSeg.id}-${c.coreNumber}`,
      segmentId: secondSeg.id,
      updatedAt: new Date().toISOString(),
    });
  }

  for (const r of routes) {
    const pos = r.segmentIds.indexOf(seg.id);
    if (pos !== -1) {
      r.segmentIds.splice(pos + 1, 0, secondSeg.id);
      r.totalLengthKm = computeRouteLength(r.segmentIds);
    }
  }

  res.status(201).json({
    firstSegment: firstUpdated,
    secondSegment: secondSeg,
    distanceToLineKm: Number(split.distanceToLineKm.toFixed(4)),
  });
});

// --- CORE SPLICES CRUD (JB / ODC) ---
app.post('/api/splices', requireAuth, (req, res) => {
  const nodeId = String(req.body?.nodeId || '').trim();
  const segmentAId = String(req.body?.segmentAId || '').trim();
  const coreANumber = Math.floor(Number(req.body?.coreANumber));
  const segmentBId = String(req.body?.segmentBId || '').trim();
  const coreBNumber = Math.floor(Number(req.body?.coreBNumber));
  const trayNumber = Math.max(1, Math.min(24, Math.floor(Number(req.body?.trayNumber || 1))));
  const status = ALLOWED_SPLICE_STATUS.has(req.body?.status) ? (req.body.status as SpliceStatus) : 'spliced';
  const rawLoss = req.body?.lossDb;
  const lossDb = rawLoss === null || rawLoss === '' || rawLoss === undefined ? null : Number(rawLoss);
  const notes = String(req.body?.notes || '').trim().slice(0, 250);

  if (!nodeId || !segmentAId || !segmentBId || coreANumber < 1 || coreBNumber < 1) {
    res.status(400).json({ error: 'Node, segmen A/B, dan nomor core wajib diisi.' });
    return;
  }
  if (segmentAId === segmentBId && coreANumber === coreBNumber) {
    res.status(400).json({ error: 'Core A dan Core B tidak boleh sama.' });
    return;
  }
  const entry: CoreSplice = {
    id: uid('spl'),
    nodeId,
    segmentAId,
    coreANumber,
    segmentBId,
    coreBNumber,
    trayNumber,
    status,
    lossDb: lossDb !== null && Number.isFinite(lossDb) ? lossDb : null,
    notes,
    updatedAt: new Date().toISOString(),
  };
  splices.push(entry);
  res.status(201).json(entry);
});

app.post('/api/splices/auto', requireAuth, (req, res) => {
  const nodeId = String(req.body?.nodeId || '').trim();
  const segmentAId = String(req.body?.segmentAId || '').trim();
  const segmentBId = String(req.body?.segmentBId || '').trim();
  const trayNumber = Math.max(1, Math.min(24, Math.floor(Number(req.body?.trayNumber || 1))));
  const status = ALLOWED_SPLICE_STATUS.has(req.body?.status) ? (req.body.status as SpliceStatus) : 'spliced';
  const rawLoss = req.body?.lossDb;
  const lossDb = rawLoss === null || rawLoss === '' || rawLoss === undefined ? 0.05 : Number(rawLoss);

  const segA = segments.find((s) => s.id === segmentAId);
  const segB = segments.find((s) => s.id === segmentBId);
  if (!nodeId || !segA || !segB || segmentAId === segmentBId) {
    res.status(400).json({ error: 'Pilih 2 segmen berbeda yang terhubung ke node ini.' });
    return;
  }
  const maxCores = Math.min(segA.cableCapacity, segB.cableCapacity);
  const requested = Number(req.body?.count);
  const count = Number.isFinite(requested) && requested > 0 ? Math.min(maxCores, Math.floor(requested)) : maxCores;
  let createdCount = 0;

  for (let num = 1; num <= count; num += 1) {
    const exists = splices.some(
      (sp) =>
        sp.nodeId === nodeId &&
        ((sp.segmentAId === segmentAId && sp.coreANumber === num && sp.segmentBId === segmentBId && sp.coreBNumber === num) ||
          (sp.segmentAId === segmentBId && sp.coreANumber === num && sp.segmentBId === segmentAId && sp.coreBNumber === num))
    );
    if (!exists) {
      splices.push({
        id: uid('spl'),
        nodeId,
        segmentAId,
        coreANumber: num,
        segmentBId,
        coreBNumber: num,
        trayNumber: Math.ceil(num / 12) || trayNumber,
        status,
        lossDb: Number.isFinite(lossDb) ? lossDb : null,
        notes: 'Auto-splice 1-to-1',
        updatedAt: new Date().toISOString(),
      });
      createdCount += 1;
    }
  }
  res.status(201).json({ ok: true, createdCount });
});

app.put('/api/splices/:id', requireAuth, (req, res) => {
  const idx = splices.findIndex((sp) => sp.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Data sambungan core tidak ditemukan.' });
    return;
  }
  const ex = splices[idx];
  const rawLoss = req.body?.lossDb !== undefined ? req.body.lossDb : ex.lossDb;
  const lossDb = rawLoss === null || rawLoss === '' || rawLoss === undefined ? null : Number(rawLoss);
  const updated: CoreSplice = {
    ...ex,
    segmentAId: req.body?.segmentAId ? String(req.body.segmentAId) : ex.segmentAId,
    coreANumber: req.body?.coreANumber !== undefined ? Math.max(1, Math.floor(Number(req.body.coreANumber))) : ex.coreANumber,
    segmentBId: req.body?.segmentBId ? String(req.body.segmentBId) : ex.segmentBId,
    coreBNumber: req.body?.coreBNumber !== undefined ? Math.max(1, Math.floor(Number(req.body.coreBNumber))) : ex.coreBNumber,
    trayNumber: req.body?.trayNumber !== undefined ? Math.max(1, Math.min(24, Math.floor(Number(req.body.trayNumber)))) : ex.trayNumber,
    status: ALLOWED_SPLICE_STATUS.has(req.body?.status) ? (req.body.status as SpliceStatus) : ex.status,
    lossDb: lossDb !== null && Number.isFinite(lossDb) ? lossDb : null,
    notes: req.body?.notes !== undefined ? String(req.body.notes).trim().slice(0, 250) : ex.notes,
    updatedAt: new Date().toISOString(),
  };
  splices[idx] = updated;
  res.json(updated);
});

app.delete('/api/splices/:id', requireAuth, (req, res) => {
  const idx = splices.findIndex((sp) => sp.id === req.params.id);
  if (idx !== -1) splices.splice(idx, 1);
  res.json({ ok: true });
});

// --- DC OTBs CRUD ---
app.post('/api/otbs', requireAuth, (req, res) => {
  const nodeId = String(req.body?.nodeId || '').trim();
  const code = String(req.body?.code || '').trim().toUpperCase().slice(0, 40);
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const rackLocation = String(req.body?.rackLocation || '').trim().slice(0, 80);
  const portCapacity = Math.min(288, Math.max(2, Math.floor(Number(req.body?.portCapacity || 24))));
  const rawSeg = req.body?.linkedSegmentId;
  const linkedSegmentId = rawSeg ? String(rawSeg).trim() : null;
  const notes = String(req.body?.notes || '').trim().slice(0, 250);

  if (!nodeId || !code || !name) {
    res.status(400).json({ error: 'Node DC, kode OTB, dan nama OTB wajib diisi.' });
    return;
  }
  const now = new Date().toISOString();
  const otb: DcOtb = {
    id: uid('otb'),
    nodeId,
    code,
    name,
    rackLocation,
    portCapacity,
    linkedSegmentId,
    notes,
    createdAt: now,
    updatedAt: now,
  };
  otbs.push(otb);
  res.status(201).json(otb);
});

app.put('/api/otbs/:id', requireAuth, (req, res) => {
  const idx = otbs.findIndex((o) => o.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'OTB tidak ditemukan.' });
    return;
  }
  const ex = otbs[idx];
  const updated: DcOtb = {
    ...ex,
    code: req.body?.code ? String(req.body.code).trim().toUpperCase().slice(0, 40) : ex.code,
    name: req.body?.name ? String(req.body.name).trim().slice(0, 120) : ex.name,
    rackLocation: req.body?.rackLocation !== undefined ? String(req.body.rackLocation).trim().slice(0, 80) : ex.rackLocation,
    portCapacity: req.body?.portCapacity !== undefined
      ? Math.min(288, Math.max(2, Math.floor(Number(req.body.portCapacity) || 24)))
      : ex.portCapacity,
    linkedSegmentId: req.body?.linkedSegmentId !== undefined
      ? (req.body.linkedSegmentId ? String(req.body.linkedSegmentId).trim() : null)
      : ex.linkedSegmentId,
    notes: req.body?.notes !== undefined ? String(req.body.notes).trim().slice(0, 250) : ex.notes,
    updatedAt: new Date().toISOString(),
  };
  otbs[idx] = updated;
  res.json(updated);
});

app.delete('/api/otbs/:id', requireAuth, (req, res) => {
  const idx = otbs.findIndex((o) => o.id === req.params.id);
  if (idx !== -1) otbs.splice(idx, 1);
  res.json({ ok: true });
});

app.delete('/api/segments/:id', requireAuth, (req, res) => {
  const idx = segments.findIndex((s) => s.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Segmen tidak ditemukan.' });
    return;
  }
  const segId = req.params.id;
  segments.splice(idx, 1);
  // Clean up related cores, splices, OTBs and routes references
  for (let i = cores.length - 1; i >= 0; i -= 1) {
    if (cores[i].segmentId === segId) cores.splice(i, 1);
  }
  for (let i = splices.length - 1; i >= 0; i -= 1) {
    if (splices[i].segmentAId === segId || splices[i].segmentBId === segId) splices.splice(i, 1);
  }
  for (const o of otbs) {
    if (o.linkedSegmentId === segId) o.linkedSegmentId = null;
  }
  for (const r of routes) {
    r.segmentIds = r.segmentIds.filter((id) => id !== segId);
    r.totalLengthKm = computeRouteLength(r.segmentIds);
  }
  res.json({ ok: true });
});

// --- MULTI-SEGMENT BACKBONE ROUTES CRUD ---
app.post('/api/routes', requireAuth, (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const originNodeId = String(req.body?.originNodeId || '').trim();
  const destinationNodeId = String(req.body?.destinationNodeId || '').trim();
  const segmentIds: string[] = Array.isArray(req.body?.segmentIds)
    ? req.body.segmentIds.map((id: unknown) => String(id))
    : [];

  if (!code || !name || segmentIds.length === 0) {
    res.status(400).json({ error: 'Kode, nama jalur, dan minimal 1 segmen wajib diisi.' });
    return;
  }

  // Validate connectivity and reject broken chains using OTDR engine
  try {
    const check = traceOtdrCutAlongChain({
      originNodeId,
      segmentIds,
      otdrDistanceKm: 0,
      nodes,
      segments,
      routeName: name,
    });
    const newRoute: BackboneRoute = {
      id: uid('route'),
      code,
      name,
      originNodeId,
      destinationNodeId: destinationNodeId || originNodeId,
      segmentIds: Array.from(new Set(segmentIds)),
      totalLengthKm: check.totalChainKm,
      description: String(req.body?.description || '').trim(),
      createdAt: new Date().toISOString(),
    };
    routes.push(newRoute);
    res.status(201).json(newRoute);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Urutan segmen tidak terhubung.' });
  }
});

app.put('/api/routes/:id', requireAuth, (req, res) => {
  const idx = routes.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Rute tidak ditemukan.' });
    return;
  }
  const existing = routes[idx];
  const code = req.body?.code !== undefined ? String(req.body.code).trim().toUpperCase() : existing.code;
  const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
  const originNodeId =
    req.body?.originNodeId !== undefined ? String(req.body.originNodeId).trim() : existing.originNodeId;
  const destinationNodeId =
    req.body?.destinationNodeId !== undefined
      ? String(req.body.destinationNodeId).trim()
      : existing.destinationNodeId;
  const segmentIds: string[] = Array.isArray(req.body?.segmentIds)
    ? req.body.segmentIds.map((id: unknown) => String(id))
    : existing.segmentIds;
  const description =
    req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;

  if (!code || !name || segmentIds.length === 0) {
    res.status(400).json({ error: 'Kode, nama jalur, dan minimal 1 segmen wajib diisi.' });
    return;
  }

  try {
    const check = traceOtdrCutAlongChain({
      originNodeId,
      segmentIds,
      otdrDistanceKm: 0,
      nodes,
      segments,
      routeName: name,
    });
    const updated: BackboneRoute = {
      ...existing,
      code,
      name,
      originNodeId,
      destinationNodeId: destinationNodeId || originNodeId,
      segmentIds: Array.from(new Set(segmentIds)),
      totalLengthKm: check.totalChainKm,
      description,
    };
    routes[idx] = updated;
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Urutan segmen tidak terhubung.' });
  }
});

app.delete('/api/routes/:id', requireAuth, (req, res) => {
  const idx = routes.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Rute tidak ditemukan.' });
    return;
  }
  routes.splice(idx, 1);
  res.json({ ok: true });
});

// --- CORES CRUD ---
app.put('/api/cores/:id', requireAuth, (req, res) => {
  const idx = cores.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Core tidak ditemukan.' });
    return;
  }
  const allowedStatus: ReadonlySet<CoreStatus> = new Set(['active', 'spare', 'cut', 'reserved', 'damaged']);
  const existing = cores[idx];
  const status =
    req.body?.status && allowedStatus.has(req.body.status) ? (req.body.status as CoreStatus) : existing.status;
  const attenuationRaw = req.body?.attenuationDb;
  const attenuationDb =
    attenuationRaw === null || attenuationRaw === '' || attenuationRaw === undefined
      ? existing.attenuationDb
      : Number(attenuationRaw);

  const rawTubeNum = req.body?.tubeNumber;
  const nextTubeNumber =
    rawTubeNum !== undefined && rawTubeNum !== null && rawTubeNum !== ''
      ? Math.min(24, Math.max(1, Math.floor(Number(rawTubeNum))))
      : existing.tubeNumber;
  const nextTubeColor =
    req.body?.tubeColor !== undefined && String(req.body.tubeColor).trim()
      ? String(req.body.tubeColor).trim().slice(0, 20)
      : existing.tubeColor;
  const nextCoreColor =
    req.body?.coreColor !== undefined && String(req.body.coreColor).trim()
      ? String(req.body.coreColor).trim().slice(0, 20)
      : existing.coreColor;

  const updated: FiberCore = {
    ...existing,
    tubeNumber: Number.isFinite(nextTubeNumber) ? nextTubeNumber : existing.tubeNumber,
    tubeColor: nextTubeColor,
    coreColor: nextCoreColor,
    status,
    circuitName:
      req.body?.circuitName !== undefined ? String(req.body.circuitName).trim() : existing.circuitName,
    customerOrLink:
      req.body?.customerOrLink !== undefined
        ? String(req.body.customerOrLink).trim()
        : existing.customerOrLink,
    attenuationDb: attenuationDb !== null && Number.isFinite(attenuationDb) ? attenuationDb : null,
    destinationNote:
      req.body?.destinationNote !== undefined
        ? String(req.body.destinationNote).trim()
        : existing.destinationNote,
    updatedAt: new Date().toISOString(),
  };
  cores[idx] = updated;
  res.json(updated);
});

// --- AUTO PATHFINDER (ORIGIN -> DESTINATION MULTI-BRANCH) ---
app.post('/api/find-routes', requireAuth, (req, res) => {
  const originNodeId = String(req.body?.originNodeId || '').trim();
  const targetNodeId = String(req.body?.targetNodeId || '').trim();
  const viaNodeId = req.body?.viaNodeId ? String(req.body.viaNodeId).trim() : null;
  const excludedSegmentIds = Array.isArray(req.body?.excludedSegmentIds)
    ? req.body.excludedSegmentIds.map((id: unknown) => String(id))
    : [];
  const maxPaths = Number(req.body?.maxPaths) || 5;

  if (!originNodeId || !targetNodeId) {
    res.status(400).json({ error: 'Titik asal dan titik akhir wajib dipilih.' });
    return;
  }
  if (originNodeId === targetNodeId) {
    res.status(400).json({ error: 'Titik asal dan titik akhir tidak boleh sama.' });
    return;
  }

  const paths = findAutoConnectedPaths({
    originNodeId,
    targetNodeId,
    segments,
    viaNodeId,
    excludedSegmentIds,
    splices,
    maxPaths,
  });
  res.json({ paths });
});

// --- MULTI-SEGMENT OTDR FIBER CUT TRACE ---
app.post('/api/trace-cut', requireAuth, (req, res) => {
  const originNodeId = String(req.body?.originNodeId || '').trim();
  const routeId = req.body?.routeId ? String(req.body.routeId) : null;
  const direction: TraceDirection = req.body?.direction === 'backward' ? 'backward' : 'forward';
  const otdrDistanceKm = Number(req.body?.otdrDistanceKm);
  let segmentIds: string[] = Array.isArray(req.body?.segmentIds)
    ? req.body.segmentIds.map((id: unknown) => String(id))
    : [];
  let routeName = 'Jalur Kustom';

  if (routeId) {
    const foundRoute = routes.find((r) => r.id === routeId);
    if (foundRoute) {
      segmentIds = foundRoute.segmentIds;
      routeName = foundRoute.name;
    }
  }

  if (!Number.isFinite(otdrDistanceKm) || otdrDistanceKm < 0) {
    res.status(400).json({ error: 'Jarak OTDR harus berupa angka positif dalam Kilometer (KM).' });
    return;
  }

  try {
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
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menghitung titik putus OTDR.' });
  }
});

// --- INCIDENTS & DAILY MAINTENANCE REPORTS ---
app.post('/api/incidents', requireAuth, async (req, res) => {
  const originNodeId = String(req.body?.originNodeId || '').trim();
  const routeId = req.body?.routeId ? String(req.body.routeId) : null;
  const direction: TraceDirection = req.body?.direction === 'backward' ? 'backward' : 'forward';
  const otdrDistanceKm = Number(req.body?.otdrDistanceKm);
  const segmentIds: string[] = Array.isArray(req.body?.segmentIdsChecked)
    ? req.body.segmentIdsChecked.map((id: unknown) => String(id))
    : [];
  const affectedCores = String(req.body?.affectedCores || 'Core belum ditentukan').trim();
  const technicianName = String(req.body?.technicianName || 'Tim Lapangan').trim();
  const rootCause = String(req.body?.rootCause || '').trim();
  const actionNotes = String(req.body?.actionNotes || '').trim();
  const severity = (['critical', 'major', 'minor'].includes(req.body?.severity)
    ? req.body.severity
    : 'critical') as FiberCutEvent['severity'];
  const sendTelegram = Boolean(req.body?.sendTelegram);

  try {
    const trace = traceOtdrCutAlongChain({
      originNodeId,
      segmentIds,
      otdrDistanceKm,
      nodes,
      segments,
      routeId,
      routeName: routes.find((r) => r.id === routeId)?.name ?? 'Jalur Kustom',
      direction,
    });

    const dateStr = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const seqNum = String(incidents.length + 1).padStart(3, '0');
    const incident: FiberCutEvent = {
      id: uid('inc'),
      ticketCode: `TFC-${dateStr}-${seqNum}`,
      routeId,
      originNodeId,
      segmentIdsChecked: trace.segmentsBreakdown.map((b) => b.segmentId),
      cutSegmentId: trace.cutSegmentId,
      cutSegmentName: trace.cutSegmentName,
      otdrDistanceKm: trace.otdrDistanceKm,
      totalChainKm: trace.totalChainKm,
      offsetInsideSegmentKm: trace.offsetInsideSegmentKm,
      cutLat: trace.lat,
      cutLng: trace.lng,
      googleMapsUrl: trace.googleMapsUrl,
      affectedCores,
      status: 'open',
      severity,
      technicianName,
      rootCause,
      actionNotes,
      telegramSent: false,
      reportedAt: new Date().toISOString(),
      resolvedAt: null,
    };

    // Flag the affected segment as cut automatically
    const targetSeg = segments.find((s) => s.id === trace.cutSegmentId);
    if (targetSeg) {
      targetSeg.status = 'cut';
      targetSeg.color = '#dc2626';
    }

    let telegramError: string | undefined;
    if (sendTelegram || (telegramConfig.autoAlertOnCut && telegramConfig.botToken && telegramConfig.chatId)) {
      const msg = [
        `<b>ALERT FIBER CUT — ${incident.ticketCode}</b>`,
        `Segmen: ${trace.cutSegmentCode} (${incident.cutSegmentName})`,
        `Asal OTDR: ${trace.originNodeName}`,
        `Jarak OTDR: ${incident.otdrDistanceKm.toFixed(3)} KM / Total Jalur: ${incident.totalChainKm.toFixed(3)} KM`,
        `Offset di Segmen: +${incident.offsetInsideSegmentKm.toFixed(3)} KM`,
        `Core Terdampak: ${incident.affectedCores}`,
        `Koordinat: ${incident.cutLat.toFixed(6)}, ${incident.cutLng.toFixed(6)}`,
        `Google Maps: ${incident.googleMapsUrl}`,
        `Teknisi: ${incident.technicianName}`,
      ].join('\n');
      const tg = await sendTelegramMessage(msg);
      incident.telegramSent = tg.ok;
      telegramError = tg.error;
    }

    incidents.unshift(incident);
    res.status(201).json({ incident, telegramError });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membuat tiket fiber cut.' });
  }
});

app.put('/api/incidents/:id', requireAuth, async (req, res) => {
  const idx = incidents.findIndex((i) => i.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Tiket insiden tidak ditemukan.' });
    return;
  }
  const allowed: ReadonlySet<IncidentStatus> = new Set(['open', 'dispatch', 'splicing', 'resolved']);
  const existing = incidents[idx];
  const nextStatus =
    req.body?.status && allowed.has(req.body.status) ? (req.body.status as IncidentStatus) : existing.status;

  const updated: FiberCutEvent = {
    ...existing,
    status: nextStatus,
    technicianName:
      req.body?.technicianName !== undefined
        ? String(req.body.technicianName).trim()
        : existing.technicianName,
    rootCause: req.body?.rootCause !== undefined ? String(req.body.rootCause).trim() : existing.rootCause,
    actionNotes:
      req.body?.actionNotes !== undefined ? String(req.body.actionNotes).trim() : existing.actionNotes,
    resolvedAt: nextStatus === 'resolved' ? existing.resolvedAt || new Date().toISOString() : null,
  };
  incidents[idx] = updated;

  // Restore segment status if no other open incidents exist on it
  if (nextStatus === 'resolved') {
    const stillOpen = incidents.some(
      (i) => i.cutSegmentId === updated.cutSegmentId && i.status !== 'resolved'
    );
    if (!stillOpen) {
      const seg = segments.find((s) => s.id === updated.cutSegmentId);
      if (seg) {
        seg.status = 'active';
        seg.color =
          seg.cableType === 'Feeder' ? '#0f766e' : seg.cableType === 'Backbone' ? '#0284c7' : '#2563eb';
      }
    }
    if (telegramConfig.autoAlertOnResolve && telegramConfig.botToken && telegramConfig.chatId) {
      await sendTelegramMessage(
        `<b>RESOLVED — ${updated.ticketCode}</b>\nSegmen ${updated.cutSegmentName} telah normal kembali.\nTeknisi: ${updated.technicianName}\nCatatan: ${updated.actionNotes || '-'}`
      );
    }
  }

  res.json(updated);
});

// --- BULK KMZ/KML IMPORT ---
app.post('/api/import-geo', requireAuth, (req, res) => {
  const importedNodes = Array.isArray(req.body?.points) ? req.body.points : [];
  const importedLines = Array.isArray(req.body?.lines) ? req.body.lines : [];

  const createdNodes: NetworkNode[] = [];
  const createdSegments: CableSegment[] = [];

  for (const pt of importedNodes.slice(0, 100)) {
    const lat = Number(pt?.lat);
    const lng = Number(pt?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const typeCandidate = String(pt?.inferredType || 'JB').toUpperCase() as NodeType;
    const node: NetworkNode = {
      id: uid('node'),
      code: `${typeCandidate}-KML-${String(nodes.length + 1).padStart(2, '0')}`,
      name: String(pt?.name || 'Titik KML').trim().slice(0, 80),
      type: ALLOWED_NODE_TYPES.has(typeCandidate) ? typeCandidate : 'JB',
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      address: 'Diimpor dari KML/KMZ',
      description: String(pt?.description || '').trim().slice(0, 200),
      canBeOtdrOrigin: true,
      createdAt: new Date().toISOString(),
    };
    nodes.push(node);
    createdNodes.push(node);
  }

  // Helper to attach line endpoint to nearest node (or auto-create JB node)
  const findOrCreateEndpointNode = (pt: { lat: number; lng: number }, fallbackLabel: string): NetworkNode => {
    let best: NetworkNode | null = null;
    let bestDist = Infinity;
    for (const n of nodes) {
      const d = calculatePolylineLengthKm([{ lat: n.lat, lng: n.lng }, pt]);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    if (best && bestDist <= 0.15) return best; // snap within 150 meters
    const autoNode: NetworkNode = {
      id: uid('node'),
      code: `JB-AUTO-${String(nodes.length + 1).padStart(2, '0')}`,
      name: fallbackLabel,
      type: 'JB',
      lat: Number(pt.lat.toFixed(6)),
      lng: Number(pt.lng.toFixed(6)),
      address: 'Auto-node ujung garis KML/KMZ',
      description: 'Titik otomatis dari ujung segmen impor KMZ/KML',
      canBeOtdrOrigin: true,
      createdAt: new Date().toISOString(),
    };
    nodes.push(autoNode);
    createdNodes.push(autoNode);
    return autoNode;
  };

  for (const line of importedLines.slice(0, 100)) {
    const pts = Array.isArray(line?.points)
      ? line.points
          .map((p: { lat?: unknown; lng?: unknown }) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
          .filter((p: { lat: number; lng: number }) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
      : [];
    if (pts.length < 2) continue;

    const lineName = String(line?.name || `Segmen KML ${segments.length + 1}`).trim().slice(0, 80);
    const fromNode = findOrCreateEndpointNode(pts[0], `Ujung Awal ${lineName}`);
    const toNode = findOrCreateEndpointNode(pts[pts.length - 1], `Ujung Akhir ${lineName}`);
    if (fromNode.id === toNode.id) continue;

    const cap = Number(line?.cableCapacity || 24);
    const seg = makeSegment({
      id: uid('seg'),
      code: `SEG-KML-${String(segments.length + 1).padStart(2, '0')}`,
      name: lineName,
      fromNodeId: fromNode.id,
      toNodeId: toNode.id,
      points: pts,
      slackKm: 0.03,
      cableCapacity: Math.min(144, Math.max(2, cap)),
      cableType: 'Backbone',
      installationType: 'Aerial',
      status: 'active',
      color: '#0284c7',
      notes: String(line?.description || 'Diimpor dari file KMZ/KML').trim().slice(0, 200),
    });
    segments.push(seg);
    createdSegments.push(seg);
    seedCoresForSegment(seg);
  }

  res.status(201).json({
    createdNodesCount: createdNodes.length,
    createdSegmentsCount: createdSegments.length,
    createdNodes,
    createdSegments,
  });
});

// --- TELEGRAM BOT CONFIG & TEST ---
app.put('/api/telegram/config', requireAuth, (req, res) => {
  if (typeof req.body?.botToken === 'string' && req.body.botToken.trim().length > 0) {
    telegramConfig.botToken = req.body.botToken.trim();
  }
  if (typeof req.body?.chatId === 'string' && req.body.chatId.trim().length > 0) {
    telegramConfig.chatId = req.body.chatId.trim();
  }
  if (typeof req.body?.autoAlertOnCut === 'boolean') {
    telegramConfig.autoAlertOnCut = req.body.autoAlertOnCut;
  }
  if (typeof req.body?.autoAlertOnResolve === 'boolean') {
    telegramConfig.autoAlertOnResolve = req.body.autoAlertOnResolve;
  }
  res.json(getTelegramPublic());
});

app.post('/api/telegram/send', requireAuth, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) {
    res.status(400).json({ error: 'Isi pesan notifikasi tidak boleh kosong.' });
    return;
  }
  const result = await sendTelegramMessage(message);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({ ok: true, lastSentAt: telegramConfig.lastSentAt });
});

// Vite dev middleware or static dist serving
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`tracer_fiber_cut server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
