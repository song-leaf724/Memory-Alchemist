import type { OpenClawPluginConfigSchema } from "openclaw/plugin-sdk/memory-core";

import type { PluginConfig } from "./types.js";

const DEFAULTS: PluginConfig = {
  storePath: "~/.openclaw/memory/memory-alchemist.json",
  syncToMemoryMd: true,
  memoryMdPath: "~/.openclaw/workspace/MEMORY.md",
  exportTopN: 20,
  autoRecall: true,
  autoCapture: true,
  topK: 4,
  alpha: 1,
  decayLambda: 0.01,
  recallPoolMultiplier: 4,
  similarityWeight: 0.65,
  importanceWeight: 0.35,
  forgetScoreThreshold: -0.2,
  coreScoreThreshold: 8,
  coreMinCalls: 3,
  compressScoreThreshold: 4,
  compressCostThreshold: 180,
  mergeSimilarityThreshold: 0.9,
  mergeMinScore: 2,
  mergeScoreBonus: 0.5,
  maintenanceIntervalMs: 30000,
  maxAutoCapturePerTurn: 3,
};

export const memoryAlchemistConfigSchema: OpenClawPluginConfigSchema = {
  validate(value) {
    if (value === undefined || value === null) {
      return { ok: true, value: DEFAULTS };
    }
    if (typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, errors: ["plugin config must be an object"] };
    }
    return { ok: true, value };
  },
};

export function resolvePluginConfig(
  rawConfig: Record<string, unknown> | undefined,
  resolvePath: (input: string) => string,
): PluginConfig {
  const config = { ...DEFAULTS, ...(rawConfig ?? {}) } as Record<string, unknown>;

  return {
    storePath: resolvePath(readString(config.storePath, DEFAULTS.storePath)),
    syncToMemoryMd: readBoolean(config.syncToMemoryMd, DEFAULTS.syncToMemoryMd),
    memoryMdPath: resolvePath(readString(config.memoryMdPath, DEFAULTS.memoryMdPath)),
    exportTopN: readPositiveInteger(config.exportTopN, DEFAULTS.exportTopN),
    autoRecall: readBoolean(config.autoRecall, DEFAULTS.autoRecall),
    autoCapture: readBoolean(config.autoCapture, DEFAULTS.autoCapture),
    topK: readPositiveInteger(config.topK, DEFAULTS.topK),
    alpha: readNumber(config.alpha, DEFAULTS.alpha),
    decayLambda: readNumber(config.decayLambda, DEFAULTS.decayLambda),
    recallPoolMultiplier: readPositiveInteger(
      config.recallPoolMultiplier,
      DEFAULTS.recallPoolMultiplier,
    ),
    similarityWeight: readNumber(config.similarityWeight, DEFAULTS.similarityWeight),
    importanceWeight: readNumber(config.importanceWeight, DEFAULTS.importanceWeight),
    forgetScoreThreshold: readNumber(config.forgetScoreThreshold, DEFAULTS.forgetScoreThreshold),
    coreScoreThreshold: readNumber(config.coreScoreThreshold, DEFAULTS.coreScoreThreshold),
    coreMinCalls: readPositiveInteger(config.coreMinCalls, DEFAULTS.coreMinCalls),
    compressScoreThreshold: readNumber(
      config.compressScoreThreshold,
      DEFAULTS.compressScoreThreshold,
    ),
    compressCostThreshold: readPositiveInteger(
      config.compressCostThreshold,
      DEFAULTS.compressCostThreshold,
    ),
    mergeSimilarityThreshold: readNumber(
      config.mergeSimilarityThreshold,
      DEFAULTS.mergeSimilarityThreshold,
    ),
    mergeMinScore: readNumber(config.mergeMinScore, DEFAULTS.mergeMinScore),
    mergeScoreBonus: readNumber(config.mergeScoreBonus, DEFAULTS.mergeScoreBonus),
    maintenanceIntervalMs: readPositiveInteger(
      config.maintenanceIntervalMs,
      DEFAULTS.maintenanceIntervalMs,
    ),
    maxAutoCapturePerTurn: readPositiveInteger(
      config.maxAutoCapturePerTurn,
      DEFAULTS.maxAutoCapturePerTurn,
    ),
  };
}

function readString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : fallback;
}
