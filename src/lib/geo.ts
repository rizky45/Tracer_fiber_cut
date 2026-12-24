import type {
  AutoPathCandidate,
  CableSegment,
  CoreSplice,
  LatLngPoint,
  NetworkNode,
  TraceDirection,
  TraceResult,
} from '../types.ts';

/**
 * TIA/EIA-598-D Standard 12-Color Fiber Optic Coding
 */
export const FIBER_COLORS: ReadonlyArray<{ name: string; idName: string; hex: string }> = [
  { name: 'Blue', idName: 'Biru', hex: '#2563eb' },
  { name: 'Orange', idName: 'Oranye', hex: '#ea580c' },
  { name: 'Green', idName: 'Hijau', hex: '#16a34a' },
  { name: 'Brown', idName: 'Cokelat', hex: '#854d0e' },
  { name: 'Slate', idName: 'Abu-abu', hex: '#64748b' },
  { name: 'White', idName: 'Putih', hex: '#e2e8f0' },
  { name: 'Red', idName: 'Merah', hex: '#dc2626' },
  { name: 'Black', idName: 'Hitam', hex: '#1e293b' },
  { name: 'Yellow', idName: 'Kuning', hex: '#eab308' },
  { name: 'Violet', idName: 'Ungu', hex: '#9333ea' },
  { name: 'Rose', idName: 'Pink', hex: '#ec4899' },
  { name: 'Aqua', idName: 'Toska', hex: '#06b6d4' },
];

export function getFiberColorInfo(indexOneBased: number): {
  tubeNumber: number;
  tubeColor: string;
  coreColor: string;
  tubeHex: string;
  coreHex: string;
} {
  const zero = Math.max(0, indexOneBased - 1);
  const tubeIdx = Math.floor(zero / 12) % 12;
  const coreIdx = zero % 12;
  return {
    tubeNumber: Math.floor(zero / 12) + 1,
    tubeColor: FIBER_COLORS[tubeIdx].idName,
    coreColor: FIBER_COLORS[coreIdx].idName,
    tubeHex: FIBER_COLORS[tubeIdx].hex,
    coreHex: FIBER_COLORS[coreIdx].hex,
  };
}

const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_KM * c;
}

export function calculatePolylineLengthKm(points: LatLngPoint[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    total += haversineKm(points[i], points[i + 1]);
  }
  return Number(total.toFixed(4));
}

export function interpolateLatLng(a: LatLngPoint, b: LatLngPoint, ratio: number): LatLngPoint {
  const clamped = Math.min(1, Math.max(0, ratio));
  return {
    lat: Number((a.lat + (b.lat - a.lat) * clamped).toFixed(6)),
    lng: Number((a.lng + (b.lng - a.lng) * clamped).toFixed(6)),
  };
}

export function findOrderedPointAlongPolyline(
  points: LatLngPoint[],
  targetDistanceKm: number,
  slackKm = 0
): LatLngPoint {
  if (points.length === 0) return { lat: 0, lng: 0 };
  if (points.length === 1) return points[0];

  const geoTotal = calculatePolylineLengthKm(points);
  if (geoTotal <= 0) return points[0];

  const effectiveTotal = geoTotal + Math.max(0, slackKm);
  const clampedDist = Math.min(effectiveTotal, Math.max(0, targetDistanceKm));
  const scaledTargetKm = effectiveTotal > 0 ? (clampedDist / effectiveTotal) * geoTotal : 0;

  let walked = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const segLen = haversineKm(points[i], points[i + 1]);
    if (walked + segLen >= scaledTargetKm || i === points.length - 2) {
      const ratio = segLen > 0 ? (scaledTargetKm - walked) / segLen : 0;
      return interpolateLatLng(points[i], points[i + 1], ratio);
    }
    walked += segLen;
  }

  return points[points.length - 1];
}

export function buildGoogleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * Finds the nearest projected position along a polyline to a target coordinate.
 */
