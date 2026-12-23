import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  APACHE2_CONFIG,
  BACKEND_RPI3_CODE,
  DIRECTORY_STRUCTURE,
  INSTALL_RPI3_GUIDE,
  MOBILE_API_DOCS,
  MYSQL_SCHEMA_SQL,
  OPERATOR_SOP_STEPS,
  TROUBLESHOOTING_ITEMS,
  UNIT_AND_INTEGRATION_TESTS,
} from '../data/blueprints.ts';

type DocTab =
  | 'flowchart'
  | 'directory'
  | 'mysql'
  | 'backend'
  | 'install'
  | 'api'
  | 'sop'
  | 'troubleshooting'
  | 'testing';

function CodeBlock({
  title,
  code,
  downloadName,
}: {
  title: string;
  code: string;
  downloadName?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!downloadName) return;
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-slate-900 text-slate-100 rounded-xl border border-slate-800 overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between gap-2">
        <span className="text-xs font-mono text-slate-300 truncate">{title}</span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Disalin' : 'Salin'}
          </button>
          {downloadName && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-teal-700 hover:bg-teal-600 rounded cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Unduh
            </button>
          )}
        </div>
      </div>
      <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto max-h-[520px] overflow-y-auto text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function BlueprintsHubPanel() {
  const [activeTab, setActiveTab] = useState<DocTab>('flowchart');

  const tabs: Array<{ id: DocTab; label: string }> = [
    { id: 'flowchart', label: 'Flowchart & Arsitektur' },
    { id: 'directory', label: 'Struktur Direktori' },
    { id: 'mysql', label: 'Skema MySQL' },
    { id: 'backend', label: 'Backend Node 16' },
    { id: 'install', label: 'Instalasi RPi 3' },
    { id: 'api', label: 'API Mobile' },
    { id: 'sop', label: 'Panduan Operator' },
    { id: 'troubleshooting', label: 'Troubleshooting' },
    { id: 'testing', label: 'Unit & Integration Test' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Dokumentasi Arsitektur &amp; Deployment Raspberry Pi 3
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Cetak biru lengkap offline server tracer_fiber_cut · Node.js v16.20.2 · npm v8.19.4 · Apache2 (/var/www/html) · 100% MySQL
        </p>
      </div>

      {/* Tab selector */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === t.id
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Flowchart & System Architecture Diagram */}
      {activeTab === 'flowchart' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 overflow-x-auto">
            <h2 className="text-base font-semibold text-slate-900 mb-1">
              01. Flowchart Jalannya Aplikasi (Input Data hingga Database MySQL)
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Alur autentikasi admin, pemetaan manual/KMZ/KML, percabangan multi-segmen (DC → ODC/JB → Cabang), dan interpolasi OTDR berantai.
            </p>
            <svg viewBox="0 0 980 340" className="w-full min-w-[780px] h-auto" role="img" aria-label="Flowchart tracer_fiber_cut">
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
                </marker>
              </defs>
              {/* Row 1: Auth -> Map */}
              <rect x="20" y="30" width="145" height="62" rx="8" fill="#0f172a" />
              <text x="92" y="57" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="600">1. Admin Login</text>
              <text x="92" y="75" textAnchor="middle" fill="#cbd5e1" fontSize="10">Verifikasi JWT / scrypt</text>

              <line x1="165" y1="61" x2="205" y2="61" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="205" y="30" width="165" height="62" rx="8" fill="#0f766e" />
              <text x="287" y="57" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="600">2. Peta GIS Utama</text>
              <text x="287" y="75" textAnchor="middle" fill="#ccfbf1" fontSize="10">Leaflet + OpenStreetMap</text>

              <line x1="370" y1="61" x2="415" y2="61" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              {/* Input Methods */}
              <rect x="415" y="14" width="190" height="44" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="510" y="34" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="600">Input A: Gambar Manual di Peta</text>
              <text x="510" y="48" textAnchor="middle" fill="#64748b" fontSize="10">Klik waypoint → Haversine KM</text>

              <rect x="415" y="68" width="190" height="44" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="510" y="88" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="600">Input B: Upload KMZ / KML</text>
              <text x="510" y="102" textAnchor="middle" fill="#64748b" fontSize="10">Ekstrak Point &amp; LineString</text>

              <line x1="605" y1="36" x2="650" y2="56" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />
              <line x1="605" y1="90" x2="650" y2="68" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="650" y="30" width="155" height="62" rx="8" fill="#0284c7" />
              <text x="727" y="55" textAnchor="middle" fill="#fff" fontSize="11" fontWeight="600">3. Backend API</text>
              <text x="727" y="72" textAnchor="middle" fill="#e0f2fe" fontSize="10">Validasi Node &amp; Segmen</text>

              <line x1="805" y1="61" x2="835" y2="61" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="835" y="24" width="125" height="74" rx="8" fill="#1e293b" />
              <text x="897" y="50" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="600">MySQL Lokal</text>
              <text x="897" y="67" textAnchor="middle" fill="#94a3b8" fontSize="9.5">network_nodes</text>
              <text x="897" y="81" textAnchor="middle" fill="#94a3b8" fontSize="9.5">cable_segments &amp; cores</text>

              {/* Row 2: OTDR Multi-Segment Trace */}
              <path d="M 287 92 L 287 175" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="20" y="175" width="190" height="72" rx="8" fill="#f8fafc" stroke="#0f766e" strokeWidth="1.5" />
              <text x="115" y="200" textAnchor="middle" fill="#0f766e" fontSize="11" fontWeight="600">4. Lacak Fiber Cut</text>
              <text x="115" y="216" textAnchor="middle" fill="#334155" fontSize="10">Pilih Asal (DC / OLT / ODC / JB)</text>
              <text x="115" y="232" textAnchor="middle" fill="#334155" fontSize="10">Input Jarak OTDR (KM)</text>

              <line x1="210" y1="211" x2="255" y2="211" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="255" y="175" width="225" height="72" rx="8" fill="#eff6ff" stroke="#0284c7" strokeWidth="1.5" />
              <text x="367" y="198" textAnchor="middle" fill="#0369a1" fontSize="11" fontWeight="600">5. Penjumlahan Rantai Aktif</text>
              <text x="367" y="215" textAnchor="middle" fill="#1e293b" fontSize="10">A–ODC + ODC–B (cabang C diskip)</text>
              <text x="367" y="231" textAnchor="middle" fill="#64748b" fontSize="9.5">Deduplikasi segmen otomatis</text>

              <line x1="480" y1="211" x2="525" y2="211" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="525" y="175" width="185" height="72" rx="8" fill="#fef2f2" stroke="#dc2626" strokeWidth="1.5" />
              <text x="617" y="198" textAnchor="middle" fill="#b91c1c" fontSize="11" fontWeight="600">6. Titik Putus &amp; GMaps</text>
              <text x="617" y="215" textAnchor="middle" fill="#334155" fontSize="10">Pin Koordinat Lat, Lng</text>
              <text x="617" y="231" textAnchor="middle" fill="#64748b" fontSize="9.5">Link Google Maps + Offset KM</text>

              <line x1="710" y1="211" x2="755" y2="211" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow)" />

              <rect x="755" y="160" width="205" height="44" rx="8" fill="#fff7ed" stroke="#d97706" strokeWidth="1.5" />
              <text x="857" y="180" textAnchor="middle" fill="#b45309" fontSize="11" fontWeight="600">7a. Bot Telegram Alert</text>
              <text x="857" y="194" textAnchor="middle" fill="#78350f" fontSize="9.5">Kirim link &amp; core terdampak</text>

              <rect x="755" y="218" width="205" height="44" rx="8" fill="#f8fafc" stroke="#475569" strokeWidth="1.5" />
              <text x="857" y="238" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="600">7b. Tabel fiber_cut_events</text>
              <text x="857" y="252" textAnchor="middle" fill="#64748b" fontSize="9.5">Rekap harian &amp; update status</text>

              <path d="M 897 98 L 897 156" stroke="#94a3b8" strokeDasharray="4 4" strokeWidth="1.2" />
              <text x="490" y="305" textAnchor="middle" fill="#64748b" fontSize="11">
                Semua entitas (Node, Segmen, Polyline, Rute, Core, Tiket Gangguan, Log Impor) disimpan 100% di database MySQL lokal.
              </text>
            </svg>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 overflow-x-auto">
            <h2 className="text-base font-semibold text-slate-900 mb-1">
              02. Diagram Arsitektur Sistem (Offline Server Raspberry Pi 3 + Apache2)
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Skema integrasi Frontend, Backend, DevOps, Tile Server lokal, dan Aplikasi Mobile Teknisi.
            </p>
            <svg viewBox="0 0 980 260" className="w-full min-w-[780px] h-auto" role="img" aria-label="Arsitektur sistem Raspberry Pi 3">
              <defs>
                <marker id="arrow2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#475569" />
                </marker>
              </defs>
              {/* Clients */}
              <rect x="20" y="30" width="160" height="75" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="100" y="58" textAnchor="middle" fill="#0f172a" fontSize="11.5" fontWeight="600">Browser Operator NOC</text>
              <text x="100" y="76" textAnchor="middle" fill="#64748b" fontSize="10">HTTP LAN :80</text>
              <text x="100" y="91" textAnchor="middle" fill="#64748b" fontSize="10">tracer-fiber.local</text>

              <rect x="20" y="135" width="160" height="75" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="100" y="163" textAnchor="middle" fill="#0f172a" fontSize="11.5" fontWeight="600">Aplikasi Mobile Teknisi</text>
              <text x="100" y="181" textAnchor="middle" fill="#64748b" fontSize="10">REST API + Bearer Token</text>
              <text x="100" y="196" textAnchor="middle" fill="#64748b" fontSize="10">Navigasi Google Maps</text>

              <line x1="180" y1="68" x2="250" y2="110" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow2)" />
              <line x1="180" y1="172" x2="250" y2="132" stroke="#475569" strokeWidth="1.5" markerEnd="url(#arrow2)" />

              {/* Raspberry Pi 3 Box */}
              <rect x="250" y="16" width="530" height="220" rx="12" fill="#f1f5f9" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="6 4" />
              <text x="270" y="38" fill="#334155" fontSize="11" fontWeight="600">
                Raspberry Pi 3 (1GB RAM) · /var/www/html/tracer_fiber_cut
              </text>

              {/* Apache2 */}
              <rect x="270" y="58" width="145" height="150" rx="8" fill="#0f172a" />
              <text x="342" y="90" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="600">Apache2 (:80)</text>
              <text x="342" y="114" textAnchor="middle" fill="#cbd5e1" fontSize="9.5">• React /dist (Statis)</text>
              <text x="342" y="132" textAnchor="middle" fill="#cbd5e1" fontSize="9.5">• /tiles Offline OSM</text>
              <text x="342" y="150" textAnchor="middle" fill="#cbd5e1" fontSize="9.5">• Reverse Proxy /api</text>
              <text x="342" y="168" textAnchor="middle" fill="#cbd5e1" fontSize="9.5">• LimitBody 12 MB</text>

              <line x1="415" y1="133" x2="455" y2="133" stroke="#0f766e" strokeWidth="1.8" markerEnd="url(#arrow2)" />

              {/* Node Express */}
              <rect x="455" y="58" width="150" height="150" rx="8" fill="#0f766e" />
              <text x="530" y="88" textAnchor="middle" fill="#fff" fontSize="11.5" fontWeight="600">Node 16.20.2 / PM2</text>
              <text x="530" y="106" textAnchor="middle" fill="#ccfbf1" fontSize="9.5">Express API (:3001)</text>
              <text x="530" y="128" textAnchor="middle" fill="#fff" fontSize="9.5">• Haversine &amp; OTDR</text>
              <text x="530" y="145" textAnchor="middle" fill="#fff" fontSize="9.5">• KMZ/KML Parser</text>
              <text x="530" y="162" textAnchor="middle" fill="#fff" fontSize="9.5">• Core &amp; Ticket API</text>
              <text x="530" y="179" textAnchor="middle" fill="#ccfbf1" fontSize="9">npm 8.19.4 · heap 384M</text>

              <line x1="605" y1="133" x2="640" y2="133" stroke="#0f766e" strokeWidth="1.8" markerEnd="url(#arrow2)" />

              {/* MariaDB / MySQL */}
              <rect x="640" y="72" width="122" height="122" rx="8" fill="#1e293b" />
              <text x="701" y="105" textAnchor="middle" fill="#fff" fontSize="11.5" fontWeight="600">MySQL / MariaDB</text>
              <text x="701" y="123" textAnchor="middle" fill="#94a3b8" fontSize="9.5">127.0.0.1:3306</text>
              <text x="701" y="144" textAnchor="middle" fill="#cbd5e1" fontSize="9">10 Tabel Normal</text>
              <text x="701" y="159" textAnchor="middle" fill="#cbd5e1" fontSize="9">+ 2 SQL Views</text>
              <text x="701" y="176" textAnchor="middle" fill="#94a3b8" fontSize="8.5">Cron Backup 02:00</text>

              {/* External Telegram (optional gateway) */}
              <line x1="605" y1="80" x2="815" y2="80" stroke="#d97706" strokeDasharray="4 3" strokeWidth="1.5" markerEnd="url(#arrow2)" />
              <rect x="815" y="48" width="145" height="65" rx="8" fill="#fff7ed" stroke="#d97706" strokeWidth="1.5" />
              <text x="887" y="75" textAnchor="middle" fill="#b45309" fontSize="11" fontWeight="600">Telegram Bot API</text>
              <text x="887" y="93" textAnchor="middle" fill="#78350f" fontSize="9.5">(Jika ada uplink internet)</text>

              {/* Backup Drive */}
              <line x1="701" y1="194" x2="815" y2="178" stroke="#64748b" strokeDasharray="4 3" strokeWidth="1.3" markerEnd="url(#arrow2)" />
              <rect x="815" y="145" width="145" height="60" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.5" />
              <text x="887" y="172" textAnchor="middle" fill="#0f172a" fontSize="11" fontWeight="600">Backup .sql.gz</text>
              <text x="887" y="189" textAnchor="middle" fill="#64748b" fontSize="9.5">USB / NAS Rotasi 14 hari</text>
            </svg>
          </div>
        </div>
      )}

      {activeTab === 'directory' && (
        <CodeBlock
          title="Struktur Direktori Lengkap — /var/www/html/tracer_fiber_cut"
          code={DIRECTORY_STRUCTURE}
          downloadName="directory_structure.txt"
        />
      )}

      {activeTab === 'mysql' && (
        <CodeBlock
          title="schema_tracer_fiber_cut.sql — 10 Tabel Terormalisasi + 2 Views (100% MySQL)"
          code={MYSQL_SCHEMA_SQL}
          downloadName="schema_tracer_fiber_cut.sql"
        />
      )}

      {activeTab === 'backend' && (
        <div className="space-y-4">
          <CodeBlock
            title="backend/src/* — Koneksi MySQL2 Pool & Multi-Segment OTDR Engine (Node 16.20.2)"
            code={BACKEND_RPI3_CODE}
            downloadName="backend_rpi3_reference.js"
          />
          <CodeBlock
            title="/etc/apache2/sites-available/tracer_fiber_cut.conf — Reverse Proxy & Offline Tiles"
            code={APACHE2_CONFIG}
            downloadName="tracer_fiber_cut.conf"
          />
        </div>
      )}

      {activeTab === 'install' && (
        <CodeBlock
          title="Panduan Instalasi Lengkap Raspberry Pi 3 + Node 16.20.2 + npm 8.19.4 + Apache2 + MariaDB"
          code={INSTALL_RPI3_GUIDE}
          downloadName="install_rpi3_tracer_fiber_cut.sh"
        />
      )}

      {activeTab === 'api' && (
        <div className="space-y-4">
          {MOBILE_API_DOCS.map((ep) => (
            <div key={`${ep.method}-${ep.path}`} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-900 text-white">
                  {ep.method}
                </span>
                <span className="font-mono text-sm font-semibold text-slate-900">{ep.path}</span>
                <span className="text-xs text-slate-500">· Auth: {ep.auth}</span>
              </div>
              <p className="text-sm text-slate-600">{ep.desc}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-slate-900 rounded-lg p-3">
                  <div className="text-xs font-mono text-slate-400 mb-1">Request Body</div>
                  <pre className="text-xs font-mono text-slate-100 overflow-x-auto">{ep.request}</pre>
                </div>
                <div className="bg-slate-900 rounded-lg p-3">
                  <div className="text-xs font-mono text-slate-400 mb-1">Response JSON</div>
                  <pre className="text-xs font-mono text-emerald-300 overflow-x-auto">{ep.response}</pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'sop' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {OPERATOR_SOP_STEPS.map((item) => (
            <div key={item.step} className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">{item.step}</h3>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'troubleshooting' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="divide-y divide-slate-100">
            {TROUBLESHOOTING_ITEMS.map((item) => (
              <div key={item.issue} className="p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <div className="text-xs text-red-700 font-semibold mb-1">Kendala</div>
                  <div className="text-sm font-semibold text-slate-900">{item.issue}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 font-medium mb-1">Kemungkinan Penyebab</div>
                  <div className="text-sm text-slate-600">{item.cause}</div>
                </div>
                <div>
                  <div className="text-xs text-teal-700 font-semibold mb-1">Solusi Perbaikan</div>
                  <div className="text-sm text-slate-700 leading-relaxed">{item.fix}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'testing' && (
        <CodeBlock
          title="Skenario Unit Test & Integration Test (Jest + Supertest)"
          code={UNIT_AND_INTEGRATION_TESTS}
          downloadName="geoService.test.js"
        />
      )}
    </div>
  );
}
