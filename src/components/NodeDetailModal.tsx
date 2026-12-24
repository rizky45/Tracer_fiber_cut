import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Cable,
  Check,
  Pencil,
  Plus,
  Scissors,
  Server,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { findClosestPointOnPolyline, getFiberColorInfo } from '../lib/geo.ts';
import type {
  CableSegment,
  CoreSplice,
  CoreStatus,
  DcOtb,
  FiberCore,
  NetworkNode,
  SpliceStatus,
} from '../types.ts';

interface NodeDetailModalProps {
  node: NetworkNode;
  nodes: NetworkNode[];
  segments: CableSegment[];
  cores: FiberCore[];
  splices: CoreSplice[];
  otbs: DcOtb[];
  onClose: () => void;
  onSplitSegmentAtNode: (segment: CableSegment, node: NetworkNode) => Promise<void>;
  onCreateSplice: (payload: {
    nodeId: string;
    segmentAId: string;
    coreANumber: number;
    segmentBId: string;
    coreBNumber: number;
    trayNumber: number;
    status: SpliceStatus;
    lossDb: number | null;
    notes: string;
  }) => Promise<void>;
  onAutoSplice: (payload: {
    nodeId: string;
    segmentAId: string;
    segmentBId: string;
    count?: number;
    lossDb?: number | null;
  }) => Promise<void>;
  onUpdateSplice: (id: string, patch: Partial<CoreSplice>) => Promise<void>;
  onDeleteSplice: (id: string) => Promise<void>;
  onCreateOtb: (payload: {
    nodeId: string;
    code: string;
    name: string;
    rackLocation: string;
    portCapacity: number;
    linkedSegmentId: string | null;
    notes: string;
  }) => Promise<void>;
  onUpdateOtb: (id: string, patch: Partial<DcOtb>) => Promise<void>;
  onDeleteOtb: (id: string) => Promise<void>;
  onUpdateCore: (
    coreId: string,
    patch: Partial<
      Pick<
        FiberCore,
        'status' | 'circuitName' | 'customerOrLink' | 'attenuationDb' | 'destinationNote'
      >
    >
  ) => Promise<void>;
}