export function findClosestPointOnPolyline(
  points: LatLngPoint[],
  target: LatLngPoint
): { legIndex: number; ratio: number; projected: LatLngPoint; distanceKm: number } {
  if (points.length === 0) {
    return { legIndex: 0, ratio: 0, projected: target, distanceKm: Infinity };
  }
  if (points.length === 1) {
    return {
      legIndex: 0,
      ratio: 0,
      projected: points[0],
      distanceKm: haversineKm(points[0], target),
    };
  }

  let bestLeg = 0;
  let bestRatio = 0;
  let bestProjected = points[0];
  let bestDist = Infinity;

  const cosLat = Math.cos((target.lat * Math.PI) / 180) || 1;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const ax = a.lng * cosLat;
    const ay = a.lat;
    const bx = b.lng * cosLat;
    const by = b.lat;
    const px = target.lng * cosLat;
    const py = target.lat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const ratio = lenSq > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const projected = interpolateLatLng(a, b, ratio);
    const dist = haversineKm(projected, target);
    if (dist < bestDist) {
      bestDist = dist;
      bestLeg = i;
      bestRatio = ratio;
      bestProjected = projected;
    }
  }

  return { legIndex: bestLeg, ratio: bestRatio, projected: bestProjected, distanceKm: bestDist };
}

/**
 * Splits a polyline into two connected polylines directly along the existing cable geometry
 * (at the nearest projected point on the line) WITHOUT bending or inventing a diagonal detour
 * toward `nodePoint`. The two resulting segments remain connected to the target node logically
 * for splicing inside Data Sambungan Core.
 */
export function splitPolylineAtNode(
  points: LatLngPoint[],
  nodePoint: LatLngPoint
): { firstPoints: LatLngPoint[]; secondPoints: LatLngPoint[]; distanceToLineKm: number } {
  const cleanNode: LatLngPoint = {
    lat: Number(nodePoint.lat.toFixed(6)),
    lng: Number(nodePoint.lng.toFixed(6)),
  };
  const proj = findClosestPointOnPolyline(points, cleanNode);
  const splitPoint: LatLngPoint = {
    lat: Number(proj.projected.lat.toFixed(6)),
    lng: Number(proj.projected.lng.toFixed(6)),
  };
  const firstRaw = points.slice(0, proj.legIndex + 1).map((p) => ({ lat: p.lat, lng: p.lng }));
  const secondRaw = points.slice(proj.legIndex + 1).map((p) => ({ lat: p.lat, lng: p.lng }));

  if (firstRaw.length === 0) firstRaw.push({ lat: points[0].lat, lng: points[0].lng });
  if (secondRaw.length === 0) secondRaw.push({ lat: points[points.length - 1].lat, lng: points[points.length - 1].lng });

  firstRaw.push(splitPoint);
  const secondPoints = [splitPoint, ...secondRaw];

  const dedupe = (arr: LatLngPoint[]) =>
    arr.filter((p, idx) => idx === 0 || Math.abs(p.lat - arr[idx - 1].lat) > 1e-7 || Math.abs(p.lng - arr[idx - 1].lng) > 1e-7);

  let firstPoints = dedupe(firstRaw);
  let secondClean = dedupe(secondPoints);
  if (firstPoints.length < 2) firstPoints = [points[0], splitPoint];
  if (secondClean.length < 2) secondClean = [splitPoint, points[points.length - 1]];

  return {
    firstPoints,
    secondPoints: secondClean,
    distanceToLineKm: proj.distanceKm,
  };
}

/**
 * Reconstructs the continuous ordered node sequence of a list of segment IDs
 * regardless of individual segment drawing directions.
 */
