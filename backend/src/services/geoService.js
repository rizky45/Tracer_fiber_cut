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

  const s0 = uniqueSegs[0];
  const s1 = uniqueSegs[1];
  let startNode = String(s0.fromNodeId);
  let nextNode = String(s0.toNodeId);
  if (
    startNode === String(s1.fromNodeId) ||
    startNode === String(s1.toNodeId)
  ) {
    startNode = String(s0.toNodeId);
    nextNode = String(s0.fromNodeId);
  }

  const nodeSequence = [startNode, nextNode];
  let curr = nextNode;

  for (let i = 1; i < uniqueSegs.length; i += 1) {
    const seg = uniqueSegs[i];
    if (String(seg.fromNodeId) === curr) {
      curr = String(seg.toNodeId);
      nodeSequence.push(curr);
    } else if (String(seg.toNodeId) === curr) {
      curr = String(seg.fromNodeId);
      nodeSequence.push(curr);
    } else {
      throw new Error(
        `Segmen ${seg.code} tidak terhubung berantai dari node aktif. Pastikan urutan percabangan (ODC/JB/OLT) benar.`
      );
    }
  }

  return { nodeSequence, orderedSegments: uniqueSegs };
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
    const reversed = String(seg.toNodeId) === currNode;
    currNode = reversed ? String(seg.fromNodeId) : String(seg.toNodeId);
    const startKm = cumulativeKm;
    const segLen = Number(seg.lengthKm);
    const endKm = startKm + segLen;
    const directedPoints = reversed ? [...seg.points].reverse() : [...seg.points];
    const fromNode = nodeMap.get(reversed ? String(seg.toNodeId) : String(seg.fromNodeId));
    const toNode = nodeMap.get(reversed ? String(seg.fromNodeId) : String(seg.toNodeId));
    orderedChains.push({
      segment: seg,
      points: directedPoints,
      reversed,
      fromNodeName: fromNode ? fromNode.name : String(reversed ? seg.toNodeId : seg.fromNodeId),
      toNodeName: toNode ? toNode.name : String(reversed ? seg.fromNodeId : seg.toNodeId),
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

module.exports = {
  FIBER_COLORS,
  getFiberColorInfo,
  haversineKm,
  calculatePolylineLengthKm,
  buildGoogleMapsUrl,
  traceOtdrCutAlongChain,
};
