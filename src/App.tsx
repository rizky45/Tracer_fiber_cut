import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cable,
  Check,
  MapPin,
  Pencil,
  Plus,
  Search,
  Undo2,
  Upload,
  X,
  LogOut,
  Layers,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { BackupDriveGmailPanel } from './components/BackupDriveGmailPanel.tsx';
import { BlueprintsHubPanel } from './components/BlueprintsHubPanel.tsx';
import { CoresAnalyticsPanel } from './components/CoresAnalyticsPanel.tsx';
import { FiberMap, type MapMode, type TileLayerStyle } from './components/FiberMap.tsx';
import { NetworkManagerPanel } from './components/NetworkManagerPanel.tsx';
import { NodeDetailModal } from './components/NodeDetailModal.tsx';
import { QuickEditEntityModal, type QuickEditTarget } from './components/QuickEditEntityModal.tsx';
import { ReportsTelegramPanel } from './components/ReportsTelegramPanel.tsx';
import { TracerSidebar, type TracerChainMode } from './components/TracerSidebar.tsx';
import { UsersPanel } from './components/UsersPanel.tsx';
import { apiRequest, setAuthToken } from './lib/api.ts';
import { calculatePolylineLengthKm, resolveChainPlanFromOrigin } from './lib/geo.ts';
import { parseKmzOrKmlFile } from './lib/kmzParser.ts';
import type {
  AuthStateResponse,
  BackboneRoute,
  BootstrapData,
  CableSegment,
  CoreSplice,
  CoreStatus,
  DcOtb,
  FiberCore,
  FiberCutEvent,
  IncidentStatus,
  LatLngPoint,
  NetworkNode,
  NodeType,
  SpliceStatus,
  TelegramConfigPublic,
  TraceDirection,
  TraceResult,
} from './types.ts';

type AppView = 'map' | 'trace' | 'network' | 'cores' | 'reports' | 'backup' | 'users' | 'blueprints';