export function buildOrderedRouteNodes(
  segmentIds: string[],
  segments: CableSegment[]
): { nodeSequence: string[]; orderedSegments: CableSegment[] } {
  const segMap = new Map(segments.map((s) => [s.id, s]));
  const uniqueSegs: CableSegment[] = [];
  const seen = new Set<string>();
  for (const id of segmentIds) {
    if (!seen.has(id) && segMap.has(id)) {
      seen.add(id);
      uniqueSegs.push(segMap.get(id)!);
    }
  }

  if (uniqueSegs.length === 0) {
    return { nodeSequence: [], orderedSegments: [] };
  }

  if (uniqueSegs.length === 1) {
    return {
      nodeSequence: [uniqueSegs[0].fromNodeId, uniqueSegs[0].toNodeId],
      orderedSegments: uniqueSegs,
    };
  }

  // Try direct sequential walk first (fast path)
  const tryWalk = (list: CableSegment[]) => {
    const s0 = list[0];
    const s1 = list[1];
    let startNode = s0.fromNodeId;
    let nextNode = s0.toNodeId;
    if (s0.fromNodeId === s1.fromNodeId || s0.fromNodeId === s1.toNodeId) {
      startNode = s0.toNodeId;
      nextNode = s0.fromNodeId;
    }
    const seq: string[] = [startNode, nextNode];
    let curr = nextNode;
    for (let i = 1; i < list.length; i += 1) {
      const seg = list[i];
      if (seg.fromNodeId === curr) {
        curr = seg.toNodeId;
        seq.push(curr);
      } else if (seg.toNodeId === curr) {
        curr = seg.fromNodeId;
        seq.push(curr);
      } else {
        return null;
      }
    }
    return { nodeSequence: seq, orderedSegments: list };
  };

  const direct = tryWalk(uniqueSegs);
  if (direct) return direct;

  // Fallback: reconstruct connected chain order automatically (handles imported/split/unordered segments)
  const adj = new Map<string, CableSegment[]>();
  const addAdj = (nid: string, s: CableSegment) => {
    if (!adj.has(nid)) adj.set(nid, []);
    adj.get(nid)!.push(s);
  };
  for (const s of uniqueSegs) {
    addAdj(s.fromNodeId, s);
    addAdj(s.toNodeId, s);
  }
  const endpoints = Array.from(adj.entries())
    .filter(([, arr]) => arr.length === 1)
    .map(([nid]) => nid);
  if (endpoints.length >= 1) {
    let curr = endpoints[0];
    const visited = new Set<string>();
    const ordered: CableSegment[] = [];
    const seq: string[] = [curr];
    while (ordered.length < uniqueSegs.length) {
      const nextSeg = (adj.get(curr) || []).find((s) => !visited.has(s.id));
      if (!nextSeg) break;
      visited.add(nextSeg.id);
      ordered.push(nextSeg);
      curr = nextSeg.fromNodeId === curr ? nextSeg.toNodeId : nextSeg.fromNodeId;
      seq.push(curr);
    }
    if (ordered.length === uniqueSegs.length) {
      return { nodeSequence: seq, orderedSegments: ordered };
    }
  }

  throw new Error(
    'Terdapat segmen yang tidak terhubung berantai pada jalur ini. Pastikan urutan percabangan (ODC/JB/OLT) benar.'
  );
}

export interface ResolvedChainPlan {
  isOriginOnRoute: boolean;
  isMiddleNode: boolean;
  originIndex: number;
  hasForwardBranch: boolean;
  hasBackwardBranch: boolean;
  forwardTargetNodeId: string | null;
  backwardTargetNodeId: string | null;
  effectiveDirection: TraceDirection;
  activeSegmentIds: string[];
  totalChainKm: number;
  rows: Array<{ segment: CableSegment; startKm: number; endKm: number; reversed: boolean }>;
  error: string | null;
}

/**
 * Resolves the exact sub-chain of segments measured by an OTDR placed at `originNodeId`.
 * - At route start: measures forward along the entire route.
 * - At route end: automatically reverses and measures backward along the entire route.
 * - At a middle node (e.g., OLT Shelter Tebet on DC -> OLT Tebet -> JB Cawang -> Century):
 *   allows shooting either 'forward' (downstream) or 'backward' (upstream) without error!
 */
