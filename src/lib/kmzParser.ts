import JSZip from 'jszip';
import { calculatePolylineLengthKm } from './geo.ts';
import type { LatLngPoint, NodeType } from '../types.ts';

export interface ParsedKmlPoint {
  name: string;
  description: string;
  lat: number;
  lng: number;
  inferredType: NodeType;
}

export interface ParsedKmlLine {
  name: string;
  description: string;
  points: LatLngPoint[];
  lengthKm: number;
}

export interface ParsedGeoFile {
  fileName: string;
  points: ParsedKmlPoint[];
  lines: ParsedKmlLine[];
}

function inferNodeType(name: string, description: string): NodeType {
  const text = `${name} ${description}`.toUpperCase();
  if (text.includes('ODC')) return 'ODC';
  if (text.includes('OLT')) return 'OLT';
  if (text.includes('JB') || text.includes('DOME') || text.includes('JOINT')) return 'JB';
  if (text.includes('SHELTER') || text.includes('BTS') || text.includes('POP')) return 'SHELTER';
  if (text.includes('CABANG') || text.includes('BRANCH')) return 'CABANG';
  if (text.includes('DC') || text.includes('DATACENTER') || text.includes('DATA CENTER')) return 'DC';
  return 'JB';
}

function parseCoordinateTuples(raw: string): LatLngPoint[] {
  const points: LatLngPoint[] = [];
  const tokens = raw.trim().split(/\s+/);
  for (const token of tokens) {
    const parts = token.split(',');
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      points.push({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
    }
  }
  return points;
}

function getDirectText(parent: Element, tagName: string): string {
  const el = parent.getElementsByTagName(tagName)[0];
  return (el?.textContent ?? '').trim();
}

export function parseKmlText(kmlText: string, fileName: string): ParsedGeoFile {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(kmlText, 'application/xml');
  const parseError = xmlDoc.querySelector('parsererror');
  if (parseError) {
    throw new Error('Struktur XML KML tidak valid atau rusak.');
  }

  const placemarks = Array.from(xmlDoc.getElementsByTagName('Placemark'));
  const points: ParsedKmlPoint[] = [];
  const lines: ParsedKmlLine[] = [];

  for (const pm of placemarks) {
    const name = getDirectText(pm, 'name') || 'Tanpa Nama';
    const description = getDirectText(pm, 'description');

    const pointEls = Array.from(pm.getElementsByTagName('Point'));
    for (const ptEl of pointEls) {
      const coordText = getDirectText(ptEl, 'coordinates');
      const coords = parseCoordinateTuples(coordText);
      if (coords.length > 0) {
        points.push({
          name,
          description,
          lat: coords[0].lat,
          lng: coords[0].lng,
          inferredType: inferNodeType(name, description),
        });
      }
    }

    const lineEls = Array.from(pm.getElementsByTagName('LineString'));
    for (const lnEl of lineEls) {
      const coordText = getDirectText(lnEl, 'coordinates');
      const coords = parseCoordinateTuples(coordText);
      if (coords.length >= 2) {
        lines.push({
          name,
          description,
          points: coords,
          lengthKm: calculatePolylineLengthKm(coords),
        });
      }
    }
  }

  if (points.length === 0 && lines.length === 0) {
    throw new Error('Tidak ditemukan Placemark Point atau LineString di dalam file KML/KMZ.');
  }

  return { fileName, points, lines };
}

export async function parseKmzOrKmlFile(file: File): Promise<ParsedGeoFile> {
  const maxBytes = 10 * 1024 * 1024; // 10 MB limit
  if (file.size > maxBytes) {
    throw new Error('Ukuran file maksimal 10 MB.');
  }

  const lower = file.name.toLowerCase();
  if (lower.endsWith('.kml')) {
    const text = await file.text();
    return parseKmlText(text, file.name);
  }

  if (lower.endsWith('.kmz')) {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const kmlEntryName = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.kml'));
    if (!kmlEntryName) {
      throw new Error('Arsip KMZ tidak mengandung file .kml.');
    }
    const kmlEntry = zip.files[kmlEntryName];
    const kmlText = await kmlEntry.async('text');
    return parseKmlText(kmlText, file.name);
  }

  throw new Error('Format file harus .kml atau .kmz');
}
