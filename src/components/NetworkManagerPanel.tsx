import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  GitBranch,
  MapPin,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { exportNetworkToKml } from '../lib/geo.ts';
import { parseKmzOrKmlFile } from '../lib/kmzParser.ts';
import type {
  BackboneRoute,
  CableSegment,
  NetworkNode,
  NodeType,
  SegmentStatus,
} from '../types.ts';

interface RoutePayload {
  code: string;
  name: string;
  originNodeId: string;
  destinationNodeId: string;
  segmentIds: string[];
  description: string;
}

interface SegmentUpdatePayload {
  code: string;
  name: string;
  fromNodeId: string;
  toNodeId: string;
  snapEndpoints: boolean;
  cableType: CableSegment['cableType'];
  installationType: CableSegment['installationType'];
  cableCapacity: number;
  coresPerTube?: number;
  applyTubeLayout?: boolean;
  status: SegmentStatus;
  slackKm: number;
  notes: string;
}

interface NodeUpdatePayload {
  code: string;
  name: string;
  type: NodeType;
  lat: number;
  lng: number;
  address: string;
  description: string;
}

interface NetworkManagerPanelProps {
  nodes: NetworkNode[];
  segments: CableSegment[];
  routes: BackboneRoute[];
  onStartDrawSegment: () => void;
  onStartAddNode: () => void;
  onUpdateNode: (id: string, payload: NodeUpdatePayload) => Promise<void>;
  onDeleteNode: (id: string) => Promise<void>;
  onUpdateSegment: (id: string, payload: SegmentUpdatePayload) => Promise<void>;
  onDeleteSegment: (id: string) => Promise<void>;
  onEditSegmentPath?: (segment: CableSegment) => void;
  onOpenNodeDetail?: (node: NetworkNode) => void;
  onCreateRoute: (payload: RoutePayload) => Promise<void>;
  onUpdateRoute: (id: string, payload: RoutePayload) => Promise<void>;
  onDeleteRoute: (id: string) => Promise<void>;
  onImportGeo: (payload: {
    points: unknown[];
    lines: unknown[];
  }) => Promise<{ createdNodesCount: number; createdSegmentsCount: number }>;
  onJumpToMap: (lat: number, lng: number, routeId?: string) => void;
}