export function resolveChainPlanFromOrigin(params: {
  originNodeId: string;
  segmentIds: string[];
  segments: CableSegment[];
  direction?: TraceDirection;
}): ResolvedChainPlan {
  const { originNodeId, segmentIds, segments, direction = 'forward' } = params;

  try {
    const { nodeSequence, orderedSegments } = buildOrderedRouteNodes(segmentIds, segments);
    if (orderedSegments.length === 0) {
      return {
        isOriginOnRoute: false,
        isMiddleNode: false,
        originIndex: -1,
        hasForwardBranch: false,
        hasBackwardBranch: false,
        forwardTargetNodeId: null,
        backwardTargetNodeId: null,
        effectiveDirection: 'forward',
        activeSegmentIds: [],
        totalChainKm: 0,
        rows: [],
        error: 'Belum ada segmen pada jalur aktif.',
      };
    }

    const originIndex = nodeSequence.indexOf(originNodeId);
    if (originIndex === -1) {
      return {
        isOriginOnRoute: false,
        isMiddleNode: false,
        originIndex: -1,
        hasForwardBranch: false,
        hasBackwardBranch: false,
        forwardTargetNodeId: null,
        backwardTargetNodeId: null,
        effectiveDirection: direction,
        activeSegmentIds: orderedSegments.map((s) => s.id),
        totalChainKm: Number(orderedSegments.reduce((acc, s) => acc + s.lengthKm, 0).toFixed(4)),
        rows: [],
        error:
          'Titik asal ukur OTDR yang dipilih tidak berada pada jalur ini. Pilih node yang dilewati rute atau gunakan tab Rangkai Cabang Manual.',
      };
    }

    const hasForwardBranch = originIndex < orderedSegments.length;
    const hasBackwardBranch = originIndex > 0;
    const isMiddleNode = hasForwardBranch && hasBackwardBranch;

    let effectiveDirection: TraceDirection = direction;
    if (!hasForwardBranch && hasBackwardBranch) effectiveDirection = 'backward';
    else if (hasForwardBranch && !hasBackwardBranch) effectiveDirection = 'forward';

    const sliceSegs =
      effectiveDirection === 'forward'
        ? orderedSegments.slice(originIndex)
        : orderedSegments.slice(0, originIndex).reverse();

    let currNode = originNodeId;
    let cumulativeKm = 0;
    const rows: ResolvedChainPlan['rows'] = [];

    for (const seg of sliceSegs) {
      const reversed = seg.toNodeId === currNode;
      currNode = reversed ? seg.fromNodeId : seg.toNodeId;
      const startKm = cumulativeKm;
      const endKm = startKm + Number(seg.lengthKm);
      rows.push({ segment: seg, startKm, endKm, reversed });
      cumulativeKm = endKm;
    }

    return {
      isOriginOnRoute: true,
      isMiddleNode,
      originIndex,
      hasForwardBranch,
      hasBackwardBranch,
      forwardTargetNodeId: hasForwardBranch ? nodeSequence[nodeSequence.length - 1] : null,
      backwardTargetNodeId: hasBackwardBranch ? nodeSequence[0] : null,
      effectiveDirection,
      activeSegmentIds: sliceSegs.map((s) => s.id),
      totalChainKm: Number(cumulativeKm.toFixed(4)),
      rows,
      error: null,
    };
  } catch (err) {
    return {
      isOriginOnRoute: false,
      isMiddleNode: false,
      originIndex: -1,
      hasForwardBranch: false,
      hasBackwardBranch: false,
      forwardTargetNodeId: null,
      backwardTargetNodeId: null,
      effectiveDirection: direction,
      activeSegmentIds: [],
      totalChainKm: 0,
      rows: [],
      error: err instanceof Error ? err.message : 'Gagal menganalisis rantai segmen.',
    };
  }
}

