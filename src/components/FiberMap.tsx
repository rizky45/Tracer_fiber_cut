import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { findClosestPointOnPolyline, haversineKm } from '../lib/geo.ts';
import type {
  CableSegment,
  CoreSplice,
  DcOtb,
  LatLngPoint,
  NetworkNode,
  NodeType,
  TraceResult,
} from '../types.ts';

export type MapMode = 'view' | 'draw_segment' | 'add_node' | 'edit_segment';
export type TileLayerStyle = 'osm' | 'satellite' | 'light';

interface FiberMapProps {
  nodes: NetworkNode[];
  segments: CableSegment[];
  splices?: CoreSplice[];
  otbs?: DcOtb[];
  activeChainSegmentIds: string[];
  originNodeId: string | null;
  targetNodeId?: string | null;
  traceResult: TraceResult | null;
  mapMode: MapMode;
  draftPoints: LatLngPoint[];
  draftNodePoint: LatLngPoint | null;
  editingSegmentId?: string | null;
  tileLayerStyle: TileLayerStyle;
  onMapClick: (pt: LatLngPoint) => void;
  onSelectOriginNode: (nodeId: string) => void;
  onSelectTargetNode?: (nodeId: string) => void;
  onSelectSegment: (segment: CableSegment) => void;
  onTraceFromSegment?: (segment: CableSegment) => void;
  onEditSegmentPath?: (segment: CableSegment) => void;
  onEditSegmentMeta?: (segment: CableSegment) => void;
  onEditNode?: (node: NetworkNode) => void;
  onOpenNodeDetail?: (node: NetworkNode) => void;
  onSplitSegmentAtNode?: (segment: CableSegment, node: NetworkNode) => void;
  onUpdateDraftPoint?: (index: number, pt: LatLngPoint, snappedNode?: NetworkNode) => void;
  onInsertDraftPoint?: (afterIndex: number, pt: LatLngPoint) => void;
  onDeleteDraftPoint?: (index: number) => void;
  focusTarget: { lat: number; lng: number; zoom?: number; key: number } | null;
  resizeKey?: string;
}

const NODE_COLORS: Record<NodeType, { bg: string; border: string; label: string }> = {
  DC: { bg: '#0f172a', border: '#0f766e', label: 'DC' },
  OLT: { bg: '#0f766e', border: '#ffffff', label: 'OLT' },
  ODC: { bg: '#0284c7', border: '#ffffff', label: 'ODC' },
  JB: { bg: '#d97706', border: '#ffffff', label: 'JB' },
  SHELTER: { bg: '#475569', border: '#ffffff', label: 'SHL' },
  CABANG: { bg: '#2563eb', border: '#ffffff', label: 'CAB' },
};