const SPLICE_STATUS_META: Record<SpliceStatus, { label: string; cls: string }> = {
  spliced: { label: 'Tersambung', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  passthrough: { label: 'Pass-through', cls: 'text-sky-700 bg-sky-50 border-sky-200' },
  drop: { label: 'Drop / Cabang', cls: 'text-amber-700 bg-amber-50 border-amber-200' },
  cut: { label: 'Putus', cls: 'text-red-700 bg-red-50 border-red-200' },
  spare: { label: 'Cadangan', cls: 'text-slate-600 bg-slate-100 border-slate-200' },
};

const CORE_STATUS_OPTIONS: Array<{ value: CoreStatus; label: string; cls: string }> = [
  { value: 'active', label: 'Aktif', cls: 'text-emerald-700' },
  { value: 'spare', label: 'Spare', cls: 'text-slate-600' },
  { value: 'reserved', label: 'Reserved', cls: 'text-amber-700' },
  { value: 'cut', label: 'Putus', cls: 'text-red-700 font-semibold' },
  { value: 'damaged', label: 'Rusak', cls: 'text-rose-700 font-semibold' },
];

export function NodeDetailModal({
  node,
  nodes,
  segments,
  cores,
  splices,
  otbs,
  onClose,
  onSplitSegmentAtNode,
  onCreateSplice,
  onAutoSplice,
  onUpdateSplice,
  onDeleteSplice,
  onCreateOtb,
  onUpdateOtb,
  onDeleteOtb,
  onUpdateCore,
}: NodeDetailModalProps) {
  const isDc = node.type === 'DC';
  const [activeTab, setActiveTab] = useState<'otb' | 'splices'>(isDc ? 'otb' : 'splices');
  const [selectedOtbId, setSelectedOtbId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Connected segments touching this node
  const connectedSegments = useMemo(
    () => segments.filter((s) => s.fromNodeId === node.id || s.toNodeId === node.id),
    [segments, node.id]
  );

  // Segments passing within 250m without connecting to this node
  const nearbyPassingSegments = useMemo(
    () =>
      segments
        .filter((s) => s.fromNodeId !== node.id && s.toNodeId !== node.id && s.points.length >= 2)
        .map((s) => ({
          seg: s,
          distKm: findClosestPointOnPolyline(s.points, { lat: node.lat, lng: node.lng }).distanceKm,
        }))
        .filter((x) => x.distKm <= 0.3)
        .sort((a, b) => a.distKm - b.distKm),
    [segments, node.id, node.lat, node.lng]
  );

  const segMap = useMemo(() => new Map(segments.map((s) => [s.id, s])), [segments]);
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const nodeSplices = useMemo(
    () => splices.filter((sp) => sp.nodeId === node.id),
    [splices, node.id]
  );

  const nodeOtbs = useMemo(() => otbs.filter((o) => o.nodeId === node.id), [otbs, node.id]);
  const activeOtb = useMemo(
    () => (selectedOtbId ? nodeOtbs.find((o) => o.id === selectedOtbId) ?? null : null),
    [nodeOtbs, selectedOtbId]
  );

  // Reset tab when switching nodes
  useEffect(() => {
    setActiveTab(node.type === 'DC' ? 'otb' : 'splices');
    setSelectedOtbId(null);
  }, [node.id, node.type]);

  // --- Splice form state ---
  const [segAId, setSegAId] = useState(connectedSegments[0]?.id ?? '');
  const [segBId, setSegBId] = useState(connectedSegments[1]?.id ?? connectedSegments[0]?.id ?? '');
  const [coreANum, setCoreANum] = useState('1');
  const [coreBNum, setCoreBNum] = useState('1');
  const [trayNum, setTrayNum] = useState('1');
  const [spliceStatus, setSpliceStatus] = useState<SpliceStatus>('spliced');
  const [lossDb, setLossDb] = useState('0.05');
  const [spliceNotes, setSpliceNotes] = useState('');
  const [showAddSplice, setShowAddSplice] = useState(false);

  useEffect(() => {
    if (connectedSegments.length > 0 && !connectedSegments.some((s) => s.id === segAId)) {
      setSegAId(connectedSegments[0].id);
    }
    if (connectedSegments.length > 1 && !connectedSegments.some((s) => s.id === segBId)) {
      setSegBId(connectedSegments[1].id);
    } else if (connectedSegments.length === 1 && !segBId) {
      setSegBId(connectedSegments[0].id);
    }
  }, [connectedSegments, segAId, segBId]);

  // --- OTB form state ---
  const [showOtbForm, setShowOtbForm] = useState(false);
  const [editingOtbId, setEditingOtbId] = useState<string | null>(null);
  const [otbCode, setOtbCode] = useState('');
  const [otbName, setOtbName] = useState('');
  const [otbRack, setOtbRack] = useState('');
  const [otbPorts, setOtbPorts] = useState('24');
  const [otbSegId, setOtbSegId] = useState<string>('');
  const [otbNotes, setOtbNotes] = useState('');

  // --- OTB Core editing filter/state ---
  const [coreFilter, setCoreFilter] = useState<'all' | CoreStatus>('all');
  const [coreSearch, setCoreSearch] = useState('');
  const [editingCoreId, setEditingCoreId] = useState<string | null>(null);
  const [coreDraft, setCoreDraft] = useState<{
    status: CoreStatus;
    circuitName: string;
    customerOrLink: string;
    attenuationDb: string;
    destinationNote: string;
  }>({
    status: 'spare',
    circuitName: '',
    customerOrLink: '',
    attenuationDb: '',
    destinationNote: '',
  });

  const otbSegmentCores = useMemo(() => {
    if (!activeOtb || !activeOtb.linkedSegmentId) return [];
    const list = cores
      .filter((c) => c.segmentId === activeOtb.linkedSegmentId)
      .sort((a, b) => a.coreNumber - b.coreNumber);
    return list.filter((c) => {
      if (coreFilter !== 'all' && c.status !== coreFilter) return false;
      if (coreSearch.trim()) {
        const q = coreSearch.trim().toLowerCase();
        return (
          `c${String(c.coreNumber).padStart(2, '0')}`.includes(q) ||
          String(c.coreNumber).includes(q) ||
          c.circuitName.toLowerCase().includes(q) ||
          c.customerOrLink.toLowerCase().includes(q) ||
          c.destinationNote.toLowerCase().includes(q) ||
          c.coreColor.toLowerCase().includes(q) ||
          c.tubeColor.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activeOtb, cores, coreFilter, coreSearch]);

  const handleAddSplice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!segAId || !segBId) return;
    setBusy(true);
    try {
      await onCreateSplice({
        nodeId: node.id,
        segmentAId: segAId,
        coreANumber: Math.max(1, Math.floor(Number(coreANum) || 1)),
        segmentBId: segBId,
        coreBNumber: Math.max(1, Math.floor(Number(coreBNum) || 1)),
        trayNumber: Math.max(1, Math.floor(Number(trayNum) || 1)),
        status: spliceStatus,
        lossDb: lossDb.trim() === '' ? null : Number(lossDb),
        notes: spliceNotes.trim(),
      });
      setSpliceNotes('');
      setCoreANum((prev) => String((Number(prev) || 1) + 1));
      setCoreBNum((prev) => String((Number(prev) || 1) + 1));
    } finally {
      setBusy(false);
    }
  };

  const handleAutoSpliceClick = async () => {
    if (!segAId || !segBId || segAId === segBId) return;
    setBusy(true);
    try {
      await onAutoSplice({
        nodeId: node.id,
        segmentAId: segAId,
        segmentBId: segBId,
        lossDb: lossDb.trim() === '' ? 0.05 : Number(lossDb),
      });
    } finally {
      setBusy(false);
    }
  };

  const openNewOtbForm = () => {
    setEditingOtbId(null);
    setOtbCode(`OTB-${String(nodeOtbs.length + 1).padStart(2, '0')}`);
    setOtbName('');
    setOtbRack('Rack A1 · U1–U4');
    setOtbPorts('24');
    setOtbSegId(connectedSegments[0]?.id ?? '');
    setOtbNotes('');
    setShowOtbForm(true);
  };

  const openEditOtbForm = (otb: DcOtb) => {
    setEditingOtbId(otb.id);
    setOtbCode(otb.code);
    setOtbName(otb.name);
    setOtbRack(otb.rackLocation);
    setOtbPorts(String(otb.portCapacity));
    setOtbSegId(otb.linkedSegmentId ?? '');
    setOtbNotes(otb.notes);
    setShowOtbForm(true);
  };

  const handleSaveOtb = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingOtbId) {
        await onUpdateOtb(editingOtbId, {
          code: otbCode.trim().toUpperCase(),
          name: otbName.trim(),
          rackLocation: otbRack.trim(),
          portCapacity: Number(otbPorts) || 24,
          linkedSegmentId: otbSegId || null,
          notes: otbNotes.trim(),
        });
      } else {
        await onCreateOtb({
          nodeId: node.id,
          code: otbCode.trim().toUpperCase(),
          name: otbName.trim(),
          rackLocation: otbRack.trim(),
          portCapacity: Number(otbPorts) || 24,
          linkedSegmentId: otbSegId || null,
          notes: otbNotes.trim(),
        });
      }
      setShowOtbForm(false);
      setEditingOtbId(null);
    } finally {
      setBusy(false);
    }
  };

  const startEditCore = (c: FiberCore) => {
    setEditingCoreId(c.id);
    setCoreDraft({
      status: c.status,
      circuitName: c.circuitName,
      customerOrLink: c.customerOrLink,
      attenuationDb: c.attenuationDb === null ? '' : String(c.attenuationDb),
      destinationNote: c.destinationNote,
    });
  };

  const saveEditCore = async (coreId: string) => {
    setBusy(true);
    try {
      await onUpdateCore(coreId, {
        status: coreDraft.status,
        circuitName: coreDraft.circuitName.trim(),
        customerOrLink: coreDraft.customerOrLink.trim(),
        attenuationDb: coreDraft.attenuationDb.trim() === '' ? null : Number(coreDraft.attenuationDb),
        destinationNote: coreDraft.destinationNote.trim(),
      });
      setEditingCoreId(null);
    } finally {
      setBusy(false);
    }
  };

  const renderCoreBadge = (segId: string, coreNum: number) => {
    const core = cores.find((c) => c.segmentId === segId && c.coreNumber === coreNum);
    const info = getFiberColorInfo(coreNum);
    const tubeColor = core?.tubeColor ?? info.tubeColor;
    const coreColor = core?.coreColor ?? info.coreColor;
    const tubeNum = core?.tubeNumber ?? info.tubeNumber;
    const coreHex = info.coreHex;
    return (
      <div className="inline-flex items-center gap-2">
        <span
          className="w-3 h-3 rounded-full border border-slate-300 shrink-0"
          style={{ backgroundColor: coreHex }}
          title={`Core ${coreColor}`}
        />
        <div>
          <div className="font-mono text-xs font-semibold text-slate-900">
            C{String(coreNum).padStart(2, '0')}
          </div>
          <div className="text-[11px] text-slate-500">
            T{tubeNum} {tubeColor} · {coreColor}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[1000] bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-6xl max-h-[92vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 text-[11px] font-mono font-bold rounded bg-slate-900 text-white">
                {node.type}
              </span>
              <span className="text-xs font-mono text-slate-600">{node.code}</span>
              <span className="text-xs font-mono text-slate-400">
                {node.lat.toFixed(6)}, {node.lng.toFixed(6)}
              </span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-1 truncate">{node.name}</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {connectedSegments.length} kabel terhubung
              {isDc ? ` · ${nodeOtbs.length} unit OTB di dalam DC` : ` · ${nodeSplices.length} data sambungan core`}
              {node.address ? ` · ${node.address}` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg cursor-pointer"
            aria-label="Tutup panel node"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Nearby passing cable warning / one-click auto-split */}
        {nearbyPassingSegments.length > 0 && (
          <div className="px-5 py-3 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs text-amber-900">
              <strong>Jalur kabel melewati dekat node ini:</strong>{' '}
              {nearbyPassingSegments[0].seg.code} ({nearbyPassingSegments[0].seg.name}) berjarak{' '}
              {Math.round(nearbyPassingSegments[0].distKm * 1000)} meter dari titik {node.code}.
              Masukkan segmen ke node ini tanpa mengubah garis kabel asli, lalu hubungkan di{' '}
              <strong>Data Sambungan Core</strong>.
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onSplitSegmentAtNode(nearbyPassingSegments[0].seg, node);
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 border border-amber-400 rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Scissors className="w-3.5 h-3.5" />
              Pecah &amp; Masukkan Kabel ke {node.code}
            </button>
          </div>
        )}

        {/* Navigation tabs inside node */}
        <div className="px-5 pt-3 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap bg-white">
          <div className="flex items-center gap-5">
            {isDc && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('otb');
                  setSelectedOtbId(null);
                }}
                className={`inline-flex items-center gap-1.5 pb-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                  activeTab === 'otb'
                    ? 'border-teal-700 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Server className="w-4 h-4" />
                OTB di Dalam DC ({nodeOtbs.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('splices')}
              className={`inline-flex items-center gap-1.5 pb-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'splices'
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Cable className="w-4 h-4" />
              Sambungan per Core Backbone ({nodeSplices.length})
            </button>
            {!isDc && nodeOtbs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('otb');
                  setSelectedOtbId(null);
                }}
                className={`inline-flex items-center gap-1.5 pb-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                  activeTab === 'otb'
                    ? 'border-teal-700 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Server className="w-4 h-4" />
                OTB ({nodeOtbs.length})
              </button>
            )}
          </div>

          <div className="pb-2 text-xs text-slate-500">
            Kabel terkait:{' '}
            {connectedSegments.length === 0
              ? 'Belum ada (hubungkan via Edit Segmen atau Pecah Jalur)'
              : connectedSegments.map((s) => s.code).join(', ')}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* ===================== TAB: OTB DI DALAM DC ===================== */}
          {activeTab === 'otb' && !activeOtb && (
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Daftar Optical Termination Box (OTB) di {node.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Klik salah satu kartu OTB untuk membuka halaman data core kabel yang diterminasi di OTB tersebut.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openNewOtbForm}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah OTB di DC
                </button>
              </div>

              {showOtbForm && (
                <form
                  onSubmit={handleSaveOtb}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">
                      {editingOtbId ? 'Edit Unit OTB' : 'Tambah Unit OTB Baru'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowOtbForm(false)}
                      className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Kode OTB</label>
                      <input
                        required
                        value={otbCode}
                        onChange={(e) => setOtbCode(e.target.value)}
                        placeholder="OTB-BARAT-01"
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Nama OTB</label>
                      <input
                        required
                        value={otbName}
                        onChange={(e) => setOtbName(e.target.value)}
                        placeholder="mis. OTB Feeder Barat (Arah JB Semanggi)"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Kapasitas Port</label>
                      <select
                        value={otbPorts}
                        onChange={(e) => setOtbPorts(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {[12, 24, 36, 48, 72, 96, 144, 288].map((p) => (
                          <option key={p} value={p}>
                            {p} Port
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Posisi Rak / U</label>
                      <input
                        value={otbRack}
                        onChange={(e) => setOtbRack(e.target.value)}
                        placeholder="Rack A1 · U12–U15"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Kabel / Segmen yang Masuk ke OTB
                      </label>
                      <select
                        value={otbSegId}
                        onChange={(e) => setOtbSegId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">-- Belum dikaitkan --</option>
                        {connectedSegments.map((s) => (
                          <option key={s.id} value={s.id}>
                            [Terhubung] {s.code} — {s.name} ({s.cableCapacity}C)
                          </option>
                        ))}
                        {segments
                          .filter((s) => !connectedSegments.some((cs) => cs.id === s.id))
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} — {s.name} ({s.cableCapacity}C)
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Catatan</label>
                      <input
                        value={otbNotes}
                        onChange={(e) => setOtbNotes(e.target.value)}
                        placeholder="Keterangan singkat"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {editingOtbId ? 'Simpan Perubahan OTB' : 'Simpan OTB'}
                    </button>
                  </div>
                </form>
              )}

              {nodeOtbs.length === 0 ? (
                <div className="text-center py-12 border border-dashed border-slate-300 rounded-xl bg-slate-50/50">
                  <Server className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-700">Belum ada OTB terdaftar di {node.code}</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Klik tombol <strong>Tambah OTB di DC</strong> untuk mendaftarkan unit OTB dan menghubungkannya ke kabel backbone.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {nodeOtbs.map((otb) => {
                    const seg = otb.linkedSegmentId ? segMap.get(otb.linkedSegmentId) : null;
                    const linkedCores = seg ? cores.filter((c) => c.segmentId === seg.id) : [];
                    const activeCount = linkedCores.filter((c) => c.status === 'active').length;
                    const spareCount = linkedCores.filter((c) => c.status === 'spare').length;
                    const faultCount = linkedCores.filter((c) => c.status === 'cut' || c.status === 'damaged').length;
                    return (
                      <div
                        key={otb.id}
                        className="group bg-white border border-slate-200 hover:border-teal-600 rounded-xl p-4 flex flex-col justify-between gap-3 transition-all shadow-xs"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-mono text-xs font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                              {otb.code}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditOtbForm(otb)}
                                className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                                title="Edit OTB"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteOtb(otb.id)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                title="Hapus OTB"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <h4 className="text-sm font-bold text-slate-900 mt-2">{otb.name}</h4>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {otb.rackLocation || 'Rak belum diatur'} · {otb.portCapacity} Port
                          </div>

                          <div className="mt-3 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                            <div className="font-medium text-slate-800 truncate">
                              {seg ? `${seg.code} · ${seg.name}` : 'Belum dikaitkan ke segmen kabel'}
                            </div>
                            {seg && (
                              <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                                <span className="text-emerald-700">Aktif: {activeCount}</span>
                                <span className="text-slate-600">Spare: {spareCount}</span>
                                {faultCount > 0 && <span className="text-red-700">Gangguan: {faultCount}</span>}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOtbId(otb.id);
                            setCoreFilter('all');
                            setCoreSearch('');
                            setEditingCoreId(null);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-teal-700 rounded-lg transition-colors cursor-pointer"
                        >
                          Buka Data Core OTB
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ===================== LEVEL 2: HALAMAN DATA CORE DI DALAM OTB ===================== */}
          {activeTab === 'otb' && activeOtb && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedOtbId(null)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Semua OTB
                  </button>
                  <div>
                    <div className="text-xs font-mono text-slate-500">
                      {node.code} / <strong className="text-teal-800">{activeOtb.code}</strong> · {activeOtb.rackLocation || 'Rak'}
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{activeOtb.name}</h3>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    value={coreSearch}
                    onChange={(e) => setCoreSearch(e.target.value)}
                    placeholder="Cari core, sirkuit, pelanggan..."
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-52"
                  />
                  <div className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                    {(['all', 'active', 'spare', 'reserved', 'cut', 'damaged'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setCoreFilter(st)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          coreFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {st === 'all' ? 'Semua' : CORE_STATUS_OPTIONS.find((x) => x.value === st)?.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {!activeOtb.linkedSegmentId ? (
                <div className="text-center py-10 border border-dashed border-slate-300 rounded-xl bg-slate-50">
                  <p className="text-sm text-slate-700">
                    OTB <strong>{activeOtb.code}</strong> belum dikaitkan dengan segmen kabel.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOtbId(null);
                      openEditOtbForm(activeOtb);
                    }}
                    className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg cursor-pointer"
                  >
                    Kaitkan ke Segmen Kabel
                  </button>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Kabel:{' '}
                      <strong className="text-slate-900">
                        {segMap.get(activeOtb.linkedSegmentId)?.code} — {segMap.get(activeOtb.linkedSegmentId)?.name}
                      </strong>{' '}
                      ({segMap.get(activeOtb.linkedSegmentId)?.cableCapacity}C · {activeOtb.portCapacity} Port OTB)
                    </span>
                    <span className="font-mono">Menampilkan {otbSegmentCores.length} core</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                        <tr>
                          <th className="px-3 py-2.5">Port / Core</th>
                          <th className="px-3 py-2.5">Tube &amp; Warna</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Sirkuit / ID Link</th>
                          <th className="px-3 py-2.5">Layanan / Pelanggan</th>
                          <th className="px-3 py-2.5 text-right">Redaman (dB)</th>
                          <th className="px-3 py-2.5">Catatan Tujuan</th>
                          <th className="px-3 py-2.5 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {otbSegmentCores.map((c) => {
                          const info = getFiberColorInfo(c.coreNumber);
                          const isEditing = editingCoreId === c.id;
                          return (
                            <tr key={c.id} className="hover:bg-slate-50">
                              <td className="px-3 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                P{String(c.coreNumber).padStart(2, '0')} · C{String(c.coreNumber).padStart(2, '0')}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full border border-slate-300"
                                    style={{ backgroundColor: info.coreHex }}
                                  />
                                  <span className="text-slate-700">
                                    T{c.tubeNumber} {c.tubeColor} · {c.coreColor}
                                  </span>
                                </span>
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {isEditing ? (
                                  <select
                                    value={coreDraft.status}
                                    onChange={(e) => setCoreDraft({ ...coreDraft, status: e.target.value as CoreStatus })}
                                    className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                                  >
                                    {CORE_STATUS_OPTIONS.map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className={CORE_STATUS_OPTIONS.find((x) => x.value === c.status)?.cls}>
                                    {CORE_STATUS_OPTIONS.find((x) => x.value === c.status)?.label}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {isEditing ? (
                                  <input
                                    value={coreDraft.circuitName}
                                    onChange={(e) => setCoreDraft({ ...coreDraft, circuitName: e.target.value })}
                                    className="px-2 py-1 border border-slate-300 rounded text-xs w-32"
                                  />
                                ) : (
                                  <span className="text-slate-700">{c.circuitName || '–'}</span>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {isEditing ? (
                                  <input
                                    value={coreDraft.customerOrLink}
                                    onChange={(e) => setCoreDraft({ ...coreDraft, customerOrLink: e.target.value })}
                                    className="px-2 py-1 border border-slate-300 rounded text-xs w-36"
                                  />
                                ) : (
                                  <span className="text-slate-700">{c.customerOrLink || '–'}</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {isEditing ? (
                                  <input
                                    type="number"
                                    step="0.01"
                                    value={coreDraft.attenuationDb}
                                    onChange={(e) => setCoreDraft({ ...coreDraft, attenuationDb: e.target.value })}
                                    className="px-2 py-1 border border-slate-300 rounded text-xs w-20 text-right"
                                  />
                                ) : c.attenuationDb !== null ? (
                                  `${c.attenuationDb.toFixed(2)}`
                                ) : (
                                  '–'
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {isEditing ? (
                                  <input
                                    value={coreDraft.destinationNote}
                                    onChange={(e) => setCoreDraft({ ...coreDraft, destinationNote: e.target.value })}
                                    className="px-2 py-1 border border-slate-300 rounded text-xs w-40"
                                  />
                                ) : (
                                  <span className="text-slate-600">{c.destinationNote || '–'}</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {isEditing ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => saveEditCore(c.id)}
                                      className="px-2 py-1 bg-teal-700 text-white rounded text-xs font-medium cursor-pointer"
                                    >
                                      Simpan
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingCoreId(null)}
                                      className="px-2 py-1 bg-slate-100 text-slate-700 rounded text-xs cursor-pointer"
                                    >
                                      Batal
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startEditCore(c)}
                                    className="inline-flex items-center gap-1 text-teal-700 hover:underline font-medium cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" /> Edit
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
              )}
            </div>
          )}

          {/* ===================== TAB: SAMBUNGAN PER CORE (JB / ODC) ===================== */}
          {activeTab === 'splices' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Matriks Sambungan per Core Kabel di {node.type} {node.code}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Catat sambungan core backbone masuk ⟷ keluar di dalam {node.type} ini (warna otomatis mengikuti standar TIA-598-D).
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {connectedSegments.length >= 2 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowAddSplice((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {showAddSplice ? 'Tutup Form Sambungan' : 'Tambah / Auto-Sambung'}
                    </button>
                  )}
                </div>
              </div>

              {/* Summary of cables entering this JB/ODC */}
              {connectedSegments.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {connectedSegments.map((s) => {
                    const otherId = s.fromNodeId === node.id ? s.toNodeId : s.fromNodeId;
                    const otherNode = nodeMap.get(otherId);
                    return (
                      <div key={s.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-slate-900">{s.code}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">
                            {s.cableType} · {s.cableCapacity}C
                          </span>
                        </div>
                        <div className="text-slate-700 font-medium mt-1 truncate">{s.name}</div>
                        <div className="text-slate-500 mt-0.5">
                          Arah ke: {otherNode?.code ?? otherId} ({s.lengthKm.toFixed(2)} KM)
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {connectedSegments.length < 2 && (
                <div className="px-4 py-3 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-600">
                  Agar bisa membuat sambungan antar-kabel di <strong>{node.code}</strong>, hubungkan minimal 2 segmen kabel ke node ini (gunakan tombol <strong>Pecah &amp; Masukkan Kabel</strong> di atas jika jalur melewati node ini, atau ubah Node Awal/Akhir di <strong>Segmen &amp; Rute</strong>).
                </div>
              )}

              {/* Add / Auto-splice form */}
              {(showAddSplice || (connectedSegments.length >= 2 && nodeSplices.length === 0)) &&
                connectedSegments.length >= 2 && (
                  <form
                    onSubmit={handleAddSplice}
                    className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        Tambah Sambungan Core di {node.code}
                      </span>
                      <button
                        type="button"
                        disabled={busy || !segAId || !segBId || segAId === segBId}
                        onClick={handleAutoSpliceClick}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        Auto-Sambung 1-to-1 (Core 1–N)
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Kabel A (Masuk)</label>
                        <select
                          value={segAId}
                          onChange={(e) => setSegAId(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          {connectedSegments.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} ({s.cableCapacity}C)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Core A</label>
                        <input
                          type="number"
                          min="1"
                          max="288"
                          required
                          value={coreANum}
                          onChange={(e) => setCoreANum(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Kabel B (Keluar)</label>
                        <select
                          value={segBId}
                          onChange={(e) => setSegBId(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          {connectedSegments.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} ({s.cableCapacity}C)
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Core B</label>
                        <input
                          type="number"
                          min="1"
                          max="288"
                          required
                          value={coreBNum}
                          onChange={(e) => setCoreBNum(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Tray / Kaset</label>
                        <input
                          type="number"
                          min="1"
                          max="24"
                          value={trayNum}
                          onChange={(e) => setTrayNum(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
                        <select
                          value={spliceStatus}
                          onChange={(e) => setSpliceStatus(e.target.value as SpliceStatus)}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="spliced">Tersambung (Splice)</option>
                          <option value="passthrough">Pass-through</option>
                          <option value="drop">Drop / Cabang</option>
                          <option value="cut">Putus</option>
                          <option value="spare">Cadangan</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Loss (dB)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={lossDb}
                          onChange={(e) => setLossDb(e.target.value)}
                          placeholder="0.05"
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Catatan Sambungan</label>
                        <input
                          value={spliceNotes}
                          onChange={(e) => setSpliceNotes(e.target.value)}
                          placeholder="mis. Link Backbone arah DC"
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                        />
                      </div>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={busy}
                          className="w-full px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Simpan
                        </button>
                      </div>
                    </div>
                  </form>
                )}

              {/* Splices Table */}
              {nodeSplices.length > 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                        <tr>
                          <th className="px-3 py-2.5">Tray</th>
                          <th className="px-3 py-2.5">Kabel A (Masuk)</th>
                          <th className="px-3 py-2.5">Core A</th>
                          <th className="px-2 py-2.5 text-center"></th>
                          <th className="px-3 py-2.5">Kabel B (Keluar)</th>
                          <th className="px-3 py-2.5">Core B</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5 text-right">Loss (dB)</th>
                          <th className="px-3 py-2.5">Catatan</th>
                          <th className="px-3 py-2.5 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {nodeSplices.map((sp) => {
                          const segA = segMap.get(sp.segmentAId);
                          const segB = segMap.get(sp.segmentBId);
                          const stMeta = SPLICE_STATUS_META[sp.status] ?? SPLICE_STATUS_META.spliced;
                          return (
                            <tr key={sp.id} className="hover:bg-slate-50">
                              <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                T-{sp.trayNumber}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className="font-mono font-semibold text-slate-900">
                                  {segA?.code ?? sp.segmentAId}
                                </span>
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {renderCoreBadge(sp.segmentAId, sp.coreANumber)}
                              </td>
                              <td className="px-2 py-2 text-center text-slate-400 font-mono">⟷</td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className="font-mono font-semibold text-slate-900">
                                  {segB?.code ?? sp.segmentBId}
                                </span>
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                {renderCoreBadge(sp.segmentBId, sp.coreBNumber)}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <select
                                  value={sp.status}
                                  onChange={(e) =>
                                    onUpdateSplice(sp.id, { status: e.target.value as SpliceStatus })
                                  }
                                  className={`px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer ${stMeta.cls}`}
                                >
                                  <option value="spliced">Tersambung</option>
                                  <option value="passthrough">Pass-through</option>
                                  <option value="drop">Drop / Cabang</option>
                                  <option value="cut">Putus</option>
                                  <option value="spare">Cadangan</option>
                                </select>
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {sp.lossDb !== null ? `${sp.lossDb.toFixed(2)}` : '–'}
                              </td>
                              <td className="px-3 py-2 text-slate-600 max-w-[200px] truncate">
                                {sp.notes || '–'}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => onDeleteSplice(sp.id)}
                                  className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                  title="Hapus sambungan"
                                >
                                  <Trash2 className="w-3.5 h-3.5 inline" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                connectedSegments.length >= 2 && (
                  <p className="text-xs text-slate-500 text-center py-4">
                    Belum ada data sambungan core. Gunakan tombol <strong>Auto-Sambung 1-to-1</strong> di atas untuk langsung memetakan core kabel masuk &amp; keluar.
                  </p>
                )
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