export default function App() {
  const [authState, setAuthState] = useState<AuthStateResponse | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [view, setView] = useState<AppView>('map');

  // Core operational state from Express API
  const [nodes, setNodes] = useState<NetworkNode[]>([]);
  const [segments, setSegments] = useState<CableSegment[]>([]);
  const [routes, setRoutes] = useState<BackboneRoute[]>([]);
  const [cores, setCores] = useState<FiberCore[]>([]);
  const [splices, setSplices] = useState<CoreSplice[]>([]);
  const [otbs, setOtbs] = useState<DcOtb[]>([]);
  const [activeNodeDetailId, setActiveNodeDetailId] = useState<string | null>(null);
  const [quickEditTarget, setQuickEditTarget] = useState<QuickEditTarget | null>(null);
  const [mapSearchQuery, setMapSearchQuery] = useState('');
  const [mapSearchOpen, setMapSearchOpen] = useState(false);
  const [incidents, setIncidents] = useState<FiberCutEvent[]>([]);
  const [telegram, setTelegram] = useState<TelegramConfigPublic>({
    configured: false,
    chatIdMasked: '',
    botTokenSet: false,
    autoAlertOnCut: true,
    autoAlertOnResolve: true,
    lastSentAt: null,
  });
  const [loadingData, setLoadingData] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Map & OTDR Tracer state
  const [traceChainMode, setTraceChainMode] = useState<TracerChainMode>('preset');
  const [originNodeId, setOriginNodeId] = useState('');
  const [targetNodeId, setTargetNodeId] = useState('');
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [traceDirection, setTraceDirection] = useState<TraceDirection>('forward');
  const [customSegmentIds, setCustomSegmentIds] = useState<string[]>([]);
  const [otdrDistanceKm, setOtdrDistanceKm] = useState('8.65');
  const [traceResult, setTraceResult] = useState<TraceResult | null>(null);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [tracing, setTracing] = useState(false);
  const [tileLayerStyle, setTileLayerStyle] = useState<TileLayerStyle>('osm');
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom?: number; key: number } | null>(
    null
  );

  // Manual Drawing / Edit Path / Add Node on Map state
  const [mapMode, setMapMode] = useState<MapMode>('view');
  const [draftPoints, setDraftPoints] = useState<LatLngPoint[]>([]);
  const [draftNodePoint, setDraftNodePoint] = useState<LatLngPoint | null>(null);
  const [editingSegment, setEditingSegment] = useState<CableSegment | null>(null);
  const [editFromNodeId, setEditFromNodeId] = useState<string>('');
  const [editToNodeId, setEditToNodeId] = useState<string>('');
  const [draftHistory, setDraftHistory] = useState<LatLngPoint[][]>([]);
  const [savingPath, setSavingPath] = useState(false);
  const [segCode, setSegCode] = useState('');
  const [segName, setSegName] = useState('');
  const [segFrom, setSegFrom] = useState('');
  const [segTo, setSegTo] = useState('');
  const [segCap, setSegCap] = useState('24');
  const [segType, setSegType] = useState<CableSegment['cableType']>('Backbone');
  const [segSlack, setSegSlack] = useState('0.05');

  const [nodeCode, setNodeCode] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [nodeType, setNodeType] = useState<NodeType>('JB');
  const [nodeAddress, setNodeAddress] = useState('');

  const quickUploadRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoadingData(true);
    try {
      const data = await apiRequest<BootstrapData>('/api/bootstrap');
      setNodes(data.nodes);
      setSegments(data.segments);
      setRoutes(data.routes);
      setCores(data.cores);
      setSplices(data.splices ?? []);
      setOtbs(data.otbs ?? []);
      setIncidents(data.incidents);
      setTelegram(data.telegram);
      if (data.nodes.length > 0 && !originNodeId) {
        setOriginNodeId(data.nodes[0].id);
      }
      if (data.routes.length > 0 && !selectedRouteId) {
        setSelectedRouteId(data.routes[0].id);
        setOriginNodeId(data.routes[0].originNodeId);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Gagal memuat data GIS.');
    } finally {
      setLoadingData(false);
    }
  }, [originNodeId, selectedRouteId, showToast]);

  const checkAuthStatus = useCallback(() => {
    setLoadingAuth(true);
    setAuthError(null);
    apiRequest<AuthStateResponse>('/api/auth/status')
      .then((res) => setAuthState(res))
      .catch((err) => {
        setAuthState(null);
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Tidak dapat terhubung ke server API backend (/api).'
        );
      })
      .finally(() => setLoadingAuth(false));
  }, []);

  // Check initial auth state on mount
  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (authState?.authenticated) {
      void loadBootstrap();
    }
  }, [authState?.authenticated]);

  const rawSelectedSegmentIds = useMemo(() => {
    if (selectedRouteId) {
      return routes.find((r) => r.id === selectedRouteId)?.segmentIds ?? [];
    }
    return customSegmentIds;
  }, [selectedRouteId, routes, customSegmentIds]);

  const activeChainSegmentIds = useMemo(() => {
    if (!originNodeId || rawSelectedSegmentIds.length === 0) return rawSelectedSegmentIds;
    const plan = resolveChainPlanFromOrigin({
      originNodeId,
      segmentIds: rawSelectedSegmentIds,
      segments,
      direction: traceDirection,
    });
    return plan.isOriginOnRoute ? plan.activeSegmentIds : rawSelectedSegmentIds;
  }, [originNodeId, rawSelectedSegmentIds, segments, traceDirection]);

  const totalUniqueKm = useMemo(
    () => segments.reduce((sum, s) => sum + Number(s.lengthKm || 0), 0),
    [segments]
  );

  const mapSearchMatches = useMemo(() => {
    const q = mapSearchQuery.trim().toLowerCase();
    if (!q) return { nodes: [] as NetworkNode[], segments: [] as CableSegment[] };
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const matchedNodes = nodes
      .filter((n) =>
        `${n.code} ${n.name} ${n.type} ${n.address || ''} ${n.description || ''}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 6);
    const matchedSegments = segments
      .filter((s) => {
        const fn = nodeMap.get(s.fromNodeId);
        const tn = nodeMap.get(s.toNodeId);
        return `${s.code} ${s.name} ${s.cableType} ${fn?.code ?? ''} ${fn?.name ?? ''} ${tn?.code ?? ''} ${tn?.name ?? ''}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 6);
    return { nodes: matchedNodes, segments: matchedSegments };
  }, [mapSearchQuery, nodes, segments]);

  const handleFocusCoords = useCallback((lat: number, lng: number, zoom = 15) => {
    setFocusTarget({ lat, lng, zoom, key: Date.now() });
  }, []);

  const handleRunTrace = async () => {
    setTraceError(null);
    setTracing(true);
    try {
      const result = await apiRequest<TraceResult>('/api/trace-cut', {
        method: 'POST',
        body: JSON.stringify({
          originNodeId,
          routeId: selectedRouteId || null,
          segmentIds: selectedRouteId ? undefined : customSegmentIds,
          direction: traceChainMode === 'auto' ? 'forward' : traceDirection,
          otdrDistanceKm: Number(otdrDistanceKm),
        }),
      });
      setTraceResult(result);
      handleFocusCoords(result.lat, result.lng, 15);
    } catch (err) {
      setTraceError(err instanceof Error ? err.message : 'Gagal melacak titik putus.');
    } finally {
      setTracing(false);
    }
  };

  const handleCreateTicket = async (payload: {
    affectedCores: string;
    technicianName: string;
    rootCause: string;
    sendTelegram: boolean;
  }) => {
    if (!traceResult) return;
    try {
      const res = await apiRequest<{ incident: FiberCutEvent; telegramError?: string }>(
        '/api/incidents',
        {
          method: 'POST',
          body: JSON.stringify({
            originNodeId: traceResult.originNodeId,
            routeId: traceResult.routeId,
            direction: traceResult.direction,
            segmentIdsChecked: traceResult.segmentsBreakdown.map((b) => b.segmentId),
            otdrDistanceKm: traceResult.otdrDistanceKm,
            ...payload,
          }),
        }
      );
      await loadBootstrap();
      if (payload.sendTelegram && res.telegramError) {
        showToast('err', `Tiket ${res.incident.ticketCode} tersimpan, namun Telegram gagal: ${res.telegramError}`);
      } else {
        showToast('ok', `Tiket ${res.incident.ticketCode} dicatat ke rekap pemeliharaan.`);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Gagal membuat tiket.');
    }
  };

  const handleMapClick = (pt: LatLngPoint) => {
    if (mapMode === 'draw_segment') {
      setDraftPoints((prev) => [...prev, pt]);
    } else if (mapMode === 'add_node') {
      setDraftNodePoint(pt);
    }
  };

  const draftLengthKm = useMemo(() => calculatePolylineLengthKm(draftPoints), [draftPoints]);

  const startEditSegmentPath = useCallback(
    (seg: CableSegment) => {
      if (seg.points.length < 2) {
        showToast('err', 'Segmen ini belum memiliki cukup titik koordinat untuk diedit.');
        return;
      }
      setView('map');
      setMapMode('edit_segment');
      setEditingSegment(seg);
      setEditFromNodeId(seg.fromNodeId);
      setEditToNodeId(seg.toNodeId);
      setDraftPoints(seg.points.map((p) => ({ lat: p.lat, lng: p.lng })));
      setDraftHistory([]);
      setDraftNodePoint(null);
      const mid = seg.points[Math.floor(seg.points.length / 2)];
      if (mid) handleFocusCoords(mid.lat, mid.lng, 14);
    },
    [handleFocusCoords, showToast]
  );

  const handleUpdateDraftPoint = useCallback(
    (index: number, pt: LatLngPoint, snappedNode?: NetworkNode) => {
      setDraftPoints((prev) => {
        setDraftHistory((h) => [...h.slice(-24), prev]);
        const next = [...prev];
        if (index >= 0 && index < next.length) next[index] = pt;
        if (snappedNode) {
          if (index === 0) {
            setEditFromNodeId(snappedNode.id);
          } else if (index === prev.length - 1) {
            setEditToNodeId(snappedNode.id);
          }
          showToast('ok', `Ujung kabel masuk otomatis ke node ${snappedNode.code}.`);
        }
        return next;
      });
    },
    [showToast]
  );

  const handleSnapDraftEndpointsToNodes = useCallback(() => {
    const fromN = nodes.find((n) => n.id === editFromNodeId);
    const toN = nodes.find((n) => n.id === editToNodeId);
    if (!fromN || !toN) return;
    setDraftPoints((prev) => {
      if (prev.length < 2) return prev;
      setDraftHistory((h) => [...h.slice(-24), prev]);
      const next = [...prev];
      next[0] = { lat: fromN.lat, lng: fromN.lng };
      next[next.length - 1] = { lat: toN.lat, lng: toN.lng };
      return next;
    });
    showToast('ok', `Ujung jalur ditarik ke ${fromN.code} dan ${toN.code}.`);
  }, [nodes, editFromNodeId, editToNodeId, showToast]);

  const handleInsertDraftPoint = useCallback((afterIndex: number, pt: LatLngPoint) => {
    setDraftPoints((prev) => {
      setDraftHistory((h) => [...h.slice(-24), prev]);
      const next = [...prev];
      next.splice(afterIndex + 1, 0, pt);
      return next;
    });
  }, []);

  const handleDeleteDraftPoint = useCallback((index: number) => {
    setDraftPoints((prev) => {
      if (prev.length <= 2) return prev;
      setDraftHistory((h) => [...h.slice(-24), prev]);
      return prev.filter((_, i) => i !== index);
    });
  }, []);

  const handleUndoDraft = useCallback(() => {
    setDraftHistory((h) => {
      if (h.length === 0) return h;
      const last = h[h.length - 1];
      setDraftPoints(last);
      return h.slice(0, -1);
    });
  }, []);

  const cancelEditSegmentPath = useCallback(() => {
    setMapMode('view');
    setEditingSegment(null);
    setEditFromNodeId('');
    setEditToNodeId('');
    setDraftPoints([]);
    setDraftHistory([]);
  }, []);

  const handleSaveEditedPath = async () => {
    if (!editingSegment) return;
    if (draftPoints.length < 2) {
      showToast('err', 'Jalur kabel minimal harus memiliki 2 titik koordinat.');
      return;
    }
    if (!editFromNodeId || !editToNodeId || editFromNodeId === editToNodeId) {
      showToast('err', 'Node awal dan node akhir harus valid dan tidak boleh sama.');
      return;
    }
    setSavingPath(true);
    try {
      const updated = await apiRequest<{ lengthKm?: number; pointsCount?: number }>(
        `/api/segments/${editingSegment.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            fromNodeId: editFromNodeId,
            toNodeId: editToNodeId,
            points: draftPoints,
            snapEndpoints: true,
          }),
        }
      );
      await loadBootstrap();
      const totalKm =
        updated?.lengthKm !== undefined
          ? Number(updated.lengthKm)
          : draftLengthKm + Number(editingSegment.slackKm || 0);
      showToast(
        'ok',
        `Jalur ${editingSegment.code} disimpan & ujung terpasang ke node (${draftPoints.length} titik · ${totalKm.toFixed(3)} KM).`
      );
      cancelEditSegmentPath();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Gagal menyimpan pergeseran jalur.');
    } finally {
      setSavingPath(false);
    }
  };

  const handleSplitSegmentAtNode = useCallback(
    async (seg: CableSegment, node: NetworkNode) => {
      try {
        const res = await apiRequest<{
          firstSegment: { code: string };
          secondSegment: { code: string };
        }>(`/api/segments/${seg.id}/split`, {
          method: 'POST',
          body: JSON.stringify({ nodeId: node.id }),
        });
        await loadBootstrap();
        showToast(
          'ok',
          `Segmen ${seg.code} dipecah mengikuti garis asli & dimasukkan ke ${node.code} (${res.firstSegment.code} & ${res.secondSegment.code}). Luruskan koneksinya di Data Sambungan Core.`
        );
      } catch (err) {
        showToast('err', err instanceof Error ? err.message : 'Gagal memecah segmen kabel.');
        throw err;
      }
    },
    [loadBootstrap, showToast]
  );

  const handleSaveManualSegment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (draftPoints.length < 2) {
      showToast('err', 'Klik minimal 2 titik pada peta untuk membentuk garis segmen.');
      return;
    }
    try {
      await apiRequest('/api/segments', {
        method: 'POST',
        body: JSON.stringify({
          code: segCode.trim(),
          name: segName.trim(),
          fromNodeId: segFrom,
          toNodeId: segTo,
          points: draftPoints,
          cableCapacity: Number(segCap),
          cableType: segType,
          slackKm: Number(segSlack || 0),
        }),
      });
      showToast('ok', `Segmen ${segCode.toUpperCase()} berhasil disimpan.`);
      setMapMode('view');
      setDraftPoints([]);
      setSegCode('');
      setSegName('');
      await loadBootstrap();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Gagal menyimpan segmen.');
    }
  };

  const handleSaveManualNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftNodePoint) {
      showToast('err', 'Klik lokasi di peta untuk menentukan koordinat node.');
      return;
    }
    try {
      await apiRequest('/api/nodes', {
        method: 'POST',
        body: JSON.stringify({
          code: nodeCode.trim(),
          name: nodeName.trim(),
          type: nodeType,
          lat: draftNodePoint.lat,
          lng: draftNodePoint.lng,
          address: nodeAddress.trim(),
          canBeOtdrOrigin: true,
        }),
      });
      showToast('ok', `Node ${nodeCode.toUpperCase()} berhasil ditambahkan.`);
      setMapMode('view');
      setDraftNodePoint(null);
      setNodeCode('');
      setNodeName('');
      setNodeAddress('');
      await loadBootstrap();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Gagal menyimpan node.');
    }
  };

  const handleQuickKmzUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseKmzOrKmlFile(file);
      const res = await apiRequest<{ createdNodesCount: number; createdSegmentsCount: number }>(
        '/api/import-geo',
        {
          method: 'POST',
          body: JSON.stringify({ points: parsed.points, lines: parsed.lines }),
        }
      );
      await loadBootstrap();
      showToast(
        'ok',
        `Impor ${parsed.fileName}: +${res.createdNodesCount} node, +${res.createdSegmentsCount} segmen.`
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Gagal impor KML/KMZ.');
    } finally {
      e.target.value = '';
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore if session already expired
    }
    setAuthToken(null);
    setAuthState((prev) =>
      prev ? { ...prev, authenticated: false, username: null, fullName: null, role: null } : null
    );
    setView('map');
    setTraceResult(null);
  };

  if (loadingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Memuat tracer_fiber_cut...
      </div>
    );
  }

  if (authError || !authState) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Server Backend Tidak Merespons</h1>
            <p className="text-sm text-slate-600 mt-1">
              Data akun dan jaringan Anda tetap aman di database MySQL. Aplikasi gagal menghubungi API backend.
            </p>
          </div>
          <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs font-mono text-red-700 break-words">
            {authError || 'Koneksi ke /api/auth/status gagal.'}
          </div>
          <p className="text-xs text-slate-500">
            Di Raspberry Pi, periksa status layanan dengan{' '}
            <code className="font-mono text-slate-700">pm2 status</code> dan{' '}
            <code className="font-mono text-slate-700">pm2 logs tracer-fiber</code>.
          </p>
          <button
            type="button"
            onClick={checkAuthStatus}
            className="w-full px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
          >
            Coba Sambungkan Ulang
          </button>
        </div>
      </div>
    );
  }

  // Rule: Admin/Teknis login sebagai autentifikasi pertama
  if (!authState.authenticated) {
    return (
      <AuthGate
        authState={authState}
        onAuthenticated={(session) => {
          setAuthState({
            ...authState,
            requiresSetup: false,
            authenticated: true,
            username: session.username,
            fullName: session.fullName,
            role: session.role,
          });
          setView('map');
        }}
      />
    );
  }

  const isAdmin = authState.role === 'admin';

  // Hide Pengguna & Blueprint RPi3 strictly for Teknis accounts
  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'map', label: 'Peta GIS' },
    { id: 'trace', label: 'Lacak Fiber Cut' },
    { id: 'network', label: 'Segmen & Rute' },
    { id: 'cores', label: 'Analitik Core' },
    { id: 'reports', label: 'Rekap Harian' },
    ...(isAdmin
      ? ([
          { id: 'backup', label: 'Backup Drive' },
          { id: 'users', label: 'Pengguna' },
          { id: 'blueprints', label: 'Blueprint RPi3' },
        ] as const)
      : []),
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="h-14 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-8 shrink-0 z-30">
        <a
          href="#map"
          onClick={(e) => {
            e.preventDefault();
            setView('map');
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          tracer_fiber_cut
        </a>

        <nav className="flex items-center gap-6 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
                view === item.id
                  ? 'border-teal-700 text-slate-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            title={`${authState.fullName || authState.username} (${isAdmin ? 'Admin' : 'Teknis'})`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar
          </button>
        </div>
      </header>

      {/* Subtle Toast Banner */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-[1200] px-4 py-2.5 rounded-lg border text-sm font-medium shadow-lg ${
            toast.type === 'ok'
              ? 'bg-slate-900 text-white border-slate-800'
              : 'bg-red-600 text-white border-red-700'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col min-h-0">
        {(view === 'map' || view === 'trace') && (
          <div className="flex-1 flex flex-col lg:flex-row h-[calc(100vh-3.5rem)] overflow-hidden">
            {view === 'trace' && (
              <TracerSidebar
                nodes={nodes}
                segments={segments}
                routes={routes}
                splices={splices}
                chainMode={traceChainMode}
                onChangeChainMode={setTraceChainMode}
                originNodeId={originNodeId}
                onChangeOriginNode={setOriginNodeId}
                targetNodeId={targetNodeId}
                onChangeTargetNode={setTargetNodeId}
                selectedRouteId={selectedRouteId}
                onChangeRouteId={setSelectedRouteId}
                traceDirection={traceDirection}
                onChangeTraceDirection={setTraceDirection}
                customSegmentIds={customSegmentIds}
                onChangeCustomSegmentIds={setCustomSegmentIds}
                otdrDistanceKm={otdrDistanceKm}
                onChangeOtdrDistance={setOtdrDistanceKm}
                traceResult={traceResult}
                traceError={traceError}
                tracing={tracing}
                onRunTrace={handleRunTrace}
                onCreateTicket={handleCreateTicket}
                telegramConfigured={telegram.configured}
                onFocusCoords={handleFocusCoords}
              />
            )}

            <div className="relative flex-1 min-h-[420px]">
              {/* Map Workspace Toolbar */}
              <div className="absolute top-3 left-3 right-3 z-[500] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setMapMode(mapMode === 'draw_segment' ? 'view' : 'draw_segment');
                      setDraftPoints([]);
                      setDraftNodePoint(null);
                      if (!segFrom && nodes[0]) setSegFrom(nodes[0].id);
                      if (!segTo && nodes[1]) setSegTo(nodes[1].id);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border shadow-sm whitespace-nowrap cursor-pointer ${
                      mapMode === 'draw_segment'
                        ? 'bg-teal-700 text-white border-teal-800'
                        : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Gambar Segmen
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMapMode(mapMode === 'add_node' ? 'view' : 'add_node');
                      setDraftPoints([]);
                      setDraftNodePoint(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border shadow-sm whitespace-nowrap cursor-pointer ${
                      mapMode === 'add_node'
                        ? 'bg-teal-700 text-white border-teal-800'
                        : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Tambah Node
                  </button>

                  <input
                    ref={quickUploadRef}
                    type="file"
                    accept=".kml,.kmz"
                    className="hidden"
                    onChange={handleQuickKmzUpload}
                  />
                  <button
                    type="button"
                    onClick={() => quickUploadRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white text-slate-800 border border-slate-200 hover:bg-slate-50 rounded-lg shadow-sm whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload KMZ/KML
                  </button>

                  {/* Map Search Box (Cari Node / Segmen & Ganti Nama) */}
                  <div className="relative w-56 sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={mapSearchQuery}
                      onFocus={() => setMapSearchOpen(true)}
                      onBlur={() => {
                        setTimeout(() => setMapSearchOpen(false), 180);
                      }}
                      onChange={(e) => {
                        setMapSearchQuery(e.target.value);
                        setMapSearchOpen(true);
                      }}
                      placeholder="Cari node / segmen di peta..."
                      className="w-full pl-8 pr-7 py-1.5 text-xs bg-white/95 border border-slate-200 rounded-lg shadow-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
                    />
                    {mapSearchQuery && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setMapSearchQuery('');
                          setMapSearchOpen(false);
                        }}
                        className="p-0.5 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                        aria-label="Hapus pencarian peta"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}

                    {mapSearchOpen && mapSearchQuery.trim() !== '' && (
                      <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-80 overflow-y-auto z-[700]">
                        {mapSearchMatches.nodes.length === 0 && mapSearchMatches.segments.length === 0 ? (
                          <div className="px-3 py-4 text-center text-xs text-slate-500">
                            Tidak ditemukan &ldquo;{mapSearchQuery}&rdquo;.
                          </div>
                        ) : (
                          <>
                            {mapSearchMatches.nodes.length > 0 && (
                              <div>
                                <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                  Titik Node ({mapSearchMatches.nodes.length})
                                </div>
                                {mapSearchMatches.nodes.map((n) => (
                                  <div
                                    key={n.id}
                                    className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 last:border-b-0 hover:bg-teal-50/60"
                                  >
                                    <button
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => {
                                        handleFocusCoords(n.lat, n.lng, 16);
                                        setMapSearchOpen(false);
                                      }}
                                      className="flex items-start gap-2 min-w-0 flex-1 text-left cursor-pointer"
                                    >
                                      <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold text-slate-900 truncate">
                                          {n.name}
                                        </div>
                                        <div className="text-[10px] font-mono text-slate-500 truncate">
                                          {n.code} · {n.type}
                                        </div>
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => {
                                        handleFocusCoords(n.lat, n.lng, 16);
                                        setQuickEditTarget({ kind: 'node', node: n });
                                        setMapSearchOpen(false);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md shrink-0 cursor-pointer"
                                      title="Edit / Ganti nama node"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Edit
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            {mapSearchMatches.segments.length > 0 && (
                              <div>
                                <div className="px-3 py-1.5 bg-slate-50 border-y border-slate-100 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                  Segmen Kabel ({mapSearchMatches.segments.length})
                                </div>
                                {mapSearchMatches.segments.map((s) => {
                                  const mid = s.points[Math.floor(s.points.length / 2)] ?? s.points[0];
                                  return (
                                    <div
                                      key={s.id}
                                      className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 last:border-b-0 hover:bg-sky-50/60"
                                    >
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => {
                                          if (mid) handleFocusCoords(mid.lat, mid.lng, 15);
                                          setMapSearchOpen(false);
                                        }}
                                        className="flex items-start gap-2 min-w-0 flex-1 text-left cursor-pointer"
                                      >
                                        <Cable className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
                                        <div className="min-w-0">
                                          <div className="text-xs font-semibold text-slate-900 truncate">
                                            {s.name}
                                          </div>
                                          <div className="text-[10px] font-mono text-slate-500 truncate">
                                            {s.code} · {s.lengthKm.toFixed(2)} KM
                                          </div>
                                        </div>
                                      </button>
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={() => {
                                          if (mid) handleFocusCoords(mid.lat, mid.lng, 15);
                                          setQuickEditTarget({ kind: 'segment', segment: s });
                                          setMapSearchOpen(false);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md shrink-0 cursor-pointer"
                                        title="Edit / Ganti nama segmen"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        Edit
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="pointer-events-auto inline-flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-lg shadow-sm">
                  <button
                    type="button"
                    onClick={() => setTileLayerStyle('osm')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      tileLayerStyle === 'osm' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3 h-3" /> OSM
                  </button>
                  <button
                    type="button"
                    onClick={() => setTileLayerStyle('satellite')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      tileLayerStyle === 'satellite' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Satelit
                  </button>
                  <button
                    type="button"
                    onClick={() => setTileLayerStyle('light')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      tileLayerStyle === 'light' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Bersih
                  </button>
                </div>
              </div>

              {/* Manual Draw Segment Floating Form */}
              {mapMode === 'draw_segment' && (
                <form
                  onSubmit={handleSaveManualSegment}
                  className="absolute bottom-5 left-5 z-[500] w-[340px] max-w-[calc(100vw-2.5rem)] bg-white border border-slate-200 rounded-xl shadow-xl p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Gambar Segmen ({draftPoints.length} titik · {draftLengthKm.toFixed(3)} KM)
                    </span>
                    <div className="flex items-center gap-1">
                      {draftPoints.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setDraftPoints((p) => p.slice(0, -1))}
                          className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                          title="Undo titik terakhir"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setMapMode('view');
                          setDraftPoints([]);
                        }}
                        className="p-1 text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">
                    Klik beberapa titik sepanjang jalan di peta OpenStreetMap.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={segCode}
                      onChange={(e) => setSegCode(e.target.value)}
                      placeholder="Kode (SEG-09)"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <select
                      value={segType}
                      onChange={(e) => setSegType(e.target.value as CableSegment['cableType'])}
                      className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Feeder">Feeder</option>
                      <option value="Backbone">Backbone</option>
                      <option value="Branch">Branch</option>
                    </select>
                  </div>
                  <input
                    required
                    value={segName}
                    onChange={(e) => setSegName(e.target.value)}
                    placeholder="Nama segmen kabel"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={segFrom}
                      onChange={(e) => setSegFrom(e.target.value)}
                      className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          Dari: {n.code}
                        </option>
                      ))}
                    </select>
                    <select
                      value={segTo}
                      onChange={(e) => setSegTo(e.target.value)}
                      className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          Ke: {n.code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min="2"
                      max="288"
                      value={segCap}
                      onChange={(e) => setSegCap(e.target.value)}
                      placeholder="Kapasitas Core"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={segSlack}
                      onChange={(e) => setSegSlack(e.target.value)}
                      placeholder="Slack (KM)"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Simpan Segmen ke Peta
                  </button>
                </form>
              )}

              {/* Add Node Floating Form */}
              {mapMode === 'add_node' && (
                <form
                  onSubmit={handleSaveManualNode}
                  className="absolute bottom-5 left-5 z-[500] w-[320px] max-w-[calc(100vw-2.5rem)] bg-white border border-slate-200 rounded-xl shadow-xl p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Tambah Titik Node di Peta</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMapMode('view');
                        setDraftNodePoint(null);
                      }}
                      className="p-1 text-slate-500 hover:text-red-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs font-mono text-slate-500 tabular-nums">
                    {draftNodePoint
                      ? `${draftNodePoint.lat.toFixed(6)}, ${draftNodePoint.lng.toFixed(6)}`
                      : 'Klik lokasi node pada peta...'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={nodeCode}
                      onChange={(e) => setNodeCode(e.target.value)}
                      placeholder="Kode (ODC-02)"
                      className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <select
                      value={nodeType}
                      onChange={(e) => setNodeType(e.target.value as NodeType)}
                      className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="DC">DC Datacenter</option>
                      <option value="OLT">OLT</option>
                      <option value="ODC">ODC</option>
                      <option value="JB">JB Dome</option>
                      <option value="SHELTER">Shelter</option>
                      <option value="CABANG">Kantor Cabang</option>
                    </select>
                  </div>
                  <input
                    required
                    value={nodeName}
                    onChange={(e) => setNodeName(e.target.value)}
                    placeholder="Nama node (mis. ODC Kemang)"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    value={nodeAddress}
                    onChange={(e) => setNodeAddress(e.target.value)}
                    placeholder="Alamat singkat"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Simpan Node
                  </button>
                </form>
              )}

              {/* Edit Existing Segment Path Floating Card */}
              {mapMode === 'edit_segment' && editingSegment && (
                <div className="absolute bottom-5 left-5 z-[500] w-[360px] max-w-[calc(100vw-2.5rem)] bg-white border border-slate-200 rounded-xl shadow-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-teal-800">
                        Edit Jalur: {editingSegment.code}
                      </div>
                      <div className="text-xs text-slate-600 truncate max-w-[260px]">
                        {editingSegment.name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={cancelEditSegmentPath}
                      className="p-1 text-slate-500 hover:text-red-600 cursor-pointer"
                      title="Batal edit jalur"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono tabular-nums space-y-1">
                    <div className="flex justify-between text-slate-600">
                      <span>Jumlah titik</span>
                      <span>
                        {draftPoints.length} titik (semula {editingSegment.points.length})
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Panjang semula</span>
                      <span>{editingSegment.lengthKm.toFixed(3)} KM</span>
                    </div>
                    <div className="flex justify-between font-semibold text-teal-800">
                      <span>Panjang baru (+slack {editingSegment.slackKm.toFixed(2)})</span>
                      <span>{(draftLengthKm + editingSegment.slackKm).toFixed(3)} KM</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Node Awal (Dari)</label>
                      <select
                        value={editFromNodeId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setEditFromNodeId(nextId);
                          const n = nodes.find((x) => x.id === nextId);
                          if (n) {
                            setDraftPoints((prev) => {
                              if (prev.length < 2) return prev;
                              const next = [...prev];
                              next[0] = { lat: n.lat, lng: n.lng };
                              return next;
                            });
                          }
                        }}
                        className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            [{n.type}] {n.code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Node Akhir (Ke)</label>
                      <select
                        value={editToNodeId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setEditToNodeId(nextId);
                          const n = nodes.find((x) => x.id === nextId);
                          if (n) {
                            setDraftPoints((prev) => {
                              if (prev.length < 2) return prev;
                              const next = [...prev];
                              next[next.length - 1] = { lat: n.lat, lng: n.lng };
                              return next;
                            });
                          }
                        }}
                        className="w-full px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        {nodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            [{n.type}] {n.code}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSnapDraftEndpointsToNodes}
                    className="w-full px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer"
                  >
                    Tarik Otomatis Kedua Ujung ke Titik Node
                  </button>

                  <p className="text-xs text-slate-500 leading-relaxed">
                    Geser ujung kabel mendekati node agar menempel otomatis. Klik/geser <strong>+</strong> untuk tambah belokan, klik kanan titik untuk hapus.
                  </p>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={draftHistory.length === 0 || savingPath}
                      onClick={handleUndoDraft}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-lg cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" /> Undo
                    </button>
                    <button
                      type="button"
                      disabled={savingPath}
                      onClick={() => {
                        setDraftHistory((h) => [...h.slice(-24), draftPoints]);
                        setDraftPoints(editingSegment.points.map((p) => ({ lat: p.lat, lng: p.lng })));
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-lg cursor-pointer"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      disabled={savingPath}
                      onClick={handleSaveEditedPath}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {savingPath ? 'Menyimpan...' : 'Simpan Jalur'}
                    </button>
                  </div>
                </div>
              )}

              {/* Subtle Legend */}
              <div className="hidden sm:flex items-center gap-4 px-3 py-1.5 bg-white/95 backdrop-blur border border-slate-200 rounded-lg shadow-xs text-xs text-slate-600 absolute bottom-6 left-1/2 -translate-x-1/2 z-[450] pointer-events-none whitespace-nowrap">
                {view === 'map' && (
                  <>
                    <span className="font-semibold text-slate-800 tabular-nums">
                      {nodes.length} node · {segments.length} segmen ({totalUniqueKm.toFixed(2)} KM)
                    </span>
                    <span aria-hidden="true">|</span>
                  </>
                )}
                <span>Feeder: Teal</span>
                <span aria-hidden="true">·</span>
                <span>Backbone: Biru</span>
                <span aria-hidden="true">·</span>
                <span>Redaman Tinggi: Kuning</span>
                <span aria-hidden="true">·</span>
                <span className="text-red-700 font-medium">Putus: Merah Putus-putus</span>
              </div>

              <FiberMap
                nodes={nodes}
                segments={segments}
                splices={splices}
                otbs={otbs}
                activeChainSegmentIds={view === 'trace' ? activeChainSegmentIds : []}
                originNodeId={view === 'trace' ? originNodeId : null}
                targetNodeId={view === 'trace' && traceChainMode === 'auto' ? targetNodeId : null}
                traceResult={view === 'trace' ? traceResult : null}
                mapMode={mapMode}
                draftPoints={draftPoints}
                draftNodePoint={draftNodePoint}
                editingSegmentId={editingSegment?.id ?? null}
                tileLayerStyle={tileLayerStyle}
                onMapClick={handleMapClick}
                onSelectOriginNode={(nid) => {
                  setOriginNodeId(nid);
                  setTraceResult(null);
                  setTraceError(null);
                  if (view === 'map') setView('trace');
                  showToast('ok', 'Titik asal ukur OTDR (A) dipilih.');
                }}
                onSelectTargetNode={(nid) => {
                  setTargetNodeId(nid);
                  setSelectedRouteId('');
                  setTraceChainMode('auto');
                  setTraceResult(null);
                  setTraceError(null);
                  if (view === 'map') setView('trace');
                  showToast('ok', 'Titik tujuan (B) dipilih — jalur terhubung dicari otomatis.');
                }}
                onSelectSegment={(seg) => {
                  if (view === 'trace' && !selectedRouteId && traceChainMode === 'custom' && !customSegmentIds.includes(seg.id)) {
                    setCustomSegmentIds((prev) => [...prev, seg.id]);
                  }
                }}
                onTraceFromSegment={(seg) => {
                  const matchedRoute = routes.find((r) => r.segmentIds.includes(seg.id));
                  if (matchedRoute) {
                    setTraceChainMode('preset');
                    setSelectedRouteId(matchedRoute.id);
                    setOriginNodeId(matchedRoute.originNodeId);
                  } else {
                    setTraceChainMode('custom');
                    setSelectedRouteId('');
                    setCustomSegmentIds([seg.id]);
                    setOriginNodeId(seg.fromNodeId);
                  }
                  setTraceResult(null);
                  setTraceError(null);
                  setView('trace');
                }}
                onEditSegmentPath={startEditSegmentPath}
                onEditSegmentMeta={(seg) => setQuickEditTarget({ kind: 'segment', segment: seg })}
                onEditNode={(n) => setQuickEditTarget({ kind: 'node', node: n })}
                onOpenNodeDetail={(n) => setActiveNodeDetailId(n.id)}
                onSplitSegmentAtNode={(seg, node) => {
                  void handleSplitSegmentAtNode(seg, node);
                }}
                onUpdateDraftPoint={handleUpdateDraftPoint}
                onInsertDraftPoint={handleInsertDraftPoint}
                onDeleteDraftPoint={handleDeleteDraftPoint}
                focusTarget={focusTarget}
                resizeKey={view}
              />

              {loadingData && (
                <div className="absolute inset-0 bg-white/60 flex items-center justify-center z-[600] text-sm font-medium text-slate-700">
                  Memuat layer GIS...
                </div>
              )}
            </div>
          </div>
        )}

        {view === 'network' && (
          <div className="flex-1 overflow-y-auto">
            <NetworkManagerPanel
              nodes={nodes}
              segments={segments}
              routes={routes}
              onStartDrawSegment={() => {
                setView('map');
                setMapMode('draw_segment');
                setDraftPoints([]);
                if (nodes[0]) setSegFrom(nodes[0].id);
                if (nodes[1]) setSegTo(nodes[1].id);
              }}
              onStartAddNode={() => {
                setView('map');
                setMapMode('add_node');
                setDraftNodePoint(null);
              }}
              onUpdateNode={async (id, payload) => {
                await apiRequest(`/api/nodes/${id}`, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                });
                await loadBootstrap();
                showToast('ok', `Node ${payload.code} diperbarui.`);
              }}
              onDeleteNode={async (id) => {
                try {
                  await apiRequest(`/api/nodes/${id}`, { method: 'DELETE' });
                  await loadBootstrap();
                  showToast('ok', 'Node dihapus.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal menghapus node.');
                }
              }}
              onUpdateSegment={async (id, payload) => {
                const updated = await apiRequest<{ cableCapacity?: number }>(`/api/segments/${id}`, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                });
                if (
                  updated &&
                  updated.cableCapacity !== undefined &&
                  Number(updated.cableCapacity) !== Number(payload.cableCapacity)
                ) {
                  throw new Error(
                    `Server belum menyimpan kapasitas ${payload.cableCapacity}C. Pastikan backend/src/server.js terbaru sudah di-upload lalu jalankan: pm2 restart tracer-fiber.`
                  );
                }
                await loadBootstrap();
                showToast('ok', `Segmen ${payload.code} diperbarui.`);
              }}
              onDeleteSegment={async (id) => {
                try {
                  await apiRequest(`/api/segments/${id}`, { method: 'DELETE' });
                  await loadBootstrap();
                  showToast('ok', 'Segmen dihapus.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal menghapus segmen.');
                }
              }}
              onEditSegmentPath={startEditSegmentPath}
              onOpenNodeDetail={(n) => setActiveNodeDetailId(n.id)}
              onCreateRoute={async (payload) => {
                await apiRequest('/api/routes', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });
                await loadBootstrap();
                showToast('ok', `Rute ${payload.code.toUpperCase()} disimpan.`);
              }}
              onUpdateRoute={async (id, payload) => {
                await apiRequest(`/api/routes/${id}`, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                });
                await loadBootstrap();
                showToast('ok', `Rute ${payload.code.toUpperCase()} diperbarui.`);
              }}
              onDeleteRoute={async (id) => {
                await apiRequest(`/api/routes/${id}`, { method: 'DELETE' });
                await loadBootstrap();
                showToast('ok', 'Rute dihapus.');
              }}
              onImportGeo={async (payload) => {
                const res = await apiRequest<{
                  createdNodesCount: number;
                  createdSegmentsCount: number;
                }>('/api/import-geo', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });
                await loadBootstrap();
                return res;
              }}
              onJumpToMap={(lat, lng, routeId) => {
                if (routeId) setSelectedRouteId(routeId);
                setView('map');
                handleFocusCoords(lat, lng, 14);
              }}
            />
          </div>
        )}

        {view === 'cores' && (
          <div className="flex-1 overflow-y-auto">
            <CoresAnalyticsPanel
              segments={segments}
              cores={cores}
              onUpdateCore={async (
                coreId,
                patch: Partial<
                  Pick<
                    FiberCore,
                    | 'tubeNumber'
                    | 'tubeColor'
                    | 'coreColor'
                    | 'status'
                    | 'circuitName'
                    | 'customerOrLink'
                    | 'attenuationDb'
                    | 'destinationNote'
                  >
                >
              ) => {
                try {
                  await apiRequest(`/api/cores/${coreId}`, {
                    method: 'PUT',
                    body: JSON.stringify(patch as { status?: CoreStatus }),
                  });
                  await loadBootstrap();
                  showToast('ok', 'Data core & tube diperbarui.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal memperbarui core.');
                }
              }}
              onUpdateSegmentSpec={async (segmentId, payload) => {
                const updated = await apiRequest<{ cableCapacity?: number }>(`/api/segments/${segmentId}`, {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                });
                if (
                  !updated ||
                  updated.cableCapacity === undefined ||
                  Number(updated.cableCapacity) !== Number(payload.cableCapacity)
                ) {
                  throw new Error(
                    `Backend belum menyimpan kapasitas core (${payload.cableCapacity}C). Pastikan file backend/src/server.js terbaru sudah di-upload ke Raspberry Pi lalu jalankan: pm2 restart tracer-fiber.`
                  );
                }
                await loadBootstrap();
                showToast('ok', `Kapasitas kabel diperbarui menjadi ${payload.cableCapacity} core.`);
              }}
            />
          </div>
        )}

        {view === 'reports' && (
          <div className="flex-1 overflow-y-auto">
            <ReportsTelegramPanel
              incidents={incidents}
              telegram={telegram}
              onUpdateIncident={async (id, patch: { status?: IncidentStatus }) => {
                try {
                  await apiRequest(`/api/incidents/${id}`, {
                    method: 'PUT',
                    body: JSON.stringify(patch),
                  });
                  await loadBootstrap();
                  showToast('ok', 'Status laporan pemeliharaan diperbarui.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal memperbarui tiket.');
                }
              }}
              onSaveTelegram={async (payload) => {
                const updated = await apiRequest<TelegramConfigPublic>('/api/telegram/config', {
                  method: 'PUT',
                  body: JSON.stringify(payload),
                });
                setTelegram(updated);
              }}
              onSendTestTelegram={async (message) => {
                await apiRequest('/api/telegram/send', {
                  method: 'POST',
                  body: JSON.stringify({ message }),
                });
                await loadBootstrap();
              }}
              onJumpToCoords={(lat, lng) => {
                setView('map');
                handleFocusCoords(lat, lng, 15);
              }}
            />
          </div>
        )}

        {isAdmin && view === 'backup' && (
          <div className="flex-1 overflow-y-auto">
            <BackupDriveGmailPanel
              stats={{
                nodes: nodes.length,
                segments: segments.length,
                routes: routes.length,
                cores: cores.length,
                splices: splices.length,
                otbs: otbs.length,
                incidents: incidents.length,
              }}
              onToast={showToast}
            />
          </div>
        )}

        {isAdmin && view === 'users' && (
          <div className="flex-1 overflow-y-auto">
            <UsersPanel currentUsername={authState.username} onNotify={showToast} />
          </div>
        )}

        {isAdmin && view === 'blueprints' && (
          <div className="flex-1 overflow-y-auto">
            <BlueprintsHubPanel />
          </div>
        )}
      </main>

      {/* Node Detail Modal: JB/ODC Core Splicing Matrix & DC OTB Management */}
      {activeNodeDetailId &&
        (() => {
          const detailNode = nodes.find((n) => n.id === activeNodeDetailId);
          if (!detailNode) return null;
          return (
            <NodeDetailModal
              node={detailNode}
              nodes={nodes}
              segments={segments}
              cores={cores}
              splices={splices}
              otbs={otbs}
              onClose={() => setActiveNodeDetailId(null)}
              onSplitSegmentAtNode={handleSplitSegmentAtNode}
              onCreateSplice={async (payload: {
                nodeId: string;
                segmentAId: string;
                coreANumber: number;
                segmentBId: string;
                coreBNumber: number;
                trayNumber: number;
                status: SpliceStatus;
                lossDb: number | null;
                notes: string;
              }) => {
                try {
                  await apiRequest('/api/splices', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  await loadBootstrap();
                  showToast('ok', `Sambungan Core ${payload.coreANumber} ⟷ ${payload.coreBNumber} disimpan.`);
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal menyimpan sambungan.');
                  throw err;
                }
              }}
              onAutoSplice={async (payload) => {
                try {
                  const res = await apiRequest<{ createdCount: number }>('/api/splices/auto', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  await loadBootstrap();
                  showToast('ok', `Auto-sambung selesai: +${res.createdCount} core ditambahkan.`);
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal auto-sambung core.');
                  throw err;
                }
              }}
              onUpdateSplice={async (id, patch) => {
                try {
                  await apiRequest(`/api/splices/${id}`, {
                    method: 'PUT',
                    body: JSON.stringify(patch),
                  });
                  await loadBootstrap();
                  showToast('ok', 'Status sambungan core diperbarui.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal memperbarui sambungan.');
                }
              }}
              onDeleteSplice={async (id) => {
                try {
                  await apiRequest(`/api/splices/${id}`, { method: 'DELETE' });
                  await loadBootstrap();
                  showToast('ok', 'Sambungan core dihapus.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal menghapus sambungan.');
                }
              }}
              onCreateOtb={async (payload) => {
                try {
                  await apiRequest('/api/otbs', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  await loadBootstrap();
                  showToast('ok', `OTB ${payload.code} ditambahkan ke ${detailNode.code}.`);
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal menambahkan OTB.');
                  throw err;
                }
              }}
              onUpdateOtb={async (id, patch) => {
                try {
                  await apiRequest(`/api/otbs/${id}`, {
                    method: 'PUT',
                    body: JSON.stringify(patch),
                  });
                  await loadBootstrap();
                  showToast('ok', 'Data OTB diperbarui.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal memperbarui OTB.');
                  throw err;
                }
              }}
              onDeleteOtb={async (id) => {
                try {
                  await apiRequest(`/api/otbs/${id}`, { method: 'DELETE' });
                  await loadBootstrap();
                  showToast('ok', 'OTB dihapus.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal menghapus OTB.');
                }
              }}
              onUpdateCore={async (coreId, patch) => {
                try {
                  await apiRequest(`/api/cores/${coreId}`, {
                    method: 'PUT',
                    body: JSON.stringify(patch),
                  });
                  await loadBootstrap();
                  showToast('ok', 'Data core OTB diperbarui.');
                } catch (err) {
                  showToast('err', err instanceof Error ? err.message : 'Gagal memperbarui core.');
                  throw err;
                }
              }}
            />
          );
        })()}

      {/* Quick Rename / Edit Node or Segment Modal (triggered from Map Search or Map Popups) */}
      {quickEditTarget && (
        <QuickEditEntityModal
          target={quickEditTarget}
          nodes={nodes}
          onClose={() => setQuickEditTarget(null)}
          onSaveNode={async (id, payload) => {
            await apiRequest(`/api/nodes/${id}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await loadBootstrap();
            showToast('ok', `Node ${payload.code} (${payload.name}) berhasil diperbarui.`);
          }}
          onSaveSegment={async (id, payload) => {
            await apiRequest(`/api/segments/${id}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await loadBootstrap();
            showToast('ok', `Segmen ${payload.code} (${payload.name}) berhasil diperbarui.`);
          }}
        />
      )}
    </div>
  );
}