export function NetworkManagerPanel({
  nodes,
  segments,
  routes,
  onStartDrawSegment,
  onStartAddNode,
  onUpdateNode,
  onDeleteNode,
  onUpdateSegment,
  onDeleteSegment,
  onEditSegmentPath,
  onOpenNodeDetail,
  onCreateRoute,
  onUpdateRoute,
  onDeleteRoute,
  onImportGeo,
  onJumpToMap,
}: NetworkManagerPanelProps) {
  const [subTab, setSubTab] = useState<'routes' | 'segments' | 'nodes'>('routes');
  const [searchQuery, setSearchQuery] = useState('');
  const [nodeTypeFilter, setNodeTypeFilter] = useState<'ALL' | NodeType>('ALL');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | 'Backbone' | 'Feeder' | 'Branch' | 'cut' | 'warning'>('ALL');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // Route Builder / Edit state
  const [showRouteForm, setShowRouteForm] = useState(false);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeCode, setRouteCode] = useState('');
  const [routeName, setRouteName] = useState('');
  const [routeOrigin, setRouteOrigin] = useState(nodes[0]?.id ?? '');
  const [routeChain, setRouteChain] = useState<string[]>([]);
  const [routeDesc, setRouteDesc] = useState('');
  const [routeError, setRouteError] = useState<string | null>(null);
  const [savingRoute, setSavingRoute] = useState(false);

  // Segment Edit state
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [segDraft, setSegDraft] = useState<SegmentUpdatePayload>({
    code: '',
    name: '',
    fromNodeId: '',
    toNodeId: '',
    snapEndpoints: true,
    cableType: 'Backbone',
    installationType: 'Aerial',
    cableCapacity: 24,
    status: 'active',
    slackKm: 0,
    notes: '',
  });
  const [segCoresPerTube, setSegCoresPerTube] = useState<string>('');
  const [segEditError, setSegEditError] = useState<string | null>(null);
  const [savingSeg, setSavingSeg] = useState(false);

  // Node Edit state
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [nodeDraft, setNodeDraft] = useState<NodeUpdatePayload>({
    code: '',
    name: '',
    type: 'JB',
    lat: 0,
    lng: 0,
    address: '',
    description: '',
  });
  const [nodeEditError, setNodeEditError] = useState<string | null>(null);
  const [savingNode, setSavingNode] = useState(false);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const segMap = useMemo(() => new Map(segments.map((s) => [s.id, s])), [segments]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredRoutes = useMemo(() => {
    if (!normalizedQuery) return routes;
    return routes.filter((r) => {
      const origin = nodeMap.get(r.originNodeId);
      const segCodes = r.segmentIds.map((id) => segMap.get(id)?.code ?? '').join(' ');
      const haystack = `${r.code} ${r.name} ${r.description || ''} ${origin?.code ?? ''} ${origin?.name ?? ''} ${segCodes}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [routes, normalizedQuery, nodeMap, segMap]);

  const filteredSegments = useMemo(() => {
    return segments.filter((s) => {
      if (segmentFilter === 'Backbone' || segmentFilter === 'Feeder' || segmentFilter === 'Branch') {
        if (s.cableType !== segmentFilter) return false;
      } else if (segmentFilter === 'cut' || segmentFilter === 'warning') {
        if (s.status !== segmentFilter) return false;
      }
      if (!normalizedQuery) return true;
      const fromN = nodeMap.get(s.fromNodeId);
      const toN = nodeMap.get(s.toNodeId);
      const haystack = `${s.code} ${s.name} ${s.cableType} ${s.status} ${s.notes || ''} ${fromN?.code ?? ''} ${fromN?.name ?? ''} ${toN?.code ?? ''} ${toN?.name ?? ''}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [segments, segmentFilter, normalizedQuery, nodeMap]);

  const filteredNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (nodeTypeFilter !== 'ALL' && n.type !== nodeTypeFilter) return false;
      if (!normalizedQuery) return true;
      const haystack = `${n.code} ${n.name} ${n.type} ${n.address || ''} ${n.description || ''} ${n.lat} ${n.lng}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [nodes, nodeTypeFilter, normalizedQuery]);

  const tailNodeId = useMemo(() => {
    let curr = routeOrigin || nodes[0]?.id || '';
    for (const id of routeChain) {
      const seg = segMap.get(id);
      if (!seg) continue;
      if (seg.fromNodeId === curr) curr = seg.toNodeId;
      else if (seg.toNodeId === curr) curr = seg.fromNodeId;
    }
    return curr;
  }, [routeOrigin, routeChain, segMap, nodes]);

  const nextOptions = useMemo(() => {
    const used = new Set(routeChain);
    return segments.filter(
      (s) => !used.has(s.id) && (s.fromNodeId === tailNodeId || s.toNodeId === tailNodeId)
    );
  }, [segments, routeChain, tailNodeId]);

  const routeChainTotalKm = useMemo(
    () =>
      Number(
        Array.from(new Set(routeChain))
          .reduce((acc, id) => acc + (segMap.get(id)?.lengthKm ?? 0), 0)
          .toFixed(3)
      ),
    [routeChain, segMap]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportMsg(null);
    setImporting(true);
    try {
      const parsed = await parseKmzOrKmlFile(file);
      const res = await onImportGeo({ points: parsed.points, lines: parsed.lines });
      setImportMsg(
        `Berhasil mengimpor ${parsed.fileName}: +${res.createdNodesCount} node dan +${res.createdSegmentsCount} segmen kabel.`
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Gagal membaca file KML/KMZ.');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const handleExportKml = () => {
    const kml = exportNetworkToKml(nodes, segments);
    const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tracer_fiber_cut_export.kml';
    a.click();
    URL.revokeObjectURL(url);
  };

  const openCreateRoute = () => {
    setEditingRouteId(null);
    setRouteCode('');
    setRouteName('');
    setRouteOrigin(nodes[0]?.id ?? '');
    setRouteChain([]);
    setRouteDesc('');
    setRouteError(null);
    setShowRouteForm(true);
  };

  const openEditRoute = (r: BackboneRoute) => {
    setEditingRouteId(r.id);
    setRouteCode(r.code);
    setRouteName(r.name);
    setRouteOrigin(r.originNodeId);
    setRouteChain([...r.segmentIds]);
    setRouteDesc(r.description);
    setRouteError(null);
    setShowRouteForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeRouteForm = () => {
    setShowRouteForm(false);
    setEditingRouteId(null);
    setRouteError(null);
  };

  const handleSubmitRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setRouteError(null);
    if (routeChain.length === 0) {
      setRouteError('Tambahkan minimal 1 segmen pada rantai jalur.');
      return;
    }
    setSavingRoute(true);
    try {
      const payload: RoutePayload = {
        code: routeCode.trim(),
        name: routeName.trim(),
        originNodeId: routeOrigin,
        destinationNodeId: tailNodeId,
        segmentIds: routeChain,
        description: routeDesc.trim(),
      };
      if (editingRouteId) {
        await onUpdateRoute(editingRouteId, payload);
      } else {
        await onCreateRoute(payload);
      }
      closeRouteForm();
      setRouteCode('');
      setRouteName('');
      setRouteChain([]);
      setRouteDesc('');
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : 'Gagal menyimpan rute.');
    } finally {
      setSavingRoute(false);
    }
  };

  const openEditSegment = (s: CableSegment) => {
    setEditingSegmentId(s.id);
    setSegDraft({
      code: s.code,
      name: s.name,
      fromNodeId: s.fromNodeId,
      toNodeId: s.toNodeId,
      snapEndpoints: true,
      cableType: s.cableType,
      installationType: s.installationType,
      cableCapacity: s.cableCapacity,
      status: s.status,
      slackKm: s.slackKm,
      notes: s.notes,
    });
    setSegCoresPerTube('');
    setSegEditError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmitSegmentEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSegmentId) return;
    setSegEditError(null);
    const parsedCap = Math.floor(Number(segDraft.cableCapacity));
    if (!Number.isFinite(parsedCap) || parsedCap < 2 || parsedCap > 288) {
      setSegEditError('Kapasitas core harus antara 2 sampai 288 core.');
      return;
    }
    if (!segDraft.fromNodeId || !segDraft.toNodeId || segDraft.fromNodeId === segDraft.toNodeId) {
      setSegEditError('Node Awal dan Node Akhir harus dipilih dan tidak boleh sama.');
      return;
    }
    setSavingSeg(true);
    try {
      const perTubeNum = segCoresPerTube ? Number(segCoresPerTube) : undefined;
      await onUpdateSegment(editingSegmentId, {
        ...segDraft,
        code: segDraft.code.trim().toUpperCase(),
        name: segDraft.name.trim(),
        cableCapacity: parsedCap,
        ...(perTubeNum ? { coresPerTube: perTubeNum, applyTubeLayout: true } : {}),
        slackKm: Math.max(0, Number(segDraft.slackKm) || 0),
        notes: segDraft.notes.trim(),
      });
      setEditingSegmentId(null);
    } catch (err) {
      setSegEditError(err instanceof Error ? err.message : 'Gagal memperbarui segmen.');
    } finally {
      setSavingSeg(false);
    }
  };

  const openEditNode = (n: NetworkNode) => {
    setEditingNodeId(n.id);
    setNodeDraft({
      code: n.code,
      name: n.name,
      type: n.type,
      lat: n.lat,
      lng: n.lng,
      address: n.address,
      description: n.description,
    });
    setNodeEditError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmitNodeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNodeId) return;
    setNodeEditError(null);
    setSavingNode(true);
    try {
      await onUpdateNode(editingNodeId, {
        ...nodeDraft,
        code: nodeDraft.code.trim().toUpperCase(),
        name: nodeDraft.name.trim(),
        lat: Number(nodeDraft.lat),
        lng: Number(nodeDraft.lng),
        address: nodeDraft.address.trim(),
        description: nodeDraft.description.trim(),
      });
      setEditingNodeId(null);
    } catch (err) {
      setNodeEditError(err instanceof Error ? err.message : 'Gagal memperbarui node.');
    } finally {
      setSavingNode(false);
    }
  };

  const totalUniqueKm = useMemo(
    () => Number(segments.reduce((acc, s) => acc + s.lengthKm, 0).toFixed(3)),
    [segments]
  );

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6">
      {/* Header & KMZ/KML Toolbar */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Segmen, Node &amp; Percabangan Backbone
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {nodes.length} titik node · {segments.length} segmen ({totalUniqueKm.toFixed(2)} KM total unik) ·{' '}
            {routes.length} rute berantai aktif
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".kml,.kmz"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'Memproses...' : 'Upload KMZ / KML'}
          </button>
          <button
            type="button"
            onClick={handleExportKml}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor KML
          </button>
          <button
            type="button"
            onClick={onStartAddNode}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5" />
            Tambah Node di Peta
          </button>
          <button
            type="button"
            onClick={onStartDrawSegment}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Gambar Segmen Baru
          </button>
        </div>
      </div>

      {importMsg && (
        <div className="px-4 py-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {importMsg}
        </div>
      )}
      {importError && (
        <div className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {importError}
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setSubTab('routes');
              setEditingSegmentId(null);
              setEditingNodeId(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'routes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Rute Berantai &amp; Percabangan ({routes.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('segments');
              closeRouteForm();
              setEditingNodeId(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'segments' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daftar Segmen ({segments.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('nodes');
              closeRouteForm();
              setEditingSegmentId(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'nodes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Titik Node ({nodes.length})
          </button>
        </div>

        {subTab === 'routes' && (
          <button
            type="button"
            onClick={() => (showRouteForm ? closeRouteForm() : openCreateRoute())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer"
          >
            <GitBranch className="w-3.5 h-3.5" />
            {showRouteForm ? 'Tutup Form Rute' : 'Konfigurasi Rute Baru'}
          </button>
        )}
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              subTab === 'routes'
                ? 'Cari kode rute, nama rute, atau segmen...'
                : subTab === 'segments'
                ? 'Cari kode/nama segmen, node asal/tujuan, atau tipe...'
                : 'Cari kode node, nama JB/ODC/DC, alamat, atau koordinat...'
            }
            className="w-full pl-9 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="p-1 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              aria-label="Hapus pencarian"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {subTab === 'nodes' && (
          <select
            value={nodeTypeFilter}
            onChange={(e) => setNodeTypeFilter(e.target.value as 'ALL' | NodeType)}
            className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-teal-600"
          >
            <option value="ALL">Semua Tipe Node</option>
            <option value="DC">DC</option>
            <option value="OLT">OLT</option>
            <option value="ODC">ODC</option>
            <option value="JB">JB</option>
            <option value="SHELTER">SHELTER</option>
            <option value="CABANG">CABANG</option>
          </select>
        )}

        {subTab === 'segments' && (
          <select
            value={segmentFilter}
            onChange={(e) =>
              setSegmentFilter(
                e.target.value as 'ALL' | 'Backbone' | 'Feeder' | 'Branch' | 'cut' | 'warning'
              )
            }
            className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-teal-600"
          >
            <option value="ALL">Semua Tipe &amp; Status</option>
            <option value="Backbone">Backbone</option>
            <option value="Feeder">Feeder</option>
            <option value="Branch">Branch</option>
            <option value="cut">Status: Putus</option>
            <option value="warning">Status: Redaman Tinggi</option>
          </select>
        )}

        <div className="text-[11px] text-slate-500 font-mono tabular-nums whitespace-nowrap">
          {subTab === 'routes'
            ? `${filteredRoutes.length}/${routes.length} rute`
            : subTab === 'segments'
            ? `${filteredSegments.length}/${segments.length} segmen`
            : `${filteredNodes.length}/${nodes.length} node`}
        </div>
      </div>

      {/* Routes Tab */}
      {subTab === 'routes' && (
        <div className="space-y-4">
          {showRouteForm && (
            <form
              onSubmit={handleSubmitRoute}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingRouteId
                    ? 'Edit Jalur Percabangan Multi-Segmen'
                    : 'Buat Jalur Percabangan Multi-Segmen (Tanpa Duplikasi Segmen)'}
                </h3>
                <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums">
                  Total: {routeChainTotalKm.toFixed(3)} KM
                </span>
              </div>

              {routeError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {routeError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Rute</label>
                  <input
                    type="text"
                    required
                    value={routeCode}
                    onChange={(e) => setRouteCode(e.target.value)}
                    placeholder="mis. RT-SELATAN-01"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Rute</label>
                  <input
                    type="text"
                    required
                    value={routeName}
                    onChange={(e) => setRouteName(e.target.value)}
                    placeholder="mis. DC Kuningan → ODC Senayan → Shelter Kebayoran"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Titik Asal (DC / OLT / ODC / JB)
                  </label>
                  <select
                    value={routeOrigin}
                    onChange={(e) => {
                      setRouteOrigin(e.target.value);
                      setRouteChain([]);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Keterangan (Opsional)
                  </label>
                  <input
                    type="text"
                    value={routeDesc}
                    onChange={(e) => setRouteDesc(e.target.value)}
                    placeholder="Catatan singkat rute backbone"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-medium text-slate-700">Urutan Segmen Aktif</span>
                    {routeChain.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRouteChain([])}
                        className="text-xs text-red-600 hover:underline cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    )}
                  </div>
                  {routeChain.length === 0 ? (
                    <p className="text-xs text-slate-500 p-3 border border-dashed border-slate-300 rounded-lg">
                      Klik segmen yang terhubung di kolom kanan untuk merangkai jalur.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {routeChain.map((id, i) => {
                        const s = segMap.get(id);
                        if (!s) return null;
                        return (
                          <div key={id} className="flex items-center justify-between px-3 py-2 text-xs">
                            <span>
                              <strong>{i + 1}.</strong> {s.code} · {s.name}
                            </span>
                            <span className="font-mono text-slate-600 tabular-nums">{s.lengthKm.toFixed(2)} KM</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {routeChain.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRouteChain(routeChain.slice(0, -1))}
                      className="mt-2 text-xs text-slate-600 hover:text-red-600 cursor-pointer"
                    >
                      Batalkan segmen terakhir
                    </button>
                  )}
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-2">
                    Cabang Tersedia dari {nodeMap.get(tailNodeId)?.code ?? '-'}
                  </div>
                  <div className="space-y-1.5">
                    {nextOptions.length === 0 && (
                      <p className="text-xs text-slate-500">Tidak ada segmen lanjutan dari titik ujung saat ini.</p>
                    )}
                    {nextOptions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setRouteChain([...routeChain, s.id])}
                        className="w-full flex items-center justify-between px-3 py-2 text-left text-xs bg-slate-50 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 rounded-lg cursor-pointer"
                      >
                        <span className="font-medium text-slate-800">
                          {s.code} · {s.name}
                        </span>
                        <span className="font-mono text-teal-700 tabular-nums">+{s.lengthKm.toFixed(2)} KM</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeRouteForm}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingRoute}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingRoute
                    ? 'Menyimpan...'
                    : editingRouteId
                    ? 'Simpan Perubahan Rute'
                    : 'Simpan Rute Backbone'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Kode</th>
                    <th className="px-4 py-3">Nama Rute &amp; Rangkaian Segmen</th>
                    <th className="px-4 py-3">Asal OTDR</th>
                    <th className="px-4 py-3 text-right">Panjang Berantai</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRoutes.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                        Tidak ada rute yang cocok dengan pencarian &ldquo;{searchQuery}&rdquo;.
                      </td>
                    </tr>
                  )}
                  {filteredRoutes.map((r) => {
                    const origin = nodeMap.get(r.originNodeId);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {r.code}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{r.name}</div>
                          <div className="text-xs font-mono text-slate-500 mt-0.5">
                            {r.segmentIds
                              .map((id) => {
                                const seg = segMap.get(id);
                                return seg ? `${seg.code} (${seg.lengthKm.toFixed(2)} KM)` : id;
                              })
                              .join(' + ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                          {origin ? `${origin.code} (${origin.type})` : r.originNodeId}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-teal-700 tabular-nums whitespace-nowrap">
                          {r.totalLengthKm.toFixed(3)} KM
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() => openEditRoute(r)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-teal-700 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (origin) onJumpToMap(origin.lat, origin.lng, r.id);
                            }}
                            className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                          >
                            Lihat di Peta
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRoute(r.id)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer align-middle"
                            title="Hapus rute"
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
        </div>
      )}

      {/* Segments Tab */}
      {subTab === 'segments' && (
        <div className="space-y-4">
          {editingSegmentId && (
            <form
              onSubmit={handleSubmitSegmentEdit}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Edit Data Segmen Kabel</h3>
                <button
                  type="button"
                  onClick={() => setEditingSegmentId(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Tutup
                </button>
              </div>

              {segEditError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {segEditError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Segmen</label>
                  <input
                    required
                    value={segDraft.code}
                    onChange={(e) => setSegDraft({ ...segDraft, code: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Segmen</label>
                  <input
                    required
                    value={segDraft.name}
                    onChange={(e) => setSegDraft({ ...segDraft, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Titik Node Awal (Dari)</label>
                  <select
                    value={segDraft.fromNodeId}
                    onChange={(e) => setSegDraft({ ...segDraft, fromNodeId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Titik Node Akhir (Ke)</label>
                  <select
                    value={segDraft.toNodeId}
                    onChange={(e) => setSegDraft({ ...segDraft, toNodeId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-4">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={segDraft.snapEndpoints}
                      onChange={(e) => setSegDraft({ ...segDraft, snapEndpoints: e.target.checked })}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Tarik otomatis ujung garis kabel agar masuk tepat ke titik koordinat node awal &amp; akhir
                  </label>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tipe Kabel</label>
                  <select
                    value={segDraft.cableType}
                    onChange={(e) =>
                      setSegDraft({ ...segDraft, cableType: e.target.value as CableSegment['cableType'] })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Feeder">Feeder</option>
                    <option value="Backbone">Backbone</option>
                    <option value="Branch">Branch</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Instalasi</label>
                  <select
                    value={segDraft.installationType}
                    onChange={(e) =>
                      setSegDraft({
                        ...segDraft,
                        installationType: e.target.value as CableSegment['installationType'],
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Aerial">Aerial</option>
                    <option value="Underground">Underground</option>
                    <option value="Duct">Duct</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={segDraft.status}
                    onChange={(e) => setSegDraft({ ...segDraft, status: e.target.value as SegmentStatus })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="active">Aktif (Normal)</option>
                    <option value="warning">Redaman Tinggi</option>
                    <option value="cut">Putus (Cut)</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Slack Kabel (KM)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={segDraft.slackKm}
                    onChange={(e) => setSegDraft({ ...segDraft, slackKm: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kapasitas Core</label>
                  <input
                    type="number"
                    min="2"
                    max="288"
                    list="core-capacity-presets"
                    required
                    value={segDraft.cableCapacity}
                    onChange={(e) => setSegDraft({ ...segDraft, cableCapacity: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                  <datalist id="core-capacity-presets">
                    {[6, 12, 24, 36, 48, 72, 96, 144, 288].map((cap) => (
                      <option key={cap} value={cap} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Susunan Tube (Core/Tube)</label>
                  <select
                    value={segCoresPerTube}
                    onChange={(e) => setSegCoresPerTube(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Biarkan tube saat ini</option>
                    <option value="2">2 Core / Tube (Atur ulang)</option>
                    <option value="4">4 Core / Tube (Atur ulang)</option>
                    <option value="6">6 Core / Tube (Atur ulang)</option>
                    <option value="8">8 Core / Tube (Atur ulang)</option>
                    <option value="12">12 Core / Tube TIA-598-D</option>
                  </select>
                </div>
                <div className="md:col-span-2 flex items-end pb-1.5">
                  <p className="text-xs text-slate-500">
                    {segCoresPerTube
                      ? `Preview: ${segDraft.cableCapacity || 0} Core → ${Math.ceil(
                          (Number(segDraft.cableCapacity) || 0) / Number(segCoresPerTube)
                        )} Tube × ${segCoresPerTube} Core (data sirkuit tetap aman).`
                      : `Kapasitas naik menambah core spare; kapasitas turun memangkas core di atas angka baru.`}
                  </p>
                </div>
                <div className="md:col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Catatan</label>
                  <input
                    value={segDraft.notes}
                    onChange={(e) => setSegDraft({ ...segDraft, notes: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSegmentId(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingSeg}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingSeg ? 'Menyimpan...' : 'Simpan Perubahan Segmen'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Kode</th>
                    <th className="px-4 py-3">Segmen Kabel</th>
                    <th className="px-4 py-3">Dari → Ke</th>
                    <th className="px-4 py-3">Tipe · Core</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Panjang (KM)</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSegments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                        Tidak ada segmen yang cocok dengan pencarian / filter saat ini.
                      </td>
                    </tr>
                  )}
                  {filteredSegments.map((s) => {
                    const fromN = nodeMap.get(s.fromNodeId);
                    const toN = nodeMap.get(s.toNodeId);
                    const statusLabel =
                      s.status === 'cut'
                        ? 'Putus'
                        : s.status === 'warning'
                        ? 'Redaman Tinggi'
                        : s.status === 'maintenance'
                        ? 'Maintenance'
                        : 'Aktif';
                    const statusColor =
                      s.status === 'cut'
                        ? 'text-red-700 font-semibold'
                        : s.status === 'warning'
                        ? 'text-amber-700 font-medium'
                        : 'text-emerald-700';
                    return (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {s.code}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          <div className="text-xs text-slate-500">
                            {s.points.length} titik koordinat · slack {s.slackKm.toFixed(2)} KM
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {fromN?.code ?? s.fromNodeId} → {toN?.code ?? s.toNodeId}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {s.cableType} · {s.cableCapacity}C · {s.installationType}
                        </td>
                        <td className={`px-4 py-3 text-xs whitespace-nowrap ${statusColor}`}>{statusLabel}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {s.lengthKm.toFixed(3)}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() => openEditSegment(s)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-teal-700 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          {onEditSegmentPath && (
                            <button
                              type="button"
                              onClick={() => onEditSegmentPath(s)}
                              className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                            >
                              Geser Jalur
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const mid = s.points[Math.floor(s.points.length / 2)];
                              if (mid) onJumpToMap(mid.lat, mid.lng);
                            }}
                            className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                          >
                            Peta
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSegment(s.id)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer align-middle"
                            title="Hapus segmen"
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
        </div>
      )}

      {/* Nodes Tab */}
      {subTab === 'nodes' && (
        <div className="space-y-4">
          {editingNodeId && (
            <form
              onSubmit={handleSubmitNodeEdit}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Edit Titik Node</h3>
                <button
                  type="button"
                  onClick={() => setEditingNodeId(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Tutup
                </button>
              </div>

              {nodeEditError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {nodeEditError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Kode Node</label>
                  <input
                    required
                    value={nodeDraft.code}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, code: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nama Node</label>
                  <input
                    required
                    value={nodeDraft.name}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tipe</label>
                  <select
                    value={nodeDraft.type}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, type: e.target.value as NodeType })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="DC">DC</option>
                    <option value="OLT">OLT</option>
                    <option value="ODC">ODC</option>
                    <option value="JB">JB</option>
                    <option value="SHELTER">SHELTER</option>
                    <option value="CABANG">CABANG</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={nodeDraft.lat}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, lat: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={nodeDraft.lng}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, lng: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alamat</label>
                  <input
                    value={nodeDraft.address}
                    onChange={(e) => setNodeDraft({ ...nodeDraft, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingNodeId(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingNode}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingNode ? 'Menyimpan...' : 'Simpan Perubahan Node'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Kode</th>
                    <th className="px-4 py-3">Nama Node &amp; Alamat</th>
                    <th className="px-4 py-3">Tipe</th>
                    <th className="px-4 py-3">Koordinat GPS</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredNodes.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-500">
                        Tidak ada titik node yang cocok dengan pencarian / filter saat ini.
                      </td>
                    </tr>
                  )}
                  {filteredNodes.map((n) => (
                    <tr key={n.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {n.code}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{n.name}</div>
                        <div className="text-xs text-slate-500">{n.address || n.description || '-'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-700 whitespace-nowrap">{n.type}</td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {n.lat.toFixed(6)}, {n.lng.toFixed(6)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-3">
                        {onOpenNodeDetail && (
                          <button
                            type="button"
                            onClick={() => onOpenNodeDetail(n)}
                            className="text-xs font-semibold text-slate-800 hover:text-teal-700 cursor-pointer"
                          >
                            {n.type === 'DC' ? 'OTB DC' : 'Sambungan'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditNode(n)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-teal-700 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpToMap(n.lat, n.lng)}
                          className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                        >
                          Fokus Peta
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteNode(n.id)}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer align-middle"
                          title="Hapus node"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
