import { createId, detectConflict, detectMemoryType, estimateTokenCost, formatRelevantMemories, mergeMemoryContents, now, shouldCapture, sigmoid, similarity, summarizeMemory, tokenize } from "./helpers.js";
import { JsonStateStore } from "./store.js";
import type { GovernanceActionType, MemoryRecord, OutcomeSignal, PluginConfig, SearchHit } from "./types.js";

type RecallResult = {
  injectedContext?: string;
  hits: SearchHit[];
};

type ManualStoreResult = {
  status: "created" | "duplicate";
  memory: MemoryRecord;
};

export class MemoryAlchemistEngine {
  constructor(
    private readonly store: JsonStateStore,
    private readonly config: PluginConfig,
    private readonly logger: {
      info: (message: string) => void;
      warn: (message: string) => void;
    },
  ) {}

  async initialize(): Promise<void> {
    await this.store.initialize();
  }

  async recall(taskId: string, query: string): Promise<RecallResult> {
    const state = await this.store.readState();
    const limit = Math.max(this.config.topK * this.config.recallPoolMultiplier, this.config.topK);
    const ranked = state.memories
      .map((memory) => {
        const semantic = similarity(query, memory.content);
        const rankScore =
          this.config.similarityWeight * semantic +
          this.config.importanceWeight * sigmoid(memory.score);
        return { memory, similarity: semantic, rankScore };
      })
      .filter((entry) => entry.similarity > 0)
      .sort((left, right) => right.rankScore - left.rankScore)
      .slice(0, limit)
      .slice(0, this.config.topK);

    if (ranked.length === 0) {
      return { hits: [] };
    }

    const recalledAt = now();
    await this.store.writeState((draft) => {
      const ledger = draft.recalls[taskId] ?? [];
      draft.recalls[taskId] = ledger;
      for (const hit of ranked) {
        ledger.push({
          memoryId: hit.memory.id,
          similarity: hit.similarity,
          recalledAt,
        });
        const index = draft.memories.findIndex((memory) => memory.id === hit.memory.id);
        if (index >= 0) {
          draft.memories[index].metadata.callCount += 1;
          draft.memories[index].updatedAt = recalledAt;
        }
      }
    });

    return {
      injectedContext: formatRelevantMemories(ranked.map((entry) => entry.memory)),
      hits: ranked,
    };
  }

  async settleTask(taskId: string, signal: OutcomeSignal): Promise<Record<string, number>> {
    const updates: Record<string, number> = {};
    const settledAt = now();

    await this.store.writeState((draft) => {
      const recalls = draft.recalls[taskId] ?? [];
      delete draft.recalls[taskId];
      if (recalls.length === 0) {
        return;
      }

      for (const recall of recalls) {
        const memory = draft.memories.find((item) => item.id === recall.memoryId);
        if (!memory) {
          continue;
        }
        const deltaHours = Math.max(settledAt - memory.metadata.lastActive, 0) / 3600000;
        const reward = this.config.alpha * (signal * recall.similarity);
        const decay = this.config.decayLambda * deltaHours;
        memory.score = memory.score + reward - decay;
        memory.metadata.lastActive = settledAt;
        memory.updatedAt = settledAt;
        updates[memory.id] = memory.score;
      }
    });

    if (Object.keys(updates).length > 0) {
      this.logger.info(`memory-alchemist: settled ${Object.keys(updates).length} recalled memories`);
    }
    return updates;
  }

  async autoCapture(taskId: string, texts: string[]): Promise<number> {
    const capturable = texts
      .map((text) => text.trim())
      .filter((text) => shouldCapture(text, this.config.compressCostThreshold * 6))
      .slice(0, this.config.maxAutoCapturePerTurn);

    if (capturable.length === 0) {
      return 0;
    }

    let stored = 0;
    for (const text of capturable) {
      const result = await this.storeMemory(text, taskId);
      if (result.status === "created") {
        stored += 1;
      }
    }
    return stored;
  }