function createNodeIcon(node: NetworkNode, isOrigin: boolean, isTarget: boolean, zoom: number) {
  const style = NODE_COLORS[node.type] ?? NODE_COLORS.JB;
  const isDc = node.type === 'DC';
  const isMajor = node.type === 'ODC' || node.type === 'OLT';

  let size = 28;
  let showLabel = true;
  let fontSize = 9;
  let borderWidth = 2;
  let radius = node.type === 'JB' ? '9999px' : '7px';

  if (zoom <= 11) {
    if (isDc) {
      size = 20;
      fontSize = 8;
      borderWidth = 1.5;
      radius = '5px';
    } else if (isMajor) {
      size = 11;
      showLabel = false;
      borderWidth = 1.5;
      radius = '3px';
    } else {
      size = 8;
      showLabel = false;
      borderWidth = 1.25;
      radius = '9999px';
    }
  } else if (zoom === 12) {
    if (isDc) {
      size = 24;
      fontSize = 8;
      borderWidth = 2;
      radius = '6px';
    } else if (isMajor) {
      size = 14;
      showLabel = false;
      borderWidth = 1.5;
      radius = '4px';
    } else {
      size = 10;
      showLabel = false;
      borderWidth = 1.5;
      radius = '9999px';
    }
  } else if (zoom === 13) {
    if (isDc) {
      size = 28;
      fontSize = 9;
      borderWidth = 2;
      radius = '6px';
    } else if (isMajor) {
      size = 22;
      fontSize = 7;
      borderWidth = 1.5;
      radius = '5px';
    } else {
      size = 14;
      showLabel = false;
      borderWidth = 1.5;
      radius = '9999px';
    }
  } else if (zoom === 14) {
    if (isDc) {
      size = 31;
      fontSize = 9;
      borderWidth = 2;
      radius = '7px';
    } else if (isMajor) {
      size = 25;
      fontSize = 8;
      borderWidth = 2;
      radius = '6px';
    } else {
      size = 21;
      fontSize = 7.5;
      borderWidth = 1.5;
      radius = node.type === 'JB' ? '9999px' : '5px';
    }
  } else {
    size = isDc ? 34 : 28;
    fontSize = 9;
    borderWidth = 2;
    radius = node.type === 'JB' ? '9999px' : '7px';
  }

  if ((isOrigin || isTarget) && !showLabel) {
    size = Math.max(size + 6, 18);
  }

  const ring = isOrigin
    ? 'box-shadow: 0 0 0 4px rgba(15, 118, 110, 0.45), 0 3px 8px rgba(15, 23, 42, 0.35);'
    : isTarget
    ? 'box-shadow: 0 0 0 4px rgba(2, 132, 199, 0.45), 0 3px 8px rgba(15, 23, 42, 0.35);'
    : size <= 14
    ? 'box-shadow: 0 1px 3px rgba(15, 23, 42, 0.45);'
    : 'box-shadow: 0 2px 6px rgba(15, 23, 42, 0.3);';

  const html = `
    <div style="
      width:${size}px;height:${size}px;border-radius:${radius};
      background:${style.bg};border:${borderWidth}px solid ${style.border};${ring}
      color:#fff;font-family:'JetBrains Mono',monospace;font-size:${fontSize}px;font-weight:700;
      display:flex;align-items:center;justify-content:center;letter-spacing:-0.02em;
      transition:width 120ms ease,height 120ms ease;
    ">${showLabel ? style.label : ''}</div>
  `;
  return L.divIcon({
    className: 'tfc-node-marker',
    html,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -Math.max(size / 2, 8)],
  });
}

