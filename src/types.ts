export type NodeType = 'DC' | 'OLT' | 'ODC' | 'JB' | 'SHELTER' | 'CABANG';

export type SegmentStatus = 'active' | 'warning' | 'cut' | 'maintenance';

export type CoreStatus = 'active' | 'spare' | 'cut' | 'reserved' | 'damaged';

export type IncidentStatus = 'open' | 'dispatch' | 'splicing' | 'resolved';

export type UserRole = 'admin' | 'teknis';

export type TraceDirection = 'forward' | 'backward';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface NetworkNode {
  id: string;
  code: string;
  name: string;
  type: NodeType;
  lat: number;
  lng: number;
  address: string;
  description: string;
  canBeOtdrOrigin: boolean;
  createdAt: string;
}

export interface CableSegment {
  id: string;
  code: string;
  name: string;
  fromNodeId: string;
  toNodeId: string;
  points: LatLngPoint[];
  lengthKm: number; // Auto-calculated via Haversine from points + slack
  slackKm: number;  // Optional coil/loop slack allowance in KM
  cableCapacity: number; // e.g., 12, 24, 48, 96 cores
  cableType: 'Backbone' | 'Feeder' | 'Branch';
  installationType: 'Aerial' | 'Underground' | 'Duct';
  status: SegmentStatus;
  color: string;
  notes: string;
  createdAt: string;
}

export interface BackboneRoute {
  id: string;
  code: string;
  name: string;
  originNodeId: string;
  destinationNodeId: string;
  segmentIds: string[]; // Ordered sequence of segments (e.g., [segA_ODC, segODC_B])
  totalLengthKm: number;
  description: string;
  createdAt: string;
}

export interface FiberCore {
  id: string;
  segmentId: string;
  coreNumber: number;
  tubeNumber: number;
  tubeColor: string;
  coreColor: string;
  status: CoreStatus;
  circuitName: string;
  customerOrLink: string;
  attenuationDb: number | null;
  destinationNote: string;
  updatedAt: string;
}

export interface FiberCutEvent {
  id: string;
  ticketCode: string;
  routeId: string | null;
  originNodeId: string;
  segmentIdsChecked: string[];
  cutSegmentId: string;
  cutSegmentName: string;
  otdrDistanceKm: number;
  totalChainKm: number;
  offsetInsideSegmentKm: number;
  cutLat: number;
  cutLng: number;
  googleMapsUrl: string;
  affectedCores: string;
  status: IncidentStatus;
  severity: 'critical' | 'major' | 'minor';
  technicianName: string;
  rootCause: string;
  actionNotes: string;
  telegramSent: boolean;
  reportedAt: string;
  resolvedAt: string | null;
}

export interface TraceResult {
  originNodeId: string;
  originNodeName: string;
  routeId: string | null;
  routeName: string;
  direction: TraceDirection;
  otdrDistanceKm: number;
  totalChainKm: number;
  outOfRange: boolean;
  segmentsBreakdown: Array<{
    segmentId: string;
    code: string;
    name: string;
    fromNodeName: string;
    toNodeName: string;
    lengthKm: number;
    cumulativeStartKm: number;
    cumulativeEndKm: number;
    isCutHere: boolean;
    reversed: boolean;
  }>;
  cutSegmentId: string;
  cutSegmentCode: string;
  cutSegmentName: string;
  offsetInsideSegmentKm: number;
  lat: number;
  lng: number;
  googleMapsUrl: string;
  nearestNode: {
    id: string;
    code: string;
    name: string;
    distanceKm: number;
  } | null;
}

export interface TelegramConfigPublic {
  configured: boolean;
  chatIdMasked: string;
  botTokenSet: boolean;
  autoAlertOnCut: boolean;
  autoAlertOnResolve: boolean;
  lastSentAt: string | null;
}

export interface AppUserPublic {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuthStateResponse {
  requiresSetup: boolean;
  authenticated: boolean;
  username: string | null;
  fullName: string | null;
  role: UserRole | null;
  envPasswordActive: boolean;
}

export type SpliceStatus = 'spliced' | 'passthrough' | 'drop' | 'cut' | 'spare';

export interface CoreSplice {
  id: string;
  nodeId: string;
  segmentAId: string;
  coreANumber: number;
  segmentBId: string;
  coreBNumber: number;
  trayNumber: number;
  status: SpliceStatus;
  lossDb: number | null;
  notes: string;
  updatedAt: string;
}

export interface DcOtb {
  id: string;
  nodeId: string;
  code: string;
  name: string;
  rackLocation: string;
  portCapacity: number;
  linkedSegmentId: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AutoPathCandidate {
  id: string;
  segmentIds: string[];
  nodeIds: string[];
  totalLengthKm: number;
  segmentCount: number;
  splicedTransitions: number;
  totalTransitions: number;
  hasFullSpliceContinuity: boolean;
}

export interface BootstrapData {
  nodes: NetworkNode[];
  segments: CableSegment[];
  routes: BackboneRoute[];
  cores: FiberCore[];
  splices: CoreSplice[];
  otbs: DcOtb[];
  incidents: FiberCutEvent[];
  telegram: TelegramConfigPublic;
}
