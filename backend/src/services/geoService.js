'use strict';

const FIBER_COLORS = [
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

const EARTH_RADIUS_KM = 6371.0088;

function getFiberColorInfo(indexOneBased) {
  const zero = Math.max(0, indexOneBased - 1);
  const tubeIdx = Math.floor(zero / 12) % 12;
  const coreIdx = zero % 12;
  return {
    tubeNumber: Math.floor(zero / 12) + 1,
    tubeColor: FIBER_COLORS[tubeIdx].idName,
    coreColor: FIBER_COLORS[coreIdx].idName,
  };
}

function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function calculatePolylineLengthKm(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    total += haversineKm(points[i], points[i + 1]);
  }
  return Number(total.toFixed(4));
}

function interpolateLatLng(a, b, ratio) {
  const clamped = Math.min(1, Math.max(0, ratio));
  return {
    lat: Number((a.lat + (b.lat - a.lat) * clamped).toFixed(6)),
    lng: Number((a.lng + (b.lng - a.lng) * clamped).toFixed(6)),
  };
}

function findOrderedPointAlongPolyline(points, targetDistanceKm, slackKm) {
  if (!points || points.length === 0) return { lat: 0, lng: 0 };
  if (points.length === 1) return points[0];
  const geoTotal = calculatePolylineLengthKm(points);
  if (geoTotal <= 0) return points[0];

  const effectiveTotal = geoTotal + Math.max(0, Number(slackKm) || 0);
  const clampedDist = Math.min(effectiveTotal, Math.max(0, targetDistanceKm));
  const scaledTargetKm = effectiveTotal > 0 ? (clampedDist / effectiveTotal) * geoTotal : 0;

  let walked = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const leg = haversineKm(points[i], points[i + 1]);
    if (walked + leg >= scaledTargetKm || i === points.length - 2) {
      const ratio = leg > 0 ? (scaledTargetKm - walked) / leg : 0;
      return interpolateLatLng(points[i], points[i + 1], ratio);
    }
    walked += leg;
  }
  return points[points.length - 1];
}