/**
 * Strictly computes chained multi-segment length and OTDR cut coordinate
 * starting from `originNodeId` (supports start node, end node reverse, AND middle node forward/backward).
 * Segments NOT on the active measured direction are never counted.
 */
export function traceOtdrCutAlongChain(params: {
  originNodeId: string;
  segmentIds: string[];
  otdrDistanceKm: number;
  nodes: NetworkNode[];
  segments: CableSegment[];
  routeId?: string | null;
  routeName?: string;
  direction?: TraceDirection;
}): TraceResult {
  const {
    originNodeId,
    segmentIds,
    otdrDistanceKm,
    nodes,
    segments,
    routeId = null,
    routeName = 'Jalur Kustom',
    direction = 'forward',
  } = params;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const originNode = nodeMap.get(originNodeId);
  if (!originNode) {
    throw new Error('Node titik asal OTDR tidak ditemukan.');
  }

  const plan = resolveChainPlanFromOrigin({
    originNodeId,
    segmentIds,
    segments,
    direction,
  });

  if (plan.error || plan.rows.length === 0) {
    throw new Error(plan.error || 'Tidak ada segmen valid pada jalur aktif.');
  }

  let walkNodeId = originNode.id;
  const orderedChains = plan.rows.map((row) => {
    const rawPts = row.segment.points;
    const startNodeObj = nodeMap.get(walkNodeId);
    const nextNodeId = row.segment.fromNodeId === walkNodeId ? row.segment.toNodeId : row.segment.fromNodeId;
    const endNodeObj = nodeMap.get(nextNodeId);

    // Orient the actual polyline geometry by physical proximity to the walking start node (`originNodeId` outward).
    // This guarantees 0.000 KM ALWAYS starts at the OTDR origin even if drawn manually backwards or imported via KMZ/KML.
    let pointsReversed = row.reversed;
    if (rawPts.length >= 2 && startNodeObj) {
      const distToFirst = haversineKm({ lat: startNodeObj.lat, lng: startNodeObj.lng }, rawPts[0]);
      const distToLast = haversineKm({ lat: startNodeObj.lat, lng: startNodeObj.lng }, rawPts[rawPts.length - 1]);
      if (Math.abs(distToFirst - distToLast) > 1e-5) {
        pointsReversed = distToLast < distToFirst;
      }
    }

    const directedPoints = pointsReversed ? [...rawPts].reverse() : [...rawPts];
    walkNodeId = nextNodeId;

    return {
      segment: row.segment,
      points: directedPoints,
      reversed: pointsReversed,
      fromNodeName: startNodeObj?.name ?? (row.reversed ? row.segment.toNodeId : row.segment.fromNodeId),
      toNodeName: endNodeObj?.name ?? (row.reversed ? row.segment.fromNodeId : row.segment.toNodeId),
      startKm: row.startKm,
      endKm: row.endKm,
    };
  });

  const totalChainKm = plan.totalChainKm;
  const clampedOtdr = Math.max(0, otdrDistanceKm);
  const outOfRange = clampedOtdr > totalChainKm;

  let chosen = orderedChains[orderedChains.length - 1];
  for (const item of orderedChains) {
    if (clampedOtdr <= item.endKm) {
      chosen = item;
      break;
    }
  }

  const offsetInsideSegmentKm = Number(
    Math.min(chosen.segment.lengthKm, Math.max(0, clampedOtdr - chosen.startKm)).toFixed(4)
  );

  const cutPoint = findOrderedPointAlongPolyline(
    chosen.points,
    offsetInsideSegmentKm,
    chosen.segment.slackKm
  );

  let nearestNode: TraceResult['nearestNode'] = null;
  for (const node of nodes) {
    const dist = haversineKm(cutPoint, { lat: node.lat, lng: node.lng });
    if (!nearestNode || dist < nearestNode.distanceKm) {
      nearestNode = {
        id: node.id,
        code: node.code,
        name: node.name,
        distanceKm: Number(dist.toFixed(3)),
      };
    }
  }

  return {
    originNodeId: originNode.id,
    originNodeName: originNode.name,
    routeId,
    routeName,
    direction: plan.effectiveDirection,
    otdrDistanceKm: Number(clampedOtdr.toFixed(4)),
    totalChainKm,
    outOfRange,
    segmentsBreakdown: orderedChains.map((c) => ({
      segmentId: c.segment.id,
      code: c.segment.code,
      name: c.segment.name,
      fromNodeName: c.fromNodeName,
      toNodeName: c.toNodeName,
      lengthKm: Number(c.segment.lengthKm.toFixed(3)),
      cumulativeStartKm: Number(c.startKm.toFixed(3)),
      cumulativeEndKm: Number(c.endKm.toFixed(3)),
      isCutHere: c.segment.id === chosen.segment.id,
      reversed: c.reversed,
    })),
    cutSegmentId: chosen.segment.id,
    cutSegmentCode: chosen.segment.code,
    cutSegmentName: chosen.segment.name,
    offsetInsideSegmentKm,
    lat: cutPoint.lat,
    lng: cutPoint.lng,
    googleMapsUrl: buildGoogleMapsUrl(cutPoint.lat, cutPoint.lng),
    nearestNode,
  };
}

