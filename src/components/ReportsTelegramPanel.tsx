import React, { useMemo, useState } from 'react';
import { Download, ExternalLink, Send } from 'lucide-react';
import type { FiberCutEvent, IncidentStatus, TelegramConfigPublic } from '../types.ts';

interface ReportsTelegramPanelProps {
  incidents: FiberCutEvent[];
  telegram: TelegramConfigPublic;
  onUpdateIncident: (
    id: string,
    patch: { status?: IncidentStatus; technicianName?: string; rootCause?: string; actionNotes?: string }
  ) => Promise<void>;
  onSaveTelegram: (payload: {
    botToken?: string;
    chatId?: string;
    autoAlertOnCut?: boolean;
    autoAlertOnResolve?: boolean;
  }) => Promise<void>;
  onSendTestTelegram: (message: string) => Promise<void>;
  onJumpToCoords: (lat: number, lng: number) => void;
}

export function ReportsTelegramPanel({
  incidents,
  telegram,
  onUpdateIncident,
  onSaveTelegram,
  onSendTestTelegram,
  onJumpToCoords,
}: ReportsTelegramPanelProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | IncidentStatus>('all');
  const [botToken, setBotToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [autoCut, setAutoCut] = useState(telegram.autoAlertOnCut);
  const [autoResolve, setAutoResolve] = useState(telegram.autoAlertOnResolve);
  const [tgNotice, setTgNotice] = useState<string | null>(null);
  const [tgError, setTgError] = useState<string | null>(null);
  const [busyTg, setBusyTg] = useState(false);

  const filtered = useMemo(
    () =>
      incidents.filter((i) => (statusFilter === 'all' ? true : i.status === statusFilter)),
    [incidents, statusFilter]
  );

  const stats = useMemo(
    () => ({
      total: incidents.length,
      open: incidents.filter((i) => i.status === 'open' || i.status === 'dispatch' || i.status === 'splicing').length,
      resolved: incidents.filter((i) => i.status === 'resolved').length,
    }),
    [incidents]
  );

  const handleExportCsv = () => {
    const header = [
      'Tiket',
      'Waktu Lapor',
      'Segmen Putus',
      'Jarak OTDR (KM)',
      'Total Jalur (KM)',
      'Offset Segmen (KM)',
      'Latitude',
      'Longitude',
      'Google Maps URL',
      'Core Terdampak',
      'Teknisi',
      'Penyebab',
      'Status',
      'Waktu Selesai',
    ];
    const rows = filtered.map((i) => [
      i.ticketCode,
      i.reportedAt,
      `"${i.cutSegmentName.replaceAll('"', '""')}"`,
      i.otdrDistanceKm.toFixed(3),
      i.totalChainKm.toFixed(3),
      i.offsetInsideSegmentKm.toFixed(3),
      i.cutLat.toFixed(6),
      i.cutLng.toFixed(6),
      i.googleMapsUrl,
      `"${i.affectedCores.replaceAll('"', '""')}"`,
      `"${i.technicianName.replaceAll('"', '""')}"`,
      `"${i.rootCause.replaceAll('"', '""')}"`,
      i.status,
      i.resolvedAt ?? '',
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rekap_pemeliharaan_tracer_fiber_cut_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveTg = async (e: React.FormEvent) => {
    e.preventDefault();
    setTgNotice(null);
    setTgError(null);
    setBusyTg(true);
    try {
      await onSaveTelegram({
        botToken: botToken.trim() || undefined,
        chatId: chatId.trim() || undefined,
        autoAlertOnCut: autoCut,
        autoAlertOnResolve: autoResolve,
      });
      setBotToken('');
      setChatId('');
      setTgNotice('Konfigurasi Bot Telegram disimpan di memori server.');
    } catch (err) {
      setTgError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan Telegram.');
    } finally {
      setBusyTg(false);
    }
  };

  const handleTestTg = async () => {
    setTgNotice(null);
    setTgError(null);
    setBusyTg(true);
    try {
      await onSendTestTelegram(
        `<b>Uji Notifikasi tracer_fiber_cut</b>\nIntegrasi Bot Telegram berhasil terhubung ke server GIS.`
      );
      setTgNotice('Pesan uji Telegram berhasil terkirim.');
    } catch (err) {
      setTgError(err instanceof Error ? err.message : 'Gagal mengirim pesan uji.');
    } finally {
      setBusyTg(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Rekapitulasi Pemeliharaan Harian &amp; Telegram
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {stats.total} total kejadian · {stats.open} gangguan aktif · {stats.resolved} selesai diperbaiki
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Ekspor Laporan CSV
        </button>
      </div>

      {/* Filter */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
        {(['all', 'open', 'dispatch', 'splicing', 'resolved'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
              statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {st === 'all'
              ? 'Semua Tiket'
              : st === 'open'
              ? 'Baru'
              : st === 'dispatch'
              ? 'Dispatch'
              : st === 'splicing'
              ? 'Splicing'
              : 'Selesai'}
          </button>
        ))}
      </div>

      {/* Incident Recap Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-3">Tiket &amp; Tanggal</th>
                <th className="px-4 py-3">Lokasi Segmen Putus</th>
                <th className="px-4 py-3">OTDR / Koordinat</th>
                <th className="px-4 py-3">Teknisi &amp; Catatan</th>
                <th className="px-4 py-3">Status Perbaikan</th>
                <th className="px-4 py-3 text-right">Navigasi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                    Tidak ada laporan gangguan pada filter ini.
                  </td>
                </tr>
              ) : (
                filtered.map((inc) => (
                  <tr key={inc.id} className="hover:bg-slate-50 align-top">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-slate-900">{inc.ticketCode}</div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        {inc.reportedAt.slice(0, 16).replace('T', ' ')}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 text-xs">{inc.cutSegmentName}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{inc.affectedCores}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-mono text-xs tabular-nums">
                      <div className="text-slate-900 font-semibold">
                        {inc.otdrDistanceKm.toFixed(2)} / {inc.totalChainKm.toFixed(2)} KM
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {inc.cutLat.toFixed(5)}, {inc.cutLng.toFixed(5)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 max-w-xs">
                      <div className="font-medium text-slate-900">{inc.technicianName}</div>
                      <div className="text-slate-500 mt-0.5">{inc.rootCause || inc.actionNotes || '-'}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <select
                        value={inc.status}
                        onChange={(e) =>
                          onUpdateIncident(inc.id, { status: e.target.value as IncidentStatus })
                        }
                        className={`px-2.5 py-1.5 text-xs font-medium border rounded-lg bg-white cursor-pointer ${
                          inc.status === 'resolved'
                            ? 'border-emerald-300 text-emerald-800'
                            : 'border-red-300 text-red-700'
                        }`}
                      >
                        <option value="open">Baru (Open)</option>
                        <option value="dispatch">Dispatch Teknisi</option>
                        <option value="splicing">Proses Splicing</option>
                        <option value="resolved">Selesai (Normal)</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onJumpToCoords(inc.cutLat, inc.cutLng)}
                        className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        Peta
                      </button>
                      <a
                        href={inc.googleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                      >
                        Maps <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Telegram Bot Integration Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Integrasi Notifikasi Otomatis Bot Telegram
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Token disimpan hanya di server (tidak pernah dikirim balik ke browser). Status saat ini:{' '}
              <strong className={telegram.configured ? 'text-teal-700' : 'text-amber-700'}>
                {telegram.configured
                  ? `Terkonfigurasi (Chat ID ${telegram.chatIdMasked})`
                  : 'Belum dikonfigurasi'}
              </strong>
            </p>
          </div>
          {telegram.configured && (
            <button
              type="button"
              disabled={busyTg}
              onClick={handleTestTg}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Kirim Pesan Uji
            </button>
          )}
        </div>

        {tgNotice && (
          <div className="mt-4 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {tgNotice}
          </div>
        )}
        {tgError && (
          <div className="mt-4 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {tgError}
          </div>
        )}

        <form onSubmit={handleSaveTg} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Bot Token Telegram (dari @BotFather)
            </label>
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={telegram.botTokenSet ? 'Sudah tersimpan (kosongkan jika tidak diubah)' : '123456:ABC-DEF...'}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Chat ID Grup NOC / Teknisi
            </label>
            <input
              type="text"
              value={chatId}
              onChange={(e) => setChatId(e.target.value)}
              placeholder={telegram.chatIdMasked || '-1001234567890'}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
            />
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap gap-5 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCut}
                  onChange={(e) => setAutoCut(e.target.checked)}
                />
                <span>Alert otomatis saat fiber cut dicatat</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoResolve}
                  onChange={(e) => setAutoResolve(e.target.checked)}
                />
                <span>Notifikasi otomatis saat perbaikan selesai</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={busyTg}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              Simpan Konfigurasi Telegram
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
