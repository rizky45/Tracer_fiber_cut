import React, { useEffect, useMemo, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  GitBranch,
  MapPin,
  Plus,
  Send,
  Trash2,
  Copy,
  Check,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  ArrowUpDown,
  Route,
  Ban,
  RotateCcw,
} from 'lucide-react';
import { findAutoConnectedPaths, resolveChainPlanFromOrigin } from '../lib/geo.ts';
import type {
  BackboneRoute,
  CableSegment,
  CoreSplice,
  NetworkNode,
  TraceDirection,
  TraceResult,
} from '../types.ts';

export type TracerChainMode = 'auto' | 'preset' | 'custom';

interface TracerSidebarProps {
  nodes: NetworkNode[];
  segments: CableSegment[];
  routes: BackboneRoute[];
  splices?: CoreSplice[];
  chainMode: TracerChainMode;
  onChangeChainMode: (mode: TracerChainMode) => void;
  originNodeId: string;
  onChangeOriginNode: (nodeId: string) => void;
  targetNodeId: string;
  onChangeTargetNode: (nodeId: string) => void;
  selectedRouteId: string;
  onChangeRouteId: (routeId: string) => void;
  traceDirection: TraceDirection;
  onChangeTraceDirection: (dir: TraceDirection) => void;
  customSegmentIds: string[];
  onChangeCustomSegmentIds: (ids: string[]) => void;
  otdrDistanceKm: string;
  onChangeOtdrDistance: (val: string) => void;
  traceResult: TraceResult | null;
  traceError: string | null;
  tracing: boolean;
  onRunTrace: () => void;
  onCreateTicket: (payload: {
    affectedCores: string;
    technicianName: string;
    rootCause: string;
    sendTelegram: boolean;
  }) => Promise<void>;
  telegramConfigured: boolean;
  onFocusCoords: (lat: number, lng: number, zoom?: number) => void;
}