/**
 * Automatically discovers up to `maxPaths` loop-free connected paths between `originNodeId` and `targetNodeId`
 * using Yen's K-shortest simple paths over undirected cable segments.
 * Supports optional `viaNodeId` waypoint filtering and `excludedSegmentIds` for branched/ring networks.
 */
export function findAutoConnectedPaths(params: {
  originNodeId: string;
  targetNodeId: string;
  segments: CableSegment[];
  viaNodeId?: string | null;
  excludedSegmentIds?: string[];
  splices?: CoreSplice[];
  maxPaths?: number;
}): AutoPathCandidate[] {
  const origin = String(params.originNodeId || '').trim();
  const target = String(params.targetNodeId || '').trim();
  const via = params.viaNodeId ? String(params.viaNodeId).trim() : '';
  const limit = Math.min(8, Math.max(1, Number(params.maxPaths) || 5));

  if (!origin || !target || origin === target) return [];

  const excludedSet = new Set((params.excludedSegmentIds || []).map((id) => String(id)));
  const adj = new Map<string, Array<{ seg: CableSegment; to: string }>>();
  const segById = new Map<string, CableSegment>();

  const addAdj = (nid: string, seg: CableSegment, neighbor: string) => {
    if (!adj.has(nid)) adj.set(nid, []);
    adj.get(nid)!.push({ seg, to: neighbor });
  };

  for (const s of params.segments || []) {
    const sid = String(s.id);
    const a = String(s.fromNodeId);
    const b = String(s.toNodeId);
    if (!a || !b || a === b || excludedSet.has(sid)) continue;
    segById.set(sid, s);
    addAdj(a, s, b);
    addAdj(b, s, a);
  }

  // Build splice transition lookup: `${nodeId}|${segMin}|${segMax}`
  const splicePairSet = new Set<string>();
  for (const sp of params.splices || []) {
    if (sp.status === 'cut' || sp.status === 'spare') continue;
    const sa = String(sp.segmentAId);
    const sb = String(sp.segmentBId);
    const pairKey = sa < sb ? `${sp.nodeId}|${sa}|${sb}` : `${sp.nodeId}|${sb}|${sa}`;
    splicePairSet.add(pairKey);
  }

  type RawPath = { nodeIds: string[]; segmentIds: string[]; totalLengthKm: number };

  const sumKm = (segIds: string[]) =>
    Number(
      segIds.reduce((sum, id) => sum + (Number(segById.get(id)?.lengthKm) || 0), 0).toFixed(4)
    );

  const dijkstra = (
    start: string,
    end: string,
    bannedNodes: Set<string>,
    bannedEdges: Set<string>
  ): RawPath | null => {
    if (start === end) return { nodeIds: [start], segmentIds: [], totalLengthKm: 0 };
    const dist = new Map<string, number>([[start, 0]]);
    const prev = new Map<string, { from: string; segId: string }>();
    const visited = new Set<string>();
    const queue: Array<{ id: string; d: number }> = [{ id: start, d: 0 }];

    while (queue.length > 0) {
      let bestIdx = 0;
      for (let i = 1; i < queue.length; i += 1) {
        if (queue[i].d < queue[bestIdx].d) bestIdx = i;
      }
      const curr = queue.splice(bestIdx, 1)[0];
      if (visited.has(curr.id)) continue;
      visited.add(curr.id);
      if (curr.id === end) break;

      const neighbors = adj.get(curr.id) || [];
      for (const edge of neighbors) {
        const sid = String(edge.seg.id);
        if (bannedEdges.has(sid) || bannedNodes.has(edge.to) || visited.has(edge.to)) continue;
        const w = Math.max(0.0001, Number(edge.seg.lengthKm) || 0.0001);
        const nd = curr.d + w;
        if (nd < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, nd);
          prev.set(edge.to, { from: curr.id, segId: sid });
          queue.push({ id: edge.to, d: nd });
        }
      }
    }

    if (!dist.has(end)) return null;
    const nodeIds: string[] = [];
    const segmentIds: string[] = [];
    let walk = end;
    while (walk !== start) {
      nodeIds.push(walk);
      const step = prev.get(walk);
      if (!step) return null;
      segmentIds.push(step.segId);
      walk = step.from;
    }
    nodeIds.push(start);
    nodeIds.reverse();
    segmentIds.reverse();
    return { nodeIds, segmentIds, totalLengthKm: sumKm(segmentIds) };
  };

  const yenKShortest = (
    start: string,
    end: string,
    kMax: number,
    extraBannedNodes: Set<string> = new Set()
  ): RawPath[] => {
    const first = dijkstra(start, end, extraBannedNodes, new Set());
    if (!first) return [];
    const found: RawPath[] = [first];
    const seenKeys = new Set<string>([first.segmentIds.join('|')]);
    const candidates: RawPath[] = [];
    const candKeys = new Set<string>();

    for (let k = 1; k < kMax; k += 1) {
      const prevPath = found[k - 1];
      for (let i = 0; i < prevPath.segmentIds.length; i += 1) {
        const spurNode = prevPath.nodeIds[i];
        const rootNodes = prevPath.nodeIds.slice(0, i + 1);
        const rootSegs = prevPath.segmentIds.slice(0, i);

        const bannedNodes = new Set(extraBannedNodes);
        for (let r = 0; r < rootNodes.length - 1; r += 1) {
          bannedNodes.add(rootNodes[r]);
        }

        const bannedEdges = new Set<string>();
        for (const p of found) {
          if (p.segmentIds.length > i) {
            let samePrefix = true;
            for (let r = 0; r < i; r += 1) {
              if (p.segmentIds[r] !== rootSegs[r]) {
                samePrefix = false;
                break;
              }
            }
            if (samePrefix) bannedEdges.add(p.segmentIds[i]);
          }
        }

        const spurPath = dijkstra(spurNode, end, bannedNodes, bannedEdges);
        if (!spurPath) continue;

        const totalNodeIds = rootNodes.slice(0, -1).concat(spurPath.nodeIds);
        const totalSegIds = rootSegs.concat(spurPath.segmentIds);
        const key = totalSegIds.join('|');
        if (seenKeys.has(key) || candKeys.has(key)) continue;

        candKeys.add(key);
        candidates.push({
          nodeIds: totalNodeIds,
          segmentIds: totalSegIds,
          totalLengthKm: sumKm(totalSegIds),
        });
      }

      if (candidates.length === 0) break;
      candidates.sort((a, b) => a.totalLengthKm - b.totalLengthKm);
      const nextBest = candidates.shift()!;
      seenKeys.add(nextBest.segmentIds.join('|'));
      found.push(nextBest);
    }

    return found;
  };

  let rawPaths: RawPath[] = [];
  if (via && via !== origin && via !== target) {
    const firstLegs = yenKShortest(origin, via, 3, new Set([target]));
    const secondLegs = yenKShortest(via, target, 3, new Set([origin]));
    const combinedSeen = new Set<string>();
    for (const f of firstLegs) {
      for (const s of secondLegs) {
        const fInterior = new Set(f.nodeIds.slice(0, -1));
        if (s.nodeIds.slice(1).some((nid) => fInterior.has(nid))) continue;
        const fSegSet = new Set(f.segmentIds);
        if (s.segmentIds.some((sid) => fSegSet.has(sid))) continue;
        const segIds = f.segmentIds.concat(s.segmentIds);
        const key = segIds.join('|');
        if (combinedSeen.has(key)) continue;
        combinedSeen.add(key);
        rawPaths.push({
          nodeIds: f.nodeIds.slice(0, -1).concat(s.nodeIds),
          segmentIds: segIds,
          totalLengthKm: sumKm(segIds),
        });
      }
    }
    rawPaths.sort((a, b) => a.totalLengthKm - b.totalLengthKm);
    rawPaths = rawPaths.slice(0, limit);
  } else {
    rawPaths = yenKShortest(origin, target, limit);
  }

  return rawPaths.map((p, idx) => {
    const totalTransitions = Math.max(0, p.segmentIds.length - 1);
    let splicedTransitions = 0;
    for (let i = 0; i < totalTransitions; i += 1) {
      const jointNodeId = p.nodeIds[i + 1];
      const sa = p.segmentIds[i];
      const sb = p.segmentIds[i + 1];
      const pairKey = sa < sb ? `${jointNodeId}|${sa}|${sb}` : `${jointNodeId}|${sb}|${sa}`;
      if (splicePairSet.has(pairKey)) splicedTransitions += 1;
    }
    return {
      id: `auto-${idx + 1}-${p.segmentIds.join('_').slice(0, 48)}`,
      segmentIds: p.segmentIds,
      nodeIds: p.nodeIds,
      totalLengthKm: p.totalLengthKm,
      segmentCount: p.segmentIds.length,
      splicedTransitions,
      totalTransitions,
      hasFullSpliceContinuity: totalTransitions > 0 && splicedTransitions === totalTransitions,
    };
  });
}