function createCutIcon() {
  const html = `
    <div style="position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center;">
      <div style="
        width:28px;height:28px;border-radius:9999px;background:#dc2626;
        border:3px solid #ffffff;box-shadow:0 4px 14px rgba(220,38,38,0.55);
        display:flex;align-items:center;justify-content:center;color:#ffffff;
        font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:700;
      ">✕</div>
    </div>
  `;
  return L.divIcon({
    className: 'tfc-cut-marker',
    html,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -14],
  });
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function FiberMap({
  nodes,
  segments,
  splices = [],
  otbs = [],
  activeChainSegmentIds,
  originNodeId,
  targetNodeId = null,
  traceResult,
  mapMode,
  draftPoints,
  draftNodePoint,
  editingSegmentId,
  tileLayerStyle,
  onMapClick,
  onSelectOriginNode,
  onSelectTargetNode,
  onSelectSegment,
  onTraceFromSegment,
  onEditSegmentPath,
  onEditSegmentMeta,
  onEditNode,
  onOpenNodeDetail,
  onSplitSegmentAtNode,
  onUpdateDraftPoint,
  onInsertDraftPoint,
  onDeleteDraftPoint,
  focusTarget,
  resizeKey,
}: FiberMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const labelLayerRef = useRef<L.TileLayer | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const draftRef = useRef<L.LayerGroup | null>(null);
  const nodeMarkersRef = useRef<
    Array<{ marker: L.Marker; node: NetworkNode; isOrigin: boolean; isTarget: boolean }>
  >([]);
  const zoomRef = useRef(12);
  const [zoomLevel, setZoomLevel] = useState(12);
  const fittedOnceRef = useRef(false);

  const onMapClickRef = useRef(onMapClick);
  const onSelectOriginRef = useRef(onSelectOriginNode);
  const onSelectTargetRef = useRef(onSelectTargetNode);
  const onSelectSegmentRef = useRef(onSelectSegment);
  const onTraceFromSegmentRef = useRef(onTraceFromSegment);
  const onEditSegmentPathRef = useRef(onEditSegmentPath);
  const onEditSegmentMetaRef = useRef(onEditSegmentMeta);
  const onEditNodeRef = useRef(onEditNode);
  const onOpenNodeDetailRef = useRef(onOpenNodeDetail);
  const onSplitSegmentAtNodeRef = useRef(onSplitSegmentAtNode);
  const onUpdateDraftPointRef = useRef(onUpdateDraftPoint);
  const onInsertDraftPointRef = useRef(onInsertDraftPoint);
  const onDeleteDraftPointRef = useRef(onDeleteDraftPoint);
  const nodesRef = useRef(nodes);
  onMapClickRef.current = onMapClick;
  onSelectOriginRef.current = onSelectOriginNode;
  onSelectTargetRef.current = onSelectTargetNode;
  onSelectSegmentRef.current = onSelectSegment;
  onTraceFromSegmentRef.current = onTraceFromSegment;
  onEditSegmentPathRef.current = onEditSegmentPath;
  onEditSegmentMetaRef.current = onEditSegmentMeta;
  onEditNodeRef.current = onEditNode;
  onOpenNodeDetailRef.current = onOpenNodeDetail;
  onSplitSegmentAtNodeRef.current = onSplitSegmentAtNode;
  onUpdateDraftPointRef.current = onUpdateDraftPoint;
  onInsertDraftPointRef.current = onInsertDraftPoint;
  onDeleteDraftPointRef.current = onDeleteDraftPoint;
  nodesRef.current = nodes;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [-6.245, 106.835],
      zoom: 12,
      zoomControl: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ imperial: false, metric: true, position: 'bottomleft' }).addTo(map);

    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    tileLayerRef.current = tiles;
    layersRef.current = L.layerGroup().addTo(map);
    draftRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClickRef.current({
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      });
    });

    map.on('zoomend', () => {
      const z = map.getZoom();
      zoomRef.current = z;
      setZoomLevel(z);
    });

    zoomRef.current = map.getZoom();
    setZoomLevel(map.getZoom());
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch tile style (OSM, Satelit Hybrid, atau Bersih)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
      labelLayerRef.current = null;
    }

    if (tileLayerStyle === 'satellite') {
      tileLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          attribution: 'Tiles &copy; Esri &mdash; Imagery',
        }
      ).addTo(map);
      labelLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          pane: 'overlayPane',
          attribution: '&copy; Esri',
        }
      ).addTo(map);
      tileLayerRef.current.bringToBack();
    } else if (tileLayerStyle === 'light') {
      tileLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 16,
          attribution: 'Tiles &copy; Esri &mdash; Light Gray',
        }
      ).addTo(map);
      labelLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 16,
          pane: 'overlayPane',
        }
      ).addTo(map);
      tileLayerRef.current.bringToBack();
    } else {
      tileLayerRef.current = L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors',
        }
      ).addTo(map);
      tileLayerRef.current.bringToBack();
    }
  }, [tileLayerStyle]);

  // Refresh Leaflet viewport size when toggling between full-width map & tracer split view
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [resizeKey]);

  // Cursor style based on editing mode
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = mapMode === 'draw_segment' || mapMode === 'add_node' ? 'crosshair' : '';
  }, [mapMode]);

  // Focus map when user jumps to a node or cut result
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom ?? 15, { animate: true });
  }, [focusTarget]);

  // Render segments, nodes, and cut pin safely without raw HTML injection
  useEffect(() => {
    const map = mapRef.current;
    const group = layersRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const activeSet = new Set(activeChainSegmentIds);
    const hasActiveChain = activeSet.size > 0;

    // 1. Cable segments
    const isEditingAnyPath = mapMode === 'edit_segment' && Boolean(editingSegmentId);
    for (const seg of segments) {
      if (seg.points.length < 2) continue;
      const latlngs: L.LatLngExpression[] = seg.points.map((p) => [p.lat, p.lng]);
      const isBeingEdited = isEditingAnyPath && seg.id === editingSegmentId;
      const isActive = activeSet.has(seg.id);
      const isCut = seg.status === 'cut';

      // Show original unedited path subtly as dashed reference while shifting vertices
      if (isBeingEdited) {
        L.polyline(latlngs, {
          color: '#64748b',
          weight: 3,
          opacity: 0.45,
          dashArray: '4 6',
          interactive: false,
        }).addTo(group);
        continue;
      }

      // Soft highlight casing behind active multi-segment chain
      if (isActive && !isEditingAnyPath) {
        L.polyline(latlngs, {
          color: '#0f766e',
          weight: 10,
          opacity: 0.25,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);
      }

      const line = L.polyline(latlngs, {
        color: isCut ? '#dc2626' : seg.status === 'warning' ? '#d97706' : seg.color || '#0284c7',
        weight: isActive ? 5 : isCut ? 4.5 : 3.5,
        opacity: isEditingAnyPath ? 0.35 : hasActiveChain && !isActive ? 0.38 : 0.92,
        dashArray: isCut ? '8 6' : seg.status === 'maintenance' ? '5 5' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      const statusText =
        seg.status === 'cut'
          ? 'PUTUS (CUT)'
          : seg.status === 'warning'
          ? 'Redaman Tinggi'
          : seg.status === 'maintenance'
          ? 'Maintenance'
          : 'Normal / Aktif';

      line.bindTooltip(
        `<div style="font-size:12px;"><strong>${escapeHtml(seg.code)}</strong> · ${seg.lengthKm.toFixed(3)} KM<br/><span>${escapeHtml(seg.name)} (${escapeHtml(statusText)})</span></div>`,
        { sticky: true }
      );

      const segPopup = document.createElement('div');
      segPopup.className = 'min-w-[220px] text-slate-900';

      const segHeader = document.createElement('div');
      segHeader.className = 'text-xs text-slate-500 font-mono mb-0.5';
      segHeader.textContent = `${seg.code} · ${seg.cableType} · ${seg.cableCapacity} Core`;

      const segTitle = document.createElement('div');
      segTitle.className = 'text-sm font-semibold text-slate-900 mb-1';
      segTitle.textContent = seg.name;

      const segMeta = document.createElement('div');
      segMeta.className = 'text-xs font-mono text-slate-600 tabular-nums mb-2.5';
      segMeta.textContent = `${seg.lengthKm.toFixed(3)} KM · ${seg.points.length} titik · ${statusText}`;

      segPopup.append(segHeader, segTitle, segMeta);

      const btnWrap = document.createElement('div');
      btnWrap.className = 'flex flex-col gap-1.5';

      if (onTraceFromSegmentRef.current) {
        const traceBtn = document.createElement('button');
        traceBtn.type = 'button';
        traceBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer';
        traceBtn.textContent = 'Lacak Fiber Cut di Jalur Ini';
        traceBtn.onclick = () => {
          onTraceFromSegmentRef.current?.(seg);
          line.closePopup();
        };
        btnWrap.append(traceBtn);
      }

      if (onEditSegmentPathRef.current) {
        const editPathBtn = document.createElement('button');
        editPathBtn.type = 'button';
        editPathBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-md transition-colors cursor-pointer';
        editPathBtn.textContent = 'Edit Jalur / Geser Garis';
        editPathBtn.onclick = () => {
          onEditSegmentPathRef.current?.(seg);
          line.closePopup();
        };
        btnWrap.append(editPathBtn);
      }

      if (onEditSegmentMetaRef.current) {
        const editMetaBtn = document.createElement('button');
        editMetaBtn.type = 'button';
        editMetaBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer';
        editMetaBtn.textContent = 'Edit / Ganti Nama Segmen';
        editMetaBtn.onclick = () => {
          onEditSegmentMetaRef.current?.(seg);
          line.closePopup();
        };
        btnWrap.append(editMetaBtn);
      }

      if (btnWrap.children.length > 0) {
        segPopup.append(btnWrap);
      }

      line.bindPopup(segPopup);

      line.on('click', (e) => {
        if (mapMode !== 'view') return;
        L.DomEvent.stopPropagation(e);
        onSelectSegmentRef.current(seg);
        if (!hasActiveChain) {
          line.openPopup(e.latlng);
        }
      });
    }

    // 2. Network nodes (DC / OLT / ODC / JB / Shelter / Cabang) — responsive to zoom level
    nodeMarkersRef.current = [];
    for (const node of nodes) {
      const isOrigin = node.id === originNodeId;
      const isTarget = Boolean(targetNodeId && node.id === targetNodeId && !isOrigin);
      const marker = L.marker([node.lat, node.lng], {
        icon: createNodeIcon(node, isOrigin, isTarget, zoomRef.current),
        zIndexOffset: isOrigin || isTarget ? 600 : node.type === 'DC' ? 400 : node.type === 'ODC' || node.type === 'OLT' ? 300 : 200,
      }).addTo(group);

      marker.bindTooltip(
        `<strong>${escapeHtml(node.code)}</strong> · ${escapeHtml(node.name)} (${escapeHtml(node.type)})`,
        { direction: 'top', offset: [0, -6] }
      );
      nodeMarkersRef.current.push({ marker, node, isOrigin, isTarget });

      const connectedSegs = segments.filter(
        (s) => s.fromNodeId === node.id || s.toNodeId === node.id
      );
      const nodeSpliceCount = splices.filter((sp) => sp.nodeId === node.id).length;
      const nodeOtbCount = otbs.filter((o) => o.nodeId === node.id).length;

      // Detect nearby cable segments passing through this node (e.g. newly dropped JB on route to DC)
      const nearbyPassingSeg = segments.find((s) => {
        if (s.fromNodeId === node.id || s.toNodeId === node.id || s.points.length < 2) return false;
        const proj = findClosestPointOnPolyline(s.points, { lat: node.lat, lng: node.lng });
        return proj.distanceKm <= 0.25;
      });

      const popupContainer = document.createElement('div');
      popupContainer.className = 'min-w-[230px] text-slate-900';

      const header = document.createElement('div');
      header.className = 'text-xs text-slate-500 font-mono mb-0.5';
      header.textContent = `${node.code} · ${node.type}`;

      const title = document.createElement('div');
      title.className = 'text-sm font-semibold text-slate-900 mb-1';
      title.textContent = node.name;

      const coords = document.createElement('div');
      coords.className = 'text-xs font-mono text-slate-600 tabular-nums mb-1';
      coords.textContent = `${node.lat.toFixed(6)}, ${node.lng.toFixed(6)}`;

      const stats = document.createElement('div');
      stats.className = 'text-xs text-slate-600 mb-2.5';
      stats.textContent =
        node.type === 'DC'
          ? `${connectedSegs.length} segmen terhubung · ${nodeOtbCount} OTB di dalam DC`
          : node.type === 'JB' || node.type === 'ODC'
          ? `${connectedSegs.length} kabel masuk/keluar · ${nodeSpliceCount} sambungan core`
          : `${connectedSegs.length} segmen terhubung · ${node.address || 'Simpul jaringan fiber'}`;

      const actions = document.createElement('div');
      actions.className = 'flex flex-col gap-1.5';

      if (onOpenNodeDetailRef.current) {
        const detailBtn = document.createElement('button');
        detailBtn.type = 'button';
        detailBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer';
        if (node.type === 'DC') {
          detailBtn.textContent = `Buka OTB di Dalam DC (${nodeOtbCount})`;
        } else if (node.type === 'JB' || node.type === 'ODC') {
          detailBtn.textContent = `Data Sambungan Core (${nodeSpliceCount})`;
        } else {
          detailBtn.textContent = 'Detail Perangkat & Core Node';
        }
        detailBtn.onclick = () => {
          onOpenNodeDetailRef.current?.(node);
          marker.closePopup();
        };
        actions.append(detailBtn);
      }

      if (nearbyPassingSeg && onSplitSegmentAtNodeRef.current) {
        const splitBtn = document.createElement('button');
        splitBtn.type = 'button';
        splitBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-md transition-colors cursor-pointer';
        splitBtn.textContent = `Pecah & Sambungkan ${nearbyPassingSeg.code} ke Node Ini`;
        splitBtn.onclick = () => {
          onSplitSegmentAtNodeRef.current?.(nearbyPassingSeg, node);
          marker.closePopup();
        };
        actions.append(splitBtn);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'w-full px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors cursor-pointer';
      btn.textContent = isOrigin ? 'Sedang Jadi Asal Ukur OTDR (A)' : 'Jadikan Titik Asal Ukur OTDR (A)';
      btn.onclick = () => {
        onSelectOriginRef.current(node.id);
        marker.closePopup();
      };
      actions.append(btn);

      if (onSelectTargetRef.current) {
        const targetBtn = document.createElement('button');
        targetBtn.type = 'button';
        targetBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md transition-colors cursor-pointer';
        targetBtn.textContent = isTarget
          ? 'Sedang Jadi Titik Akhir / Tujuan (B)'
          : 'Jadikan Titik Akhir / Tujuan (B)';
        targetBtn.onclick = () => {
          onSelectTargetRef.current?.(node.id);
          marker.closePopup();
        };
        actions.append(targetBtn);
      }

      if (onEditNodeRef.current) {
        const editNodeBtn = document.createElement('button');
        editNodeBtn.type = 'button';
        editNodeBtn.className =
          'w-full px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer';
        editNodeBtn.textContent = 'Edit / Ganti Nama Node';
        editNodeBtn.onclick = () => {
          onEditNodeRef.current?.(node);
          marker.closePopup();
        };
        actions.append(editNodeBtn);
      }

      popupContainer.append(header, title, coords, stats, actions);
      marker.bindPopup(popupContainer);
    }

    // 3. Interpolated OTDR Cut Pin
    if (traceResult) {
      const cutMarker = L.marker([traceResult.lat, traceResult.lng], {
        icon: createCutIcon(),
        zIndexOffset: 1000,
      }).addTo(group);

      const box = document.createElement('div');
      box.className = 'min-w-[220px]';

      const kicker = document.createElement('div');
      kicker.className = 'text-xs font-semibold text-red-700 mb-0.5';
      kicker.textContent = 'Estimasi Titik Putus OTDR';

      const segTitle = document.createElement('div');
      segTitle.className = 'text-sm font-semibold text-slate-900 mb-1';
      segTitle.textContent = `${traceResult.cutSegmentCode} · ${traceResult.cutSegmentName}`;

      const metrics = document.createElement('div');
      metrics.className = 'text-xs font-mono text-slate-600 tabular-nums space-y-0.5 mb-2.5';
      metrics.textContent = `OTDR: ${traceResult.otdrDistanceKm.toFixed(3)} KM / ${traceResult.totalChainKm.toFixed(3)} KM | ${traceResult.lat.toFixed(6)}, ${traceResult.lng.toFixed(6)}`;

      const link = document.createElement('a');
      link.href = traceResult.googleMapsUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className =
        'block text-center w-full px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md';
      link.textContent = 'Buka Lokasi di Google Maps';

      box.append(kicker, segTitle, metrics, link);
      cutMarker.bindPopup(box).openPopup();
    }

    // Fit map bounds once on first load
    if (!fittedOnceRef.current && nodes.length > 0) {
      const bounds = L.latLngBounds(nodes.map((n) => [n.lat, n.lng] as [number, number]));
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 13 });
      fittedOnceRef.current = true;
    }
  }, [nodes, segments, splices, otbs, activeChainSegmentIds, originNodeId, targetNodeId, traceResult, mapMode, editingSegmentId]);

  // Smoothly resize node icons on zoom in/out without re-rendering polylines or closing popups
  useEffect(() => {
    for (const entry of nodeMarkersRef.current) {
      entry.marker.setIcon(createNodeIcon(entry.node, entry.isOrigin, entry.isTarget, zoomLevel));
    }
  }, [zoomLevel]);

  // Render live draft points when drawing segment, editing existing path vertices, or placing node
  useEffect(() => {
    const group = draftRef.current;
    if (!group) return;
    group.clearLayers();

    if (mapMode === 'edit_segment' && draftPoints.length > 0) {
      const mutableLatLngs: L.LatLngExpression[] = draftPoints.map((p) => [p.lat, p.lng]);

      const casing = L.polyline(mutableLatLngs, {
        color: '#ffffff',
        weight: 8,
        opacity: 0.7,
        interactive: false,
      }).addTo(group);

      const previewLine = L.polyline(mutableLatLngs, {
        color: '#0f766e',
        weight: 4.5,
        opacity: 0.95,
        interactive: false,
      }).addTo(group);

      // Midpoint '+' handles to insert new bend points easily (cap at 80 pts for snappy performance on RPi/laptops)
      if (draftPoints.length <= 80) {
        for (let i = 0; i < draftPoints.length - 1; i += 1) {
          const a = draftPoints[i];
          const b = draftPoints[i + 1];
          const midLat = Number(((a.lat + b.lat) / 2).toFixed(6));
          const midLng = Number(((a.lng + b.lng) / 2).toFixed(6));
          const midIcon = L.divIcon({
            className: 'tfc-midpoint-marker',
            html: `<div style="width:16px;height:16px;border-radius:9999px;background:rgba(255,255,255,0.92);border:1.5px solid #0f766e;color:#0f766e;font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center;line-height:1;box-shadow:0 1px 4px rgba(15,23,42,0.25);cursor:grab;">+</div>`,
            iconSize: [16, 16],
            iconAnchor: [8, 8],
          });
          const midMarker = L.marker([midLat, midLng], {
            icon: midIcon,
            draggable: true,
            zIndexOffset: 750,
            title: 'Klik atau geser untuk tambah titik belokan',
          }).addTo(group);

          midMarker.on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            onInsertDraftPointRef.current?.(i, { lat: midLat, lng: midLng });
          });

          midMarker.on('dragend', () => {
            const ll = midMarker.getLatLng();
            onInsertDraftPointRef.current?.(i, {
              lat: Number(ll.lat.toFixed(6)),
              lng: Number(ll.lng.toFixed(6)),
            });
          });
        }
      }

      // Draggable vertex handles
      draftPoints.forEach((p, idx) => {
        const isEnd = idx === 0 || idx === draftPoints.length - 1;
        const size = isEnd ? 18 : 14;
        const bg = isEnd ? '#0f172a' : '#0f766e';
        const vIcon = L.divIcon({
          className: 'tfc-vertex-marker',
          html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.4);cursor:move;"></div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });

        const marker = L.marker([p.lat, p.lng], {
          icon: vIcon,
          draggable: true,
          zIndexOffset: isEnd ? 920 : 900,
          title:
            draftPoints.length > 2
              ? `Titik ${idx + 1} (geser untuk pindah, klik kanan untuk hapus)`
              : `Titik ${idx + 1} (geser untuk pindah)`,
        }).addTo(group);

        const findSnapNode = (lat: number, lng: number): NetworkNode | undefined => {
          if (!isEnd) return undefined;
          let best: NetworkNode | undefined;
          let bestKm = 0.12; // magnetic snap radius: 120 meters
          for (const n of nodesRef.current) {
            const d = haversineKm({ lat, lng }, { lat: n.lat, lng: n.lng });
            if (d <= bestKm) {
              bestKm = d;
              best = n;
            }
          }
          return best;
        };

        marker.on('drag', () => {
          const ll = marker.getLatLng();
          const snapped = findSnapNode(ll.lat, ll.lng);
          const displayLat = snapped ? snapped.lat : ll.lat;
          const displayLng = snapped ? snapped.lng : ll.lng;
          mutableLatLngs[idx] = [displayLat, displayLng];
          casing.setLatLngs(mutableLatLngs);
          previewLine.setLatLngs(mutableLatLngs);
        });

        marker.on('dragend', () => {
          const ll = marker.getLatLng();
          const snapped = findSnapNode(ll.lat, ll.lng);
          if (snapped) {
            onUpdateDraftPointRef.current?.(
              idx,
              { lat: snapped.lat, lng: snapped.lng },
              snapped
            );
          } else {
            onUpdateDraftPointRef.current?.(idx, {
              lat: Number(ll.lat.toFixed(6)),
              lng: Number(ll.lng.toFixed(6)),
            });
          }
        });

        marker.on('contextmenu', (e) => {
          L.DomEvent.stopPropagation(e);
          if (draftPoints.length > 2) {
            onDeleteDraftPointRef.current?.(idx);
          }
        });
      });
    } else if (draftPoints.length > 0) {
      const latlngs: L.LatLngExpression[] = draftPoints.map((p) => [p.lat, p.lng]);
      L.polyline(latlngs, {
        color: '#0f766e',
        weight: 4,
        dashArray: '6 6',
      }).addTo(group);

      draftPoints.forEach((p, idx) => {
        L.circleMarker([p.lat, p.lng], {
          radius: 5,
          color: '#0f766e',
          fillColor: idx === 0 ? '#0f766e' : '#ffffff',
          fillOpacity: 1,
          weight: 2,
        }).addTo(group);
      });
    }

    if (draftNodePoint) {
      L.circleMarker([draftNodePoint.lat, draftNodePoint.lng], {
        radius: 9,
        color: '#0f766e',
        fillColor: '#14b8a6',
        fillOpacity: 0.45,
        weight: 2,
      }).addTo(group);
    }
  }, [mapMode, draftPoints, draftNodePoint]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full min-h-[420px] bg-slate-100 rounded-none"
      aria-label="Peta GIS OpenStreetMap tracer_fiber_cut"
    />
  );
}