export function TracerSidebar({
  nodes,
  segments,
  routes,
  splices = [],
  chainMode,
  onChangeChainMode,
  originNodeId,
  onChangeOriginNode,
  targetNodeId,
  onChangeTargetNode,
  selectedRouteId,
  onChangeRouteId,
  traceDirection,
  onChangeTraceDirection,
  customSegmentIds,
  onChangeCustomSegmentIds,
  otdrDistanceKm,
  onChangeOtdrDistance,
  traceResult,
  traceError,
  tracing,
  onRunTrace,
  onCreateTicket,
  telegramConfigured,
  onFocusCoords,
}: TracerSidebarProps) {
  const [viaNodeId, setViaNodeId] = useState('');
  const [excludedSegmentIds, setExcludedSegmentIds] = useState<string[]>([]);
  const [selectedAutoPathId, setSelectedAutoPathId] = useState('');
  const [copied, setCopied] = useState(false);
  const [showTicketForm, setShowTicketForm] = useState(false);
  const [affectedCores, setAffectedCores] = useState('Core 1–2 (Tube 1 Biru)');
  const [technicianName, setTechnicianName] = useState('Tim Splicer A');
  const [rootCause, setRootCause] = useState('');
  const [sendTelegram, setSendTelegram] = useState(true);
  const [savingTicket, setSavingTicket] = useState(false);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const segMap = useMemo(() => new Map(segments.map((s) => [s.id, s])), [segments]);

  // Discover up to 5 loop-free connected paths between Origin (A) and Target (B)
  const autoCandidates = useMemo(() => {
    if (chainMode !== 'auto' || !originNodeId || !targetNodeId || originNodeId === targetNodeId) {
      return [];
    }
    return findAutoConnectedPaths({
      originNodeId,
      targetNodeId,
      segments,
      viaNodeId: viaNodeId || null,
      excludedSegmentIds,
      splices,
      maxPaths: 5,
    });
  }, [chainMode, originNodeId, targetNodeId, segments, viaNodeId, excludedSegmentIds, splices]);

  // Keep customSegmentIds in sync with the active auto-discovered route so map highlight & /api/trace-cut use it directly
  useEffect(() => {
    if (chainMode !== 'auto') return;
    if (autoCandidates.length === 0) {
      if (selectedAutoPathId) setSelectedAutoPathId('');
      if (customSegmentIds.length > 0) onChangeCustomSegmentIds([]);
      return;
    }
    const chosen = autoCandidates.find((c) => c.id === selectedAutoPathId) ?? autoCandidates[0];
    if (chosen.id !== selectedAutoPathId) setSelectedAutoPathId(chosen.id);
    const sameList =
      chosen.segmentIds.length === customSegmentIds.length &&
      chosen.segmentIds.every((id, idx) => id === customSegmentIds[idx]);
    if (!sameList) {
      onChangeCustomSegmentIds(chosen.segmentIds);
    }
  }, [chainMode, autoCandidates, selectedAutoPathId, customSegmentIds, onChangeCustomSegmentIds]);

  const rawSegmentIds = useMemo(() => {
    if (chainMode === 'preset') {
      return routes.find((r) => r.id === selectedRouteId)?.segmentIds ?? [];
    }
    return customSegmentIds;
  }, [chainMode, routes, selectedRouteId, customSegmentIds]);

  // Resolves the exact measured sub-chain when originNodeId is at start, end (auto-reverse), or middle node (forward/backward)
  const chainPlan = useMemo(
    () =>
      resolveChainPlanFromOrigin({
        originNodeId,
        segmentIds: rawSegmentIds,
        segments,
        direction: chainMode === 'auto' ? 'forward' : traceDirection,
      }),
    [originNodeId, rawSegmentIds, segments, traceDirection, chainMode]
  );

  const formatNodeTrail = (nodeIds: string[]) => {
    const codes = nodeIds.map((nid) => nodeMap.get(nid)?.code ?? nid);
    if (codes.length <= 5) return codes.join(' → ');
    return `${codes[0]} → ${codes[1]} → … (${codes.length - 3} node) … → ${codes[codes.length - 1]}`;
  };

  // Next reachable segments from the tail of current custom chain (dynamic branching at ODC / JB / OLT)
  const nextAvailableSegments = useMemo(() => {
    let tailNodeId = originNodeId;
    const used = new Set(customSegmentIds);
    for (const id of customSegmentIds) {
      const s = segMap.get(id);
      if (!s) continue;
      if (s.fromNodeId === tailNodeId) tailNodeId = s.toNodeId;
      else if (s.toNodeId === tailNodeId) tailNodeId = s.fromNodeId;
    }
    return segments.filter(
      (s) => !used.has(s.id) && (s.fromNodeId === tailNodeId || s.toNodeId === tailNodeId)
    );
  }, [originNodeId, customSegmentIds, segMap, segments]);

  const handleCopyCoords = async () => {
    if (!traceResult) return;
    const text = `${traceResult.lat.toFixed(6)}, ${traceResult.lng.toFixed(6)} — ${traceResult.googleMapsUrl}`;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTicket(true);
    try {
      await onCreateTicket({
        affectedCores,
        technicianName,
        rootCause,
        sendTelegram,
      });
      setShowTicketForm(false);
      setRootCause('');
    } finally {
      setSavingTicket(false);
    }
  };

  const forwardLabel = chainPlan.forwardTargetNodeId
    ? nodeMap.get(chainPlan.forwardTargetNodeId)?.code ?? 'Hilir'
    : 'Hilir';
  const backwardLabel = chainPlan.backwardTargetNodeId
    ? nodeMap.get(chainPlan.backwardTargetNodeId)?.code ?? 'Hulu'
    : 'Hulu';

  return (
    <aside className="w-full lg:w-[390px] shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-y-auto">
      <div className="p-4 border-b border-slate-200">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-sm font-semibold text-slate-900">Lacak Fiber Cut (OTDR)</h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">Satuan KM</span>
        </div>
        <p className="text-xs text-slate-500 leading-relaxed">
          Pilih titik asal (DC, OLT, ODC, atau JB) — termasuk node tengah rute. Sistem otomatis menghitung segmen pada arah ukur aktif.
        </p>
      </div>

      <div className="p-4 space-y-4 flex-1">
        {/* Mode Switcher */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => {
              onChangeChainMode('auto');
              onChangeRouteId('');
              if (!targetNodeId) {
                const alt = nodes.find((n) => n.id !== originNodeId && n.type === 'DC')
                  ?? nodes.find((n) => n.id !== originNodeId);
                if (alt) onChangeTargetNode(alt.id);
              }
            }}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              chainMode === 'auto' ? 'bg-white text-teal-800 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Lacak Otomatis
          </button>
          <button
            type="button"
            onClick={() => onChangeChainMode('preset')}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              chainMode === 'preset' ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Rute Terdaftar
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeChainMode('custom');
              onChangeRouteId('');
            }}
            className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              chainMode === 'custom' ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Manual
          </button>
        </div>

        {/* Origin Node Selector */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-xs font-medium text-slate-700">
              {chainMode === 'auto'
                ? 'Titik Asal Ukur OTDR (A)'
                : 'Titik Asal Ukur OTDR (DC / OLT / ODC / JB)'}
            </label>
            {chainMode === 'auto' && originNodeId && targetNodeId && (
              <button
                type="button"
                onClick={() => {
                  const prevOrigin = originNodeId;
                  onChangeOriginNode(targetNodeId);
                  onChangeTargetNode(prevOrigin);
                  setSelectedAutoPathId('');
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-900 cursor-pointer"
                title="Tukar titik asal dan tujuan"
              >
                <ArrowUpDown className="w-3 h-3" />
                <span>Tukar</span>
              </button>
            )}
          </div>
          <select
            value={originNodeId}
            onChange={(e) => {
              const nextOrigin = e.target.value;
              onChangeOriginNode(nextOrigin);
              if (chainMode === 'custom') onChangeCustomSegmentIds([]);
              if (chainMode === 'auto') setSelectedAutoPathId('');
              const node = nodeMap.get(nextOrigin);
              if (node) onFocusCoords(node.lat, node.lng, 14);
            }}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
          >
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                [{n.type}] {n.code} — {n.name}
              </option>
            ))}
          </select>
        </div>

        {/* Auto Route Finder (A -> B), Preset Route Selection, or Custom Branch Builder */}
        {chainMode === 'auto' ? (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Titik Akhir / Tujuan (B)
              </label>
              <select
                value={targetNodeId}
                onChange={(e) => {
                  const nextTarget = e.target.value;
                  onChangeTargetNode(nextTarget);
                  setSelectedAutoPathId('');
                  setExcludedSegmentIds([]);
                  if (viaNodeId === nextTarget) setViaNodeId('');
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
              >
                <option value="">-- Pilih node titik akhir --</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id} disabled={n.id === originNodeId}>
                    [{n.type}] {n.code} — {n.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-medium text-slate-600">
                  Lewati Node Transit / Via (Opsional)
                </label>
                {viaNodeId && (
                  <button
                    type="button"
                    onClick={() => {
                      setViaNodeId('');
                      setSelectedAutoPathId('');
                    }}
                    className="text-[11px] text-teal-700 hover:underline cursor-pointer"
                  >
                    Hapus filter
                  </button>
                )}
              </div>
              <select
                value={viaNodeId}
                onChange={(e) => {
                  setViaNodeId(e.target.value);
                  setSelectedAutoPathId('');
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
              >
                <option value="">Semua jalur terhubung (otomatis)</option>
                {nodes
                  .filter((n) => n.id !== originNodeId && n.id !== targetNodeId)
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      Via [{n.type}] {n.code} — {n.name}
                    </option>
                  ))}
              </select>
            </div>

            {excludedSegmentIds.length > 0 && (
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                <span>
                  {excludedSegmentIds.length} segmen dihindari (
                  {excludedSegmentIds
                    .map((id) => segMap.get(id)?.code ?? id)
                    .slice(0, 2)
                    .join(', ')}
                  {excludedSegmentIds.length > 2 ? ', …' : ''})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setExcludedSegmentIds([]);
                    setSelectedAutoPathId('');
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-amber-900 hover:underline cursor-pointer shrink-0 ml-2"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 inline-flex items-center gap-1.5">
                  <Route className="w-3.5 h-3.5 text-teal-700" />
                  Jalur Terhubung ({autoCandidates.length})
                </span>
                <span className="text-[11px] text-slate-500">Klik peta untuk pilih Asal/Tujuan</span>
              </div>

              {!originNodeId || !targetNodeId ? (
                <p className="text-xs text-slate-500 py-2.5 px-3 bg-slate-50 border border-dashed border-slate-300 rounded-lg">
                  Pilih Node Asal dan Node Tujuan untuk mencari rute kabel terhubung secara otomatis.
                </p>
              ) : originNodeId === targetNodeId ? (
                <p className="text-xs text-amber-800 py-2 px-3 bg-amber-50 border border-amber-200 rounded-lg">
                  Titik asal dan titik akhir tidak boleh sama.
                </p>
              ) : autoCandidates.length === 0 ? (
                <div className="text-xs text-amber-900 py-2.5 px-3 bg-amber-50 border border-amber-200 rounded-lg leading-relaxed">
                  Belum ditemukan jalur kabel yang terhubung langsung dari{' '}
                  <strong>{nodeMap.get(originNodeId)?.code ?? 'A'}</strong> ke{' '}
                  <strong>{nodeMap.get(targetNodeId)?.code ?? 'B'}</strong>
                  {viaNodeId ? ` via ${nodeMap.get(viaNodeId)?.code ?? 'node'}` : ''}. Pastikan ujung
                  kabel sudah ter-snap di titik JB/ODC atau coba hapus filter.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                  {autoCandidates.map((cand, idx) => {
                    const active = cand.id === selectedAutoPathId;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => {
                          setSelectedAutoPathId(cand.id);
                          onChangeCustomSegmentIds(cand.segmentIds);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                          active
                            ? 'bg-teal-50/70 border-teal-600 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className={`font-semibold ${active ? 'text-teal-900' : 'text-slate-900'}`}>
                            Jalur {idx + 1} {idx === 0 ? '· Terpendek' : '· Alternatif'}
                          </span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                            {cand.totalLengthKm.toFixed(2)} KM
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5 leading-snug break-words">
                          {formatNodeTrail(cand.nodeIds)}
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1 text-[10px] text-slate-500">
                          <span>{cand.segmentCount} segmen terhubung</span>
                          {cand.splicedTransitions > 0 && (
                            <span className="font-medium text-emerald-700">
                              Sambungan core: {cand.splicedTransitions}/{cand.totalTransitions}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : chainMode === 'preset' ? (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Jalur Backbone Aktif
            </label>
            <select
              value={selectedRouteId}
              onChange={(e) => {
                const rid = e.target.value;
                onChangeRouteId(rid);
                onChangeTraceDirection('forward');
                const r = routes.find((rt) => rt.id === rid);
                if (r) {
                  onChangeOriginNode(r.originNodeId);
                }
              }}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            >
              {routes.length === 0 && <option value="">Belum ada rute terdaftar</option>}
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} ({r.totalLengthKm.toFixed(2)} KM) — {r.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">Rangkaian Segmen Aktif</span>
              {customSegmentIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChangeCustomSegmentIds([])}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            {customSegmentIds.length === 0 ? (
              <p className="text-xs text-slate-500 py-2 px-3 bg-slate-50 border border-dashed border-slate-300 rounded-lg">
                Tambahkan segmen pertama yang terhubung dari titik asal di bawah.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {customSegmentIds.map((id, idx) => {
                  const s = segMap.get(id);
                  if (!s) return null;
                  return (
                    <div key={id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <div className="min-w-0 pr-2">
                        <div className="font-medium text-slate-900 truncate">
                          {idx + 1}. {s.code} — {s.name}
                        </div>
                        <div className="text-slate-500 font-mono tabular-nums">{s.lengthKm.toFixed(3)} KM</div>
                      </div>
                      {idx === customSegmentIds.length - 1 && (
                        <button
                          type="button"
                          onClick={() => onChangeCustomSegmentIds(customSegmentIds.slice(0, -1))}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Hapus segmen terakhir"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {nextAvailableSegments.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Pilih cabang lanjutan:</span>
                </div>
                {nextAvailableSegments.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onChangeCustomSegmentIds([...customSegmentIds, s.id])}
                    className="w-full flex items-center justify-between px-3 py-2 text-left text-xs bg-slate-50 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 rounded-lg transition-colors cursor-pointer"
                  >
                    <span className="truncate font-medium text-slate-800 pr-2">
                      {s.code} · {s.name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-teal-700 font-mono tabular-nums shrink-0">
                      +{s.lengthKm.toFixed(2)} KM <Plus className="w-3 h-3" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Direction Picker when OTDR Origin is placed at a MIDDLE node of a route */}
        {chainMode === 'preset' && chainPlan.isMiddleNode && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="text-xs font-medium text-slate-800">
              Arah Ukur dari Node Tengah ({nodeMap.get(originNodeId)?.code ?? ''})
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onChangeTraceDirection('forward')}
                className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  chainPlan.effectiveDirection === 'forward'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <span>Ke {forwardLabel}</span>
                <ArrowRight className="w-3 h-3 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onChangeTraceDirection('backward')}
                className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                  chainPlan.effectiveDirection === 'backward'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <ArrowLeft className="w-3 h-3 shrink-0" />
                <span>Ke {backwardLabel}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Hanya segmen pada arah ukur yang dipilih yang dihitung dari 0.00 KM.
            </p>
          </div>
        )}

        {/* Chained Length Summary (live sub-chain from selected origin) */}
        <div className="pt-3 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="text-slate-600 font-medium">
              {chainPlan.isMiddleNode ? 'Panjang Arah Ukur Aktif' : 'Total Panjang Berantai Jalur'}
            </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {chainPlan.totalChainKm.toFixed(3)} KM
            </span>
          </div>
          {chainPlan.rows.length > 0 && (
            <div className="space-y-1 text-xs font-mono text-slate-500 tabular-nums">
              {chainPlan.isOriginOnRoute && nodeMap.get(originNodeId) && (
                <div className="text-[11px] font-sans text-teal-800 bg-teal-50/70 border border-teal-200/80 rounded px-2 py-1 mb-1">
                  Titik <strong>0.00 KM</strong> dimulai fisik dari{' '}
                  <strong className="font-mono">{nodeMap.get(originNodeId)!.code}</strong>
                </div>
              )}
              {chainPlan.rows.map(({ segment: seg, startKm, endKm, reversed }) => {
                const isCutHere = traceResult?.cutSegmentId === seg.id;
                return (
                  <div
                    key={seg.id}
                    className={`flex items-center justify-between gap-2 px-2 py-1 rounded ${
                      isCutHere ? 'bg-red-50 text-red-700 font-semibold' : 'bg-slate-50'
                    }`}
                  >
                    <span className="truncate pr-1">
                      {seg.code}
                      {reversed ? ' (balik)' : ''}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span>
                        {startKm.toFixed(2)}–{endKm.toFixed(2)} KM
                      </span>
                      {chainMode === 'auto' && (
                        <button
                          type="button"
                          onClick={() => {
                            setExcludedSegmentIds((prev) =>
                              prev.includes(seg.id) ? prev : [...prev, seg.id]
                            );
                            setSelectedAutoPathId('');
                          }}
                          className="p-0.5 text-slate-400 hover:text-amber-700 cursor-pointer"
                          title={`Hindari segmen ${seg.code} untuk mencari jalur alternatif`}
                        >
                          <Ban className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {chainPlan.error && rawSegmentIds.length > 0 && (
            <div className="mt-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              {chainPlan.error}
            </div>
          )}
        </div>

        {/* OTDR Distance Input */}
        <div className="pt-3 border-t border-slate-100">
          <label htmlFor="otdr-km-input" className="block text-xs font-medium text-slate-700 mb-1.5">
            Pembacaan Jarak OTDR (Kilometer)
          </label>
          <div className="flex gap-2">
            <input
              id="otdr-km-input"
              type="number"
              step="0.01"
              min="0"
              value={otdrDistanceKm}
              onChange={(e) => onChangeOtdrDistance(e.target.value)}
              placeholder="mis. 8.65"
              className="flex-1 px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
            <button
              type="button"
              disabled={tracing || rawSegmentIds.length === 0 || !chainPlan.isOriginOnRoute}
              onClick={onRunTrace}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Crosshair className="w-4 h-4" />
              <span>{tracing ? 'Menghitung...' : 'Lacak'}</span>
            </button>
          </div>
        </div>

        {traceError && (
          <div className="px-3 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {traceError}
          </div>
        )}

        {/* Trace Result Output */}
        {traceResult && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-red-700">Hasil Estimasi Titik Putus</div>
                <div className="text-sm font-semibold text-slate-900">
                  {traceResult.cutSegmentCode} — {traceResult.cutSegmentName}
                </div>
              </div>
              {traceResult.outOfRange && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-700 shrink-0">
                  <AlertTriangle className="w-3.5 h-3.5" /> Melebihi rute
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 py-2.5 border-y border-slate-100 text-xs">
              <div>
                <div className="text-slate-500">Offset dalam Segmen</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  +{traceResult.offsetInsideSegmentKm.toFixed(3)} KM
                </div>
              </div>
              <div>
                <div className="text-slate-500">Total Panjang Ukur</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {traceResult.totalChainKm.toFixed(3)} KM
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-slate-500">Koordinat GPS (Lat, Lng)</div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {traceResult.lat.toFixed(6)}, {traceResult.lng.toFixed(6)}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCoords}
                    className="inline-flex items-center gap-1 text-xs text-teal-700 hover:text-teal-900 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Disalin' : 'Salin'}
                  </button>
                </div>
              </div>
              {traceResult.nearestNode && (
                <div className="col-span-2">
                  <div className="text-slate-500">Node Terdekat</div>
                  <div className="text-slate-900 mt-0.5">
                    {traceResult.nearestNode.code} · {traceResult.nearestNode.name}{' '}
                    <span className="font-mono text-slate-500 tabular-nums">
                      ({traceResult.nearestNode.distanceKm.toFixed(2)} KM)
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <a
                href={traceResult.googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Buka Google Maps
              </a>
              <button
                type="button"
                onClick={() => onFocusCoords(traceResult.lat, traceResult.lng, 16)}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                Fokus
              </button>
            </div>

            {!showTicketForm ? (
              <button
                type="button"
                onClick={() => setShowTicketForm(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Catat Tiket Gangguan &amp; Kirim Alert Telegram
              </button>
            ) : (
              <form onSubmit={handleSubmitTicket} className="space-y-2.5 pt-2 border-t border-slate-100">
                <input
                  type="text"
                  value={affectedCores}
                  onChange={(e) => setAffectedCores(e.target.value)}
                  placeholder="Core terdampak (mis. Core 1-4 Tube 1)"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
                <input
                  type="text"
                  value={technicianName}
                  onChange={(e) => setTechnicianName(e.target.value)}
                  placeholder="Nama teknisi lapangan"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
                <input
                  type="text"
                  value={rootCause}
                  onChange={(e) => setRootCause(e.target.value)}
                  placeholder="Indikasi penyebab (opsional)"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendTelegram}
                    onChange={(e) => setSendTelegram(e.target.checked)}
                  />
                  <span>
                    Kirim alert ke Bot Telegram{' '}
                    {telegramConfigured ? '(terkonfigurasi)' : '(atur di tab Pengaturan)'}
                  </span>
                </label>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={savingTicket}
                    className="flex-1 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    {savingTicket ? 'Menyimpan...' : 'Simpan Tiket'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowTicketForm(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