  async storeMemory(content: string, taskId?: string): Promise<ManualStoreResult> {
    const trimmed = content.trim();
    const createdAt = now();
    let finalRecord: MemoryRecord | null = null;
    let duplicate: MemoryRecord | null = null;

    await this.store.writeState((draft) => {
      const duplicateCandidate = draft.memories
        .map((memory) => ({ memory, similarity: similarity(trimmed, memory.content) }))
        .sort((left, right) => right.similarity - left.similarity)[0];

      if (duplicateCandidate && duplicateCandidate.similarity >= 0.95) {
        duplicate = duplicateCandidate.memory;
        return;
      }

      const memory: MemoryRecord = {
        id: createId(),
        content: trimmed,
        type: detectMemoryType(trimmed),
        metadata: {
          taskId,
          callCount: 0,
          lastActive: createdAt,
          conflictFlag: false,
          tokenCost: estimateTokenCost(trimmed),
        },
        score: 0,
        coreFlag: false,
        createdAt,
        updatedAt: createdAt,
      };

      for (const existing of draft.memories) {
        if (detectConflict(existing.content, memory.content)) {
          existing.metadata.conflictFlag = true;
          memory.metadata.conflictFlag = true;
          existing.updatedAt = createdAt;
        }
      }

      draft.memories.push(memory);
      finalRecord = memory;
    });

    if (duplicate) {
      return { status: "duplicate", memory: duplicate };
    }
    return { status: "created", memory: finalRecord! };
  }

  async forgetMemory(target: string): Promise<{ deleted: number; matches: MemoryRecord[] }> {
    let deleted = 0;
    const matches: MemoryRecord[] = [];

    await this.store.writeState((draft) => {
      const normalized = target.trim().toLowerCase();
      const selected = draft.memories.filter(
        (memory) =>
          memory.id === target ||
          memory.content.toLowerCase().includes(normalized) ||
          similarity(memory.content, target) >= 0.8,
      );
      matches.push(...selected);
      const ids = new Set(selected.map((memory) => memory.id));
      deleted = ids.size;
      draft.memories = draft.memories.filter((memory) => !ids.has(memory.id));
    });

    return { deleted, matches };
  }

  async search(query: string, limit: number): Promise<SearchHit[]> {
    const state = await this.store.readState();
    return state.memories
      .map((memory) => {
        const lexical = similarity(query, memory.content);
        const rankScore =
          this.config.similarityWeight * lexical +
          this.config.importanceWeight * sigmoid(memory.score);
        return { memory, similarity: lexical, rankScore };
      })
      .filter((entry) => entry.similarity > 0)
      .sort((left, right) => right.rankScore - left.rankScore)
      .slice(0, limit);
  }

  async getStats(): Promise<{
    total: number;
    core: number;
    conflicts: number;
    byType: Record<string, number>;
  }> {
    const state = await this.store.readState();
    const byType: Record<string, number> = {};
    for (const memory of state.memories) {
      byType[memory.type] = (byType[memory.type] ?? 0) + 1;
    }
    return {
      total: state.memories.length,
      core: state.memories.filter((memory) => memory.coreFlag).length,
      conflicts: state.memories.filter((memory) => memory.metadata.conflictFlag).length,
      byType,
    };
  }

  async getMemoriesForExport(limit: number): Promise<MemoryRecord[]> {
    const state = await this.store.readState();
    return [...state.memories]
      .sort((left, right) => {
        if (left.coreFlag !== right.coreFlag) {
          return Number(right.coreFlag) - Number(left.coreFlag);
        }
        if (left.score !== right.score) {
          return right.score - left.score;
        }
        return right.updatedAt - left.updatedAt;
      })
      .slice(0, limit);
  }

