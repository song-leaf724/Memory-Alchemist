export type MemoryType = "fact" | "preference" | "experience" | "failure";

export type GovernanceActionType = "keep" | "compress" | "merge" | "forget";

export type MemoryMetadata = {
  taskId?: string;
  callCount: number;
  lastActive: number;
  conflictFlag: boolean;
  tokenCost: number;
};

export type MemoryRecord = {
  id: string;
  content: string;
  type: MemoryType;
  metadata: MemoryMetadata;
  score: number;
  coreFlag: boolean;
  createdAt: number;
  updatedAt: number;
  mergedFrom?: string[];
};

export type RecallLedgerEntry = {
  memoryId: string;
  similarity: number;
  recalledAt: number;
};

export type GovernanceLogEntry = {
  id: string;
  action: GovernanceActionType;
  memoryIds: string[];
  reason: string;
  createdAt: number;
};

export type MemoryAlchemistState = {
  version: 1;
  memories: MemoryRecord[];
  recalls: Record<string, RecallLedgerEntry[]>;
  actions: GovernanceLogEntry[];
};

export type SearchHit = {
  memory: MemoryRecord;
  similarity: number;
  rankScore: number;
};

export type OutcomeSignal = -1 | 0 | 1;

export type PluginConfig = {
  storePath: string;
  syncToMemoryMd: boolean;
  memoryMdPath: string;
  exportTopN: number;
  autoRecall: boolean;
  autoCapture: boolean;
  topK: number;
  alpha: number;
  decayLambda: number;
  recallPoolMultiplier: number;
  similarityWeight: number;
  importanceWeight: number;
  forgetScoreThreshold: number;
  coreScoreThreshold: number;
  coreMinCalls: number;
  compressScoreThreshold: number;
  compressCostThreshold: number;
  mergeSimilarityThreshold: number;
  mergeMinScore: number;
  mergeScoreBonus: number;
  maintenanceIntervalMs: number;
  maxAutoCapturePerTurn: number;
};