function buildGoogleMapsUrl(lat, lng) {
  return `https://www.google.com/maps?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

function buildOrderedRouteNodes(segmentIds, segments) {
  const segMap = new Map(segments.map((s) => [String(s.id), s]));
  const uniqueSegs = [];
  const seen = new Set();
  for (const rawId of segmentIds) {
    const id = String(rawId);
    if (!seen.has(id) && segMap.has(id)) {
      seen.add(id);
      uniqueSegs.push(segMap.get(id));
    }
  }
  if (uniqueSegs.length === 0) return { nodeSequence: [], orderedSegments: [] };
  if (uniqueSegs.length === 1) {
    return {
      nodeSequence: [String(uniqueSegs[0].fromNodeId), String(uniqueSegs[0].toNodeId)],
      orderedSegments: uniqueSegs,
    };
  }

  const tryWalk = (list) => {
    const s0 = list[0];
    const s1 = list[1];
    let startNode = String(s0.fromNodeId);
    let nextNode = String(s0.toNodeId);
    if (startNode === String(s1.fromNodeId) || startNode === String(s1.toNodeId)) {
      startNode = String(s0.toNodeId);
      nextNode = String(s0.fromNodeId);
    }
    const seq = [startNode, nextNode];
    let curr = nextNode;
    for (let i = 1; i < list.length; i += 1) {
      const seg = list[i];
      if (String(seg.fromNodeId) === curr) {
        curr = String(seg.toNodeId);
        seq.push(curr);
      } else if (String(seg.toNodeId) === curr) {
        curr = String(seg.fromNodeId);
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
  const adj = new Map();
  const addAdj = (nid, s) => {
    if (!adj.has(nid)) adj.set(nid, []);
    adj.get(nid).push(s);
  };
  for (const s of uniqueSegs) {
    addAdj(String(s.fromNodeId), s);
    addAdj(String(s.toNodeId), s);
  }
  const endpoints = Array.from(adj.entries())
    .filter(([, arr]) => arr.length === 1)
    .map(([nid]) => nid);
  if (endpoints.length >= 1) {
    let curr = endpoints[0];
    const visited = new Set();
    const ordered = [];
    const seq = [curr];
    while (ordered.length < uniqueSegs.length) {
      const nextSeg = (adj.get(curr) || []).find((s) => !visited.has(String(s.id)));
      if (!nextSeg) break;
      visited.add(String(nextSeg.id));
      ordered.push(nextSeg);
      curr = String(nextSeg.fromNodeId) === curr ? String(nextSeg.toNodeId) : String(nextSeg.fromNodeId);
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

function traceOtdrCutAlongChain({
  originNodeId,
  segmentIds,
  otdrDistanceKm,
  nodes,
  segments,
  routeId = null,
  routeName = 'Jalur Kustom',
  direction = 'forward',
}) {
  const originId = String(originNodeId);
  const nodeMap = new Map(nodes.map((n) => [String(n.id), n]));
  const originNode = nodeMap.get(originId);
  if (!originNode) {
    throw new Error('Node titik asal OTDR tidak ditemukan.');
  }

  const { nodeSequence, orderedSegments } = buildOrderedRouteNodes(segmentIds, segments);
  if (orderedSegments.length === 0) {
    throw new Error('Tidak ada segmen valid pada jalur aktif.');
  }

  const originIndex = nodeSequence.indexOf(originId);
  if (originIndex === -1) {
    throw new Error(
      'Titik asal ukur OTDR yang dipilih tidak berada pada jalur ini. Pilih node yang dilewati rute atau gunakan mode Rangkai Cabang Manual.'
    );
  }

  const hasForward = originIndex < orderedSegments.length;
  const hasBackward = originIndex > 0;
  let effectiveDirection = direction === 'backward' ? 'backward' : 'forward';
  if (!hasForward && hasBackward) effectiveDirection = 'backward';
  else if (hasForward && !hasBackward) effectiveDirection = 'forward';

  const sliceSegs =
    effectiveDirection === 'forward'
      ? orderedSegments.slice(originIndex)
      : orderedSegments.slice(0, originIndex).reverse();

  let currNode = originId;
  let cumulativeKm = 0;
  const orderedChains = [];

  for (const seg of sliceSegs) {
    const startNodeObj = nodeMap.get(currNode);
    const reversedLogical = String(seg.toNodeId) === currNode;
    const nextNodeId = reversedLogical ? String(seg.fromNodeId) : String(seg.toNodeId);
    const endNodeObj = nodeMap.get(nextNodeId);
    currNode = nextNodeId;

    const startKm = cumulativeKm;
    const segLen = Number(seg.lengthKm);
    const endKm = startKm + segLen;

    // Orient actual polyline coordinates by physical Haversine proximity to the walking start node (`originNodeId` outward).
    // Guarantees 0.000 KM always starts from the OTDR origin regardless of manual draw or KMZ/KML import direction.
    let pointsReversed = reversedLogical;
    const rawPts = Array.isArray(seg.points) ? seg.points : [];
    if (rawPts.length >= 2 && startNodeObj) {
      const distToFirst = haversineKm({ lat: Number(startNodeObj.lat), lng: Number(startNodeObj.lng) }, rawPts[0]);
      const distToLast = haversineKm({ lat: Number(startNodeObj.lat), lng: Number(startNodeObj.lng) }, rawPts[rawPts.length - 1]);
      if (Math.abs(distToFirst - distToLast) > 1e-5) {
        pointsReversed = distToLast < distToFirst;
      }
    }

    const directedPoints = pointsReversed ? [...rawPts].reverse() : [...rawPts];
    orderedChains.push({
      segment: seg,
      points: directedPoints,
      reversed: pointsReversed,
      fromNodeName: startNodeObj ? startNodeObj.name : String(reversedLogical ? seg.toNodeId : seg.fromNodeId),
      toNodeName: endNodeObj ? endNodeObj.name : String(reversedLogical ? seg.fromNodeId : seg.toNodeId),
      startKm,
      endKm,
    });
    cumulativeKm = endKm;
  }

  const totalChainKm = Number(cumulativeKm.toFixed(4));
  const clampedOtdr = Math.max(0, Number(otdrDistanceKm) || 0);
  const outOfRange = clampedOtdr > totalChainKm;

  let chosen = orderedChains[orderedChains.length - 1];
  for (const item of orderedChains) {
    if (clampedOtdr <= item.endKm) {
      chosen = item;
      break;
    }
  }

  const offsetInsideSegmentKm = Number(
    Math.min(Number(chosen.segment.lengthKm), Math.max(0, clampedOtdr - chosen.startKm)).toFixed(4)
  );
  const cutPoint = findOrderedPointAlongPolyline(
    chosen.points,
    offsetInsideSegmentKm,
    chosen.segment.slackKm
  );

  let nearestNode = null;
  for (const n of nodes) {
    const dist = haversineKm(cutPoint, { lat: Number(n.lat), lng: Number(n.lng) });
    if (!nearestNode || dist < nearestNode.distanceKm) {
      nearestNode = {
        id: String(n.id),
        code: n.code,
        name: n.name,
        distanceKm: Number(dist.toFixed(3)),
      };
    }
  }

  return {
    originNodeId: String(originNode.id),
    originNodeName: originNode.name,
    routeId: routeId ? String(routeId) : null,
    routeName,
    direction: effectiveDirection,
    otdrDistanceKm: Number(clampedOtdr.toFixed(4)),
    totalChainKm,
    outOfRange,
    segmentsBreakdown: orderedChains.map((c) => ({
      segmentId: String(c.segment.id),
      code: c.segment.code,
      name: c.segment.name,
      fromNodeName: c.fromNodeName,
      toNodeName: c.toNodeName,
      lengthKm: Number(Number(c.segment.lengthKm).toFixed(3)),
      cumulativeStartKm: Number(c.startKm.toFixed(3)),
      cumulativeEndKm: Number(c.endKm.toFixed(3)),
      isCutHere: String(c.segment.id) === String(chosen.segment.id),
      reversed: c.reversed,
    })),
    cutSegmentId: String(chosen.segment.id),
    cutSegmentCode: chosen.segment.code,
    cutSegmentName: chosen.segment.name,
    offsetInsideSegmentKm,
    lat: cutPoint.lat,
    lng: cutPoint.lng,
    googleMapsUrl: buildGoogleMapsUrl(cutPoint.lat, cutPoint.lng),
    nearestNode,
  };
}

function findClosestPointOnPolyline(points, target) {
  if (!Array.isArray(points) || points.length === 0) {
    return { legIndex: 0, ratio: 0, projected: target, distanceKm: Infinity };
  }
  if (points.length === 1) {
    return { legIndex: 0, ratio: 0, projected: points[0], distanceKm: haversineKm(points[0], target) };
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

function splitPolylineAtNode(points, nodePoint) {
  const cleanNode = {
    lat: Number(Number(nodePoint.lat).toFixed(6)),
    lng: Number(Number(nodePoint.lng).toFixed(6)),
  };
  const proj = findClosestPointOnPolyline(points, cleanNode);
  const splitPoint = {
    lat: Number(Number(proj.projected.lat).toFixed(6)),
    lng: Number(Number(proj.projected.lng).toFixed(6)),
  };
  const firstRaw = points.slice(0, proj.legIndex + 1).map((p) => ({ lat: p.lat, lng: p.lng }));
  const secondRaw = points.slice(proj.legIndex + 1).map((p) => ({ lat: p.lat, lng: p.lng }));
  if (firstRaw.length === 0) firstRaw.push({ lat: points[0].lat, lng: points[0].lng });
  if (secondRaw.length === 0) secondRaw.push({ lat: points[points.length - 1].lat, lng: points[points.length - 1].lng });
  firstRaw.push(splitPoint);
  const secondRawFull = [splitPoint, ...secondRaw];
  const dedupe = (arr) =>
    arr.filter((p, idx) => idx === 0 || Math.abs(p.lat - arr[idx - 1].lat) > 1e-7 || Math.abs(p.lng - arr[idx - 1].lng) > 1e-7);
  let firstPoints = dedupe(firstRaw);
  let secondPoints = dedupe(secondRawFull);
  if (firstPoints.length < 2) firstPoints = [points[0], splitPoint];
  if (secondPoints.length < 2) secondPoints = [splitPoint, points[points.length - 1]];
  return { firstPoints, secondPoints, distanceToLineKm: proj.distanceKm };
}

/**
 * Automatically finds up to `maxPaths` loop-free connected paths between `originNodeId` and `targetNodeId`
 * using Yen's K-shortest simple paths over undirected cable segments.
 * Supports optional `viaNodeId` waypoint filtering and `excludedSegmentIds` for branched/ring networks.
 */
function findAutoConnectedPaths({
  originNodeId,
  targetNodeId,
  segments,
  viaNodeId = null,
  excludedSegmentIds = [],
  splices = [],
  maxPaths = 5,
}) {
  const origin = String(originNodeId || '').trim();
  const target = String(targetNodeId || '').trim();
  const via = viaNodeId ? String(viaNodeId).trim() : '';
  const limit = Math.min(8, Math.max(1, Number(maxPaths) || 5));

  if (!origin || !target || origin === target) return [];

  const excludedSet = new Set((excludedSegmentIds || []).map((id) => String(id)));
  const adj = new Map();
  const segById = new Map();

  const addAdj = (nid, seg, neighbor) => {
    if (!adj.has(nid)) adj.set(nid, []);
    adj.get(nid).push({ seg, to: neighbor });
  };

  for (const s of segments || []) {
    const sid = String(s.id);
    const a = String(s.fromNodeId);
    const b = String(s.toNodeId);
    if (!a || !b || a === b || excludedSet.has(sid)) continue;
    segById.set(sid, s);
    addAdj(a, s, b);
    addAdj(b, s, a);
  }

  // Build splice transition lookup: `${nodeId}|${segMin}|${segMax}`
  const splicePairSet = new Set();
  for (const sp of splices || []) {
    if (sp.status === 'cut' || sp.status === 'spare') continue;
    const sa = String(sp.segmentAId);
    const sb = String(sp.segmentBId);
    const pairKey = sa < sb ? `${String(sp.nodeId)}|${sa}|${sb}` : `${String(sp.nodeId)}|${sb}|${sa}`;
    splicePairSet.add(pairKey);
  }

  const dijkstra = (start, end, bannedNodes, bannedEdges) => {
    if (start === end) return { nodeIds: [start], segmentIds: [], totalLengthKm: 0 };
    const dist = new Map([[start, 0]]);
    const prev = new Map();
    const visited = new Set();
    const queue = [{ id: start, d: 0 }];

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
        if (nd < (dist.has(edge.to) ? dist.get(edge.to) : Infinity)) {
          dist.set(edge.to, nd);
          prev.set(edge.to, { from: curr.id, segId: sid });
          queue.push({ id: edge.to, d: nd });
        }
      }
    }

    if (!dist.has(end)) return null;
    const nodeIds = [];
    const segmentIds = [];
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
    return {
      nodeIds,
      segmentIds,
      totalLengthKm: Number(
        segmentIds.reduce((sum, id) => sum + (Number(segById.get(id) && segById.get(id).lengthKm) || 0), 0).toFixed(4)
      ),
    };
  };

  const yenKShortest = (start, end, kMax, extraBannedNodes = new Set()) => {
    const first = dijkstra(start, end, extraBannedNodes, new Set());
    if (!first) return [];
    const found = [first];
    const seenKeys = new Set([first.segmentIds.join('|')]);
    const candidates = [];
    const candKeys = new Set();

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

        const bannedEdges = new Set();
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

        const totalLengthKm = Number(
          totalSegIds.reduce((sum, id) => sum + (Number(segById.get(id) && segById.get(id).lengthKm) || 0), 0).toFixed(4)
        );
        candKeys.add(key);
        candidates.push({ nodeIds: totalNodeIds, segmentIds: totalSegIds, totalLengthKm });
      }

      if (candidates.length === 0) break;
      candidates.sort((a, b) => a.totalLengthKm - b.totalLengthKm);
      const nextBest = candidates.shift();
      seenKeys.add(nextBest.segmentIds.join('|'));
      found.push(nextBest);
    }

    return found;
  };

  let rawPaths = [];
  if (via && via !== origin && via !== target) {
    const firstLegs = yenKShortest(origin, via, 3, new Set([target]));
    const secondLegs = yenKShortest(via, target, 3, new Set([origin]));
    const combinedSeen = new Set();
    for (const f of firstLegs) {
      for (const s of secondLegs) {
        const fInterior = new Set(f.nodeIds.slice(0, -1));
        const hasNodeOverlap = s.nodeIds.slice(1).some((nid) => fInterior.has(nid));
        if (hasNodeOverlap) continue;
        const fSegSet = new Set(f.segmentIds);
        if (s.segmentIds.some((sid) => fSegSet.has(sid))) continue;
        const segIds = f.segmentIds.concat(s.segmentIds);
        const key = segIds.join('|');
        if (combinedSeen.has(key)) continue;
        combinedSeen.add(key);
        const totalLengthKm = Number(
          segIds.reduce((sum, id) => sum + (Number(segById.get(id) && segById.get(id).lengthKm) || 0), 0).toFixed(4)
        );
        rawPaths.push({
          nodeIds: f.nodeIds.slice(0, -1).concat(s.nodeIds),
          segmentIds: segIds,
          totalLengthKm,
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

module.exports = {
  FIBER_COLORS,
  getFiberColorInfo,
  haversineKm,
  calculatePolylineLengthKm,
  buildGoogleMapsUrl,
  findClosestPointOnPolyline,
  splitPolylineAtNode,
  findAutoConnectedPaths,
  traceOtdrCutAlongChain,
};