  async runGovernance(): Promise<void> {
    const actionLogs: Array<{ action: GovernanceActionType; memoryIds: string[]; reason: string }> = [];

    await this.store.writeState((draft) => {
      const timestamp = now();

      for (const memory of draft.memories) {
        memory.coreFlag =
          memory.score >= this.config.coreScoreThreshold &&
          memory.metadata.callCount >= this.config.coreMinCalls;

        if (memory.score < this.config.forgetScoreThreshold) {
          actionLogs.push({
            action: "forget",
            memoryIds: [memory.id],
            reason: `score=${memory.score.toFixed(2)}`,
          });
        } else if (
          memory.score >= this.config.compressScoreThreshold &&
          memory.metadata.tokenCost >= this.config.compressCostThreshold
        ) {
          const compressed = summarizeMemory(memory.content);
          if (compressed && compressed !== memory.content) {
            memory.content = compressed;
            memory.metadata.tokenCost = estimateTokenCost(compressed);
            memory.updatedAt = timestamp;
            actionLogs.push({
              action: "compress",
              memoryIds: [memory.id],
              reason: `tokenCost=${memory.metadata.tokenCost}`,
            });
          }
        } else if (memory.coreFlag) {
          actionLogs.push({
            action: "keep",
            memoryIds: [memory.id],
            reason: `score=${memory.score.toFixed(2)}, calls=${memory.metadata.callCount}`,
          });
        }
      }

      const forgetIds = new Set(
        actionLogs
          .filter((entry) => entry.action === "forget")
          .flatMap((entry) => entry.memoryIds),
      );
      if (forgetIds.size > 0) {
        draft.memories = draft.memories.filter((memory) => !forgetIds.has(memory.id));
      }

      const mergeCandidates = [...draft.memories]
        .filter((memory) => memory.score >= this.config.mergeMinScore && memory.type !== "failure")
        .sort((left, right) => right.score - left.score);

      const mergedIds = new Set<string>();
      for (let index = 0; index < mergeCandidates.length; index += 1) {
        const left = mergeCandidates[index];
        if (mergedIds.has(left.id)) {
          continue;
        }
        for (let cursor = index + 1; cursor < mergeCandidates.length; cursor += 1) {
          const right = mergeCandidates[cursor];
          if (mergedIds.has(right.id) || left.type !== right.type) {
            continue;
          }
          const redundancy = similarity(left.content, right.content);
          if (redundancy < this.config.mergeSimilarityThreshold) {
            continue;
          }

          const mergedContent = mergeMemoryContents([left.content, right.content]);
          const mergedRecord: MemoryRecord = {
            id: createId(),
            content: mergedContent,
            type: left.type,
            metadata: {
              taskId: left.metadata.taskId ?? right.metadata.taskId,
              callCount: 0,
              lastActive: timestamp,
              conflictFlag: false,
              tokenCost: estimateTokenCost(mergedContent),
            },
            score:
              (left.score + right.score) / 2 + this.config.mergeScoreBonus,
            coreFlag: false,
            createdAt: timestamp,
            updatedAt: timestamp,
            mergedFrom: [left.id, right.id],
          };

          draft.memories = draft.memories.filter(
            (memory) => memory.id !== left.id && memory.id !== right.id,
          );
          draft.memories.push(mergedRecord);
          mergedIds.add(left.id);
          mergedIds.add(right.id);
          actionLogs.push({
            action: "merge",
            memoryIds: [left.id, right.id, mergedRecord.id],
            reason: `similarity=${redundancy.toFixed(2)}`,
          });
          break;
        }
      }

      draft.actions.push(
        ...actionLogs.map((entry) => ({
          id: createId(),
          action: entry.action,
          memoryIds: entry.memoryIds,
          reason: entry.reason,
          createdAt: timestamp,
        })),
      );
      draft.actions = draft.actions.slice(-200);
    });

    if (actionLogs.length > 0) {
      this.logger.info(`memory-alchemist: governance applied ${actionLogs.length} actions`);
    }
  }
}

export function deriveOutcomeSignal(success: boolean): OutcomeSignal {
  return success ? 1 : -1;
}

export function formatSearchHits(hits: SearchHit[]): string {
  if (hits.length === 0) {
    return "No relevant memories found.";
  }
  return hits
    .map(
      (hit, index) =>
        `${index + 1}. [${hit.memory.type}] score=${hit.memory.score.toFixed(2)} sim=${hit.similarity.toFixed(2)} ${hit.memory.content}`,
    )
    .join("\n");
}

export function formatStats(stats: Awaited<ReturnType<MemoryAlchemistEngine["getStats"]>>): string {
  const typeLines = Object.entries(stats.byType)
    .map(([type, count]) => `${type}: ${count}`)
    .join(", ");
  return `memories=${stats.total}, core=${stats.core}, conflicts=${stats.conflicts}${typeLines ? `, types={${typeLines}}` : ""}`;
}

export function stringifyMessageContent(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (!entry || typeof entry !== "object") {
          return "";
        }
        const block = entry as Record<string, unknown>;
        return typeof block.text === "string" ? block.text : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export function truncateForReply(text: string, maxLength = 500): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

export function inferImportantSnippet(text: string): string {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (sentences.length > 0) {
    return sentences[0];
  }
  return tokenize(text).slice(0, 40).join(" ");
}
