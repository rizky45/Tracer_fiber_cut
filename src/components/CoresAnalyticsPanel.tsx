import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Pencil, Save, X } from 'lucide-react';
import { FIBER_COLORS } from '../lib/geo.ts';
import type { CableSegment, CoreStatus, FiberCore } from '../types.ts';

interface CoreUpdatePatch {
  tubeNumber?: number;
  tubeColor?: string;
  coreColor?: string;
  status?: CoreStatus;
  circuitName?: string;
  customerOrLink?: string;
  attenuationDb?: number | null;
  destinationNote?: string;
}

interface CoresAnalyticsPanelProps {
  segments: CableSegment[];
  cores: FiberCore[];
  onUpdateCore: (coreId: string, patch: CoreUpdatePatch) => Promise<void>;
  onUpdateSegmentSpec?: (
    segmentId: string,
    payload: { cableCapacity: number; coresPerTube?: number; applyTubeLayout?: boolean }
  ) => Promise<void>;
}

const COLOR_HEX_MAP = new Map(FIBER_COLORS.map((c) => [c.idName, c.hex]));

export function CoresAnalyticsPanel({
  segments,
  cores,
  onUpdateCore,
  onUpdateSegmentSpec,
}: CoresAnalyticsPanelProps) {
  const [selectedSegmentId, setSelectedSegmentId] = useState<string>(segments[0]?.id ?? '');
  const [statusFilter, setStatusFilter] = useState<'all' | CoreStatus>('all');
  const [editingCoreId, setEditingCoreId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{
    tubeNumber: string;
    tubeColor: string;
    coreColor: string;
    status: CoreStatus;
    circuitName: string;
    customerOrLink: string;
    attenuationDb: string;
  }>({
    tubeNumber: '1',
    tubeColor: 'Biru',
    coreColor: 'Biru',
    status: 'spare',
    circuitName: '',
    customerOrLink: '',
    attenuationDb: '',
  });
  const [saving, setSaving] = useState(false);

  // Quick Segment Capacity & Tube Layout editor
  const [showSpecEditor, setShowSpecEditor] = useState(false);
  const [specCapacity, setSpecCapacity] = useState<string>('24');
  const [specCoresPerTube, setSpecCoresPerTube] = useState<string>('');
  const [savingSpec, setSavingSpec] = useState(false);
  const [specError, setSpecError] = useState<string | null>(null);

  const summary = useMemo(() => {
    const counts = { total: cores.length, active: 0, spare: 0, reserved: 0, fault: 0 };
    for (const c of cores) {
      if (c.status === 'active') counts.active += 1;
      else if (c.status === 'spare') counts.spare += 1;
      else if (c.status === 'reserved') counts.reserved += 1;
      else counts.fault += 1;
    }
    return counts;
  }, [cores]);

  const chartData = useMemo(
    () =>
      segments.map((s) => {
        const sc = cores.filter((c) => c.segmentId === s.id);
        return {
          name: s.code,
          Aktif: sc.filter((c) => c.status === 'active').length,
          Spare: sc.filter((c) => c.status === 'spare').length,
          Reserved: sc.filter((c) => c.status === 'reserved').length,
          Gangguan: sc.filter((c) => c.status === 'cut' || c.status === 'damaged').length,
        };
      }),
    [segments, cores]
  );

  const visibleCores = useMemo(
    () =>
      cores
        .filter((c) => c.segmentId === selectedSegmentId)
        .filter((c) => (statusFilter === 'all' ? true : c.status === statusFilter))
        .sort((a, b) => a.coreNumber - b.coreNumber),
    [cores, selectedSegmentId, statusFilter]
  );

  const selectedSegment = segments.find((s) => s.id === selectedSegmentId);

  const selectedSegmentTubeCount = useMemo(() => {
    const segCores = cores.filter((c) => c.segmentId === selectedSegmentId);
    return new Set(segCores.map((c) => c.tubeNumber)).size;
  }, [cores, selectedSegmentId]);

  const openSpecEditor = () => {
    if (!selectedSegment) return;
    setSpecCapacity(String(selectedSegment.cableCapacity));
    setSpecCoresPerTube('');
    setSpecError(null);
    setShowSpecEditor(true);
  };

  const commitSpecEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSegment || !onUpdateSegmentSpec) return;
    setSpecError(null);
    const parsedCap = Math.floor(Number(specCapacity));
    if (!Number.isFinite(parsedCap) || parsedCap < 2 || parsedCap > 288) {
      setSpecError('Kapasitas core harus antara 2 hingga 288 core.');
      return;
    }
    setSavingSpec(true);
    try {
      const perTubeNum = specCoresPerTube ? Number(specCoresPerTube) : undefined;
      await onUpdateSegmentSpec(selectedSegment.id, {
        cableCapacity: parsedCap,
        ...(perTubeNum ? { coresPerTube: perTubeNum, applyTubeLayout: true } : {}),
      });
      setShowSpecEditor(false);
    } catch (err) {
      setSpecError(err instanceof Error ? err.message : 'Gagal memperbarui kapasitas/tube kabel.');
    } finally {
      setSavingSpec(false);
    }
  };

  const startEdit = (core: FiberCore) => {
    setEditingCoreId(core.id);
    setDraft({
      tubeNumber: String(core.tubeNumber),
      tubeColor: core.tubeColor,
      coreColor: core.coreColor,
      status: core.status,
      circuitName: core.circuitName,
      customerOrLink: core.customerOrLink,
      attenuationDb: core.attenuationDb === null ? '' : String(core.attenuationDb),
    });
  };

  const commitEdit = async (coreId: string) => {
    setSaving(true);
    try {
      await onUpdateCore(coreId, {
        tubeNumber: Math.min(24, Math.max(1, Math.floor(Number(draft.tubeNumber) || 1))),
        tubeColor: draft.tubeColor,
        coreColor: draft.coreColor,
        status: draft.status,
        circuitName: draft.circuitName,
        customerOrLink: draft.customerOrLink,
        attenuationDb: draft.attenuationDb === '' ? null : Number(draft.attenuationDb),
      });
      setEditingCoreId(null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Analitik &amp; Pendataan Core Backbone
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Pemantauan ketersediaan core per segmen berdasarkan standar warna TIA/EIA-598-D.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Core Terdaftar</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">{summary.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Core Aktif (Terpakai)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-teal-700 mt-1">{summary.active}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Core Spare (Tersedia)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-sky-700 mt-1">{summary.spare}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Core Reserved</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">{summary.reserved}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Core Putus / Rusak</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-red-600 mt-1">{summary.fault}</div>
        </div>
      </div>

      {/* Availability Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Distribusi Ketersediaan Core per Segmen Backbone
          </h2>
          <span className="text-xs text-slate-500">Klik dropdown di bawah untuk inspeksi core per core</span>
        </div>
        <div className="w-full h-[270px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
              <YAxis tick={{ fontSize: 12, fill: '#475569' }} allowDecimals={false} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Aktif" stackId="a" fill="#0f766e" radius={[0, 0, 0, 0]} />
              <Bar dataKey="Spare" stackId="a" fill="#0284c7" />
              <Bar dataKey="Reserved" stackId="a" fill="#d97706" />
              <Bar dataKey="Gangguan" stackId="a" fill="#dc2626" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Core-by-Core Editor */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <select
              value={selectedSegmentId}
              onChange={(e) => {
                setSelectedSegmentId(e.target.value);
                setEditingCoreId(null);
                setShowSpecEditor(false);
              }}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              {segments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} ({s.cableCapacity}C) — {s.name}
                </option>
              ))}
            </select>
            {selectedSegment && (
              <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                {selectedSegment.lengthKm.toFixed(3)} KM · {selectedSegment.cableType} · {selectedSegmentTubeCount} Tube
              </span>
            )}
            {selectedSegment && onUpdateSegmentSpec && (
              <button
                type="button"
                onClick={() => (showSpecEditor ? setShowSpecEditor(false) : openSpecEditor())}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                Ubah Kapasitas &amp; Tube
              </button>
            )}
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(['all', 'active', 'spare', 'reserved', 'cut', 'damaged'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all'
                  ? 'Semua'
                  : st === 'active'
                  ? 'Aktif'
                  : st === 'spare'
                  ? 'Spare'
                  : st === 'reserved'
                  ? 'Reserved'
                  : st === 'cut'
                  ? 'Putus'
                  : 'Rusak'}
              </button>
            ))}
          </div>
        </div>

        {showSpecEditor && selectedSegment && onUpdateSegmentSpec && (
          <form
            onSubmit={commitSpecEdit}
            className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-end gap-3"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Kapasitas Core ({selectedSegment.code})
              </label>
              <input
                type="number"
                min="2"
                max="288"
                list="core-spec-presets"
                required
                value={specCapacity}
                onChange={(e) => setSpecCapacity(e.target.value)}
                className="w-32 px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
              />
              <datalist id="core-spec-presets">
                {[6, 12, 24, 36, 48, 72, 96, 144, 288].map((cap) => (
                  <option key={cap} value={cap} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Susunan Tube (Core per Tube)
              </label>
              <select
                value={specCoresPerTube}
                onChange={(e) => setSpecCoresPerTube(e.target.value)}
                className="px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Biarkan susunan tube saat ini</option>
                <option value="2">2 Core / Tube (Atur ulang)</option>
                <option value="4">4 Core / Tube (Atur ulang)</option>
                <option value="6">6 Core / Tube (Atur ulang)</option>
                <option value="8">8 Core / Tube (Atur ulang)</option>
                <option value="12">12 Core / Tube (TIA-598-D)</option>
              </select>
            </div>
            <div className="flex-1 text-xs text-slate-600 pb-1.5">
              {specError ? (
                <span className="text-red-600 font-medium">{specError}</span>
              ) : specCoresPerTube ? (
                <span>
                  Preview: <strong>{specCapacity || 0} Core</strong> →{' '}
                  <strong>
                    {Math.ceil((Number(specCapacity) || 0) / Number(specCoresPerTube))} Tube × {specCoresPerTube} Core
                  </strong>
                  . Sirkuit &amp; redaman core tetap tersimpan.
                </span>
              ) : (
                <span>
                  Naikkan kapasitas untuk menambah core spare, atau turunkan untuk memangkas core berlebih.
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={savingSpec}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSpec ? 'Menyimpan...' : 'Terapkan'}
              </button>
              <button
                type="button"
                onClick={() => setShowSpecEditor(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> Batal
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Core</th>
                <th className="px-4 py-2.5">Tube / Warna</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Sirkuit / ID Link</th>
                <th className="px-4 py-2.5">Layanan / Pelanggan</th>
                <th className="px-4 py-2.5 text-right">Redaman (dB)</th>
                <th className="px-4 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleCores.map((core) => {
                const isEditing = editingCoreId === core.id;
                const coreHex = COLOR_HEX_MAP.get(core.coreColor) ?? '#94a3b8';
                const statusText =
                  core.status === 'active'
                    ? 'Aktif'
                    : core.status === 'spare'
                    ? 'Spare'
                    : core.status === 'reserved'
                    ? 'Reserved'
                    : core.status === 'cut'
                    ? 'Putus'
                    : 'Redaman Tinggi';
                const statusClass =
                  core.status === 'active'
                    ? 'text-teal-700 font-medium'
                    : core.status === 'spare'
                    ? 'text-sky-700'
                    : core.status === 'reserved'
                    ? 'text-amber-700'
                    : 'text-red-700 font-semibold';

                return (
                  <tr key={core.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      C{String(core.coreNumber).padStart(2, '0')}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700 whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1.5">
                          <input
                            type="number"
                            min="1"
                            max="24"
                            value={draft.tubeNumber}
                            onChange={(e) => setDraft({ ...draft, tubeNumber: e.target.value })}
                            className="w-12 px-1.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                            title="Nomor Tube"
                          />
                          <select
                            value={draft.tubeColor}
                            onChange={(e) => setDraft({ ...draft, tubeColor: e.target.value })}
                            className="px-1.5 py-1 text-xs border border-slate-300 rounded bg-white"
                            title="Warna Tube"
                          >
                            {FIBER_COLORS.map((c) => (
                              <option key={`t-${c.idName}`} value={c.idName}>
                                {c.idName}
                              </option>
                            ))}
                          </select>
                          <span className="text-slate-400">·</span>
                          <select
                            value={draft.coreColor}
                            onChange={(e) => setDraft({ ...draft, coreColor: e.target.value })}
                            className="px-1.5 py-1 text-xs border border-slate-300 rounded bg-white"
                            title="Warna Core"
                          >
                            {FIBER_COLORS.map((c) => (
                              <option key={`c-${c.idName}`} value={c.idName}>
                                {c.idName}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="w-3 h-3 rounded-sm border border-slate-300 shrink-0"
                            style={{ backgroundColor: coreHex }}
                          />
                          T{core.tubeNumber} {core.tubeColor} · {core.coreColor}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs whitespace-nowrap">
                      {isEditing ? (
                        <select
                          value={draft.status}
                          onChange={(e) => setDraft({ ...draft, status: e.target.value as CoreStatus })}
                          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="active">Aktif</option>
                          <option value="spare">Spare</option>
                          <option value="reserved">Reserved</option>
                          <option value="cut">Putus</option>
                          <option value="damaged">Redaman Tinggi</option>
                        </select>
                      ) : (
                        <span className={statusClass}>{statusText}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs font-mono text-slate-800">
                      {isEditing ? (
                        <input
                          type="text"
                          value={draft.circuitName}
                          onChange={(e) => setDraft({ ...draft, circuitName: e.target.value })}
                          className="w-full min-w-[120px] px-2 py-1 text-xs border border-slate-300 rounded"
                        />
                      ) : (
                        core.circuitName || '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">
                      {isEditing ? (
                        <input
                          type="text"
                          value={draft.customerOrLink}
                          onChange={(e) => setDraft({ ...draft, customerOrLink: e.target.value })}
                          className="w-full min-w-[140px] px-2 py-1 text-xs border border-slate-300 rounded"
                        />
                      ) : (
                        core.customerOrLink || '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-xs font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {isEditing ? (
                        <input
                          type="number"
                          step="0.01"
                          value={draft.attenuationDb}
                          onChange={(e) => setDraft({ ...draft, attenuationDb: e.target.value })}
                          className="w-20 px-2 py-1 text-xs text-right border border-slate-300 rounded"
                        />
                      ) : core.attenuationDb !== null ? (
                        `${core.attenuationDb.toFixed(2)} dB`
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {isEditing ? (
                        <div className="inline-flex gap-2">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => commitEdit(core.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-teal-700 rounded cursor-pointer"
                          >
                            <Save className="w-3 h-3" /> Simpan
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCoreId(null)}
                            className="px-2 py-1 text-xs text-slate-600 bg-slate-100 rounded cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startEdit(core)}
                          className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                        >
                          Ubah
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
