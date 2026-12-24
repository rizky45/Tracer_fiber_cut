import React, { useEffect, useState } from 'react';
import { X, Save, MapPin, Cable } from 'lucide-react';
import type { CableSegment, NetworkNode, NodeType, SegmentStatus } from '../types.ts';

export type QuickEditTarget =
  | { kind: 'node'; node: NetworkNode }
  | { kind: 'segment'; segment: CableSegment };

interface QuickEditEntityModalProps {
  target: QuickEditTarget;
  nodes: NetworkNode[];
  onClose: () => void;
  onSaveNode: (
    id: string,
    payload: {
      code: string;
      name: string;
      type: NodeType;
      lat: number;
      lng: number;
      address: string;
      description: string;
    }
  ) => Promise<void>;
  onSaveSegment: (
    id: string,
    payload: {
      code: string;
      name: string;
      fromNodeId: string;
      toNodeId: string;
      snapEndpoints: boolean;
      cableType: CableSegment['cableType'];
      installationType: CableSegment['installationType'];
      cableCapacity: number;
      status: SegmentStatus;
      slackKm: number;
      notes: string;
    }
  ) => Promise<void>;
}

export function QuickEditEntityModal({
  target,
  nodes,
  onClose,
  onSaveNode,
  onSaveSegment,
}: QuickEditEntityModalProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Node fields
  const [nodeCode, setNodeCode] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [nodeType, setNodeType] = useState<NodeType>('JB');
  const [nodeLat, setNodeLat] = useState('0');
  const [nodeLng, setNodeLng] = useState('0');
  const [nodeAddress, setNodeAddress] = useState('');
  const [nodeDesc, setNodeDesc] = useState('');

  // Segment fields
  const [segCode, setSegCode] = useState('');
  const [segName, setSegName] = useState('');
  const [segFrom, setSegFrom] = useState('');
  const [segTo, setSegTo] = useState('');
  const [segSnap, setSegSnap] = useState(false);
  const [segType, setSegType] = useState<CableSegment['cableType']>('Backbone');
  const [segInstall, setSegInstall] = useState<CableSegment['installationType']>('Aerial');
  const [segCap, setSegCap] = useState('24');
  const [segStatus, setSegStatus] = useState<SegmentStatus>('active');
  const [segSlack, setSegSlack] = useState('0');
  const [segNotes, setSegNotes] = useState('');

  useEffect(() => {
    setError(null);
    if (target.kind === 'node') {
      const n = target.node;
      setNodeCode(n.code);
      setNodeName(n.name);
      setNodeType(n.type);
      setNodeLat(String(n.lat));
      setNodeLng(String(n.lng));
      setNodeAddress(n.address || '');
      setNodeDesc(n.description || '');
    } else {
      const s = target.segment;
      setSegCode(s.code);
      setSegName(s.name);
      setSegFrom(s.fromNodeId);
      setSegTo(s.toNodeId);
      setSegSnap(false);
      setSegType(s.cableType);
      setSegInstall(s.installationType);
      setSegCap(String(s.cableCapacity));
      setSegStatus(s.status);
      setSegSlack(String(s.slackKm || 0));
      setSegNotes(s.notes || '');
    }
  }, [target]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (target.kind === 'node') {
        const lat = Number(nodeLat);
        const lng = Number(nodeLng);
        if (!nodeCode.trim() || !nodeName.trim()) {
          setError('Kode dan nama node wajib diisi.');
          setSaving(false);
          return;
        }
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
          setError('Koordinat Lat (-90..90) dan Lng (-180..180) harus valid.');
          setSaving(false);
          return;
        }
        await onSaveNode(target.node.id, {
          code: nodeCode.trim(),
          name: nodeName.trim(),
          type: nodeType,
          lat,
          lng,
          address: nodeAddress.trim(),
          description: nodeDesc.trim(),
        });
      } else {
        if (!segCode.trim() || !segName.trim()) {
          setError('Kode dan nama segmen wajib diisi.');
          setSaving(false);
          return;
        }
        const cap = Math.max(2, Math.min(288, Math.round(Number(segCap) || 24)));
        await onSaveSegment(target.segment.id, {
          code: segCode.trim(),
          name: segName.trim(),
          fromNodeId: segFrom,
          toNodeId: segTo,
          snapEndpoints: segSnap,
          cableType: segType,
          installationType: segInstall,
          cableCapacity: cap,
          status: segStatus,
          slackKm: Math.max(0, Number(segSlack) || 0),
          notes: segNotes.trim(),
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4">
      <div className="w-full max-w-lg bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {target.kind === 'node' ? (
              <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <Cable className="w-4 h-4 text-sky-700 shrink-0" />
            )}
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {target.kind === 'node'
                ? `Edit / Ganti Nama Node (${target.node.code})`
                : `Edit / Ganti Nama Segmen (${target.segment.code})`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg cursor-pointer"
            aria-label="Tutup modal edit"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-xs">
          {error && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700">
              {error}
            </div>
          )}

          {target.kind === 'node' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kode Node</label>
                  <input
                    type="text"
                    required
                    value={nodeCode}
                    onChange={(e) => setNodeCode(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Nama Node</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={nodeName}
                    onChange={(e) => setNodeName(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tipe Node</label>
                  <select
                    value={nodeType}
                    onChange={(e) => setNodeType(e.target.value as NodeType)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  >
                    <option value="DC">DC</option>
                    <option value="OLT">OLT</option>
                    <option value="ODC">ODC</option>
                    <option value="JB">JB (Joint Box / Closure)</option>
                    <option value="SHELTER">SHELTER</option>
                    <option value="CABANG">CABANG</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Latitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={nodeLat}
                    onChange={(e) => setNodeLat(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Longitude</label>
                  <input
                    type="number"
                    step="0.000001"
                    required
                    value={nodeLng}
                    onChange={(e) => setNodeLng(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Alamat / Lokasi</label>
                <input
                  type="text"
                  value={nodeAddress}
                  onChange={(e) => setNodeAddress(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  placeholder="Nama jalan, patokan, atau area"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Deskripsi / Catatan</label>
                <input
                  type="text"
                  value={nodeDesc}
                  onChange={(e) => setNodeDesc(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kode Segmen</label>
                  <input
                    type="text"
                    required
                    value={segCode}
                    onChange={(e) => setSegCode(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Nama Segmen</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={segName}
                    onChange={(e) => setSegName(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Node Awal (Dari)</label>
                  <select
                    value={segFrom}
                    onChange={(e) => setSegFrom(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Node Akhir (Ke)</label>
                  <select
                    value={segTo}
                    onChange={(e) => setSegTo(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        [{n.type}] {n.code} — {n.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tipe Kabel</label>
                  <select
                    value={segType}
                    onChange={(e) => setSegType(e.target.value as CableSegment['cableType'])}
                    className="w-full px-2 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  >
                    <option value="Backbone">Backbone</option>
                    <option value="Feeder">Feeder</option>
                    <option value="Branch">Branch</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Instalasi</label>
                  <select
                    value={segInstall}
                    onChange={(e) => setSegInstall(e.target.value as CableSegment['installationType'])}
                    className="w-full px-2 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  >
                    <option value="Aerial">Aerial</option>
                    <option value="Underground">Underground</option>
                    <option value="Duct">Duct</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={segStatus}
                    onChange={(e) => setSegStatus(e.target.value as SegmentStatus)}
                    className="w-full px-2 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  >
                    <option value="active">Aktif</option>
                    <option value="warning">Redaman Tinggi</option>
                    <option value="cut">Putus</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kapasitas Core</label>
                  <input
                    type="number"
                    min={2}
                    max={288}
                    value={segCap}
                    onChange={(e) => setSegCap(e.target.value)}
                    className="w-full px-2.5 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Slack / Coil (KM)</label>
                  <input
                    type="number"
                    step="0.001"
                    min={0}
                    value={segSlack}
                    onChange={(e) => setSegSlack(e.target.value)}
                    className="w-full px-2.5 py-2 font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Catatan</label>
                  <input
                    type="text"
                    value={segNotes}
                    onChange={(e) => setSegNotes(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-600 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={segSnap}
                  onChange={(e) => setSegSnap(e.target.checked)}
                />
                <span>Tarik ujung garis otomatis ke koordinat Node Awal/Akhir (centang jika diperlukan)</span>
              </label>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