/**
 * Generates a downloadable KML file containing all nodes and cable segments.
 */
export function exportNetworkToKml(nodes: NetworkNode[], segments: CableSegment[]): string {
  const escapeXml = (str: string) =>
    String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&apos;');

  const nodePlacemarks = nodes
    .map(
      (n) => `    <Placemark>
      <name>${escapeXml(n.code)} - ${escapeXml(n.name)}</name>
      <description>${escapeXml(`Tipe: ${n.type} | ${n.address}`)}</description>
      <Point>
        <coordinates>${n.lng},${n.lat},0</coordinates>
      </Point>
    </Placemark>`
    )
    .join('\n');

  const segPlacemarks = segments
    .map((s) => {
      const coords = s.points.map((p) => `${p.lng},${p.lat},0`).join(' ');
      return `    <Placemark>
      <name>${escapeXml(s.code)} - ${escapeXml(s.name)}</name>
      <description>${escapeXml(`Tipe: ${s.cableType} | Kapasitas: ${s.cableCapacity}C | Panjang: ${s.lengthKm.toFixed(3)} KM`)}</description>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${coords}</coordinates>
      </LineString>
    </Placemark>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>tracer_fiber_cut_export</name>
    <Folder>
      <name>Titik Node (DC / OLT / ODC / JB)</name>
${nodePlacemarks}
    </Folder>
    <Folder>
      <name>Segmen Kabel Fiber Optik</name>
${segPlacemarks}
    </Folder>
  </Document>
</kml>`;
}
