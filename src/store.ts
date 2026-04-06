import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { GovernanceLogEntry, MemoryAlchemistState, MemoryRecord, RecallLedgerEntry } from "./types.js";

const EMPTY_STATE: MemoryAlchemistState = {
  version: 1,
  memories: [],
  recalls: {},
  actions: [],
};

export class JsonStateStore {
  private state: MemoryAlchemistState | null = null;
  private queue: Promise<void> = Promise.resolve();
  private initPromise: Promise<void> | null = null;

  constructor(private readonly filePath: string) {}

  async initialize(): Promise<void> {
    if (this.state) {
      return;
    }
    if (!this.initPromise) {
      this.initPromise = (async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      try {
        const raw = await readFile(this.filePath, "utf8");
        this.state = sanitizeState(JSON.parse(raw) as Partial<MemoryAlchemistState>);
      } catch {
        this.state = structuredClone(EMPTY_STATE);
        await this.flush();
      }
      })();
    }
    await this.initPromise;
  }

  async readState(): Promise<MemoryAlchemistState> {
    if (!this.state) {
      await this.initialize();
    }
    return structuredClone(this.state!);
  }

  async writeState(mutator: (state: MemoryAlchemistState) => void | Promise<void>): Promise<void> {
    await this.initialize();
    await this.enqueue(async () => {
      await mutator(this.state!);
      await this.flush();
    });
  }

  private async enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    await next;
  }

  private async flush(): Promise<void> {
    const tempPath = `${this.filePath}.tmp`;
    await writeFile(tempPath, JSON.stringify(this.state, null, 2), "utf8");
    await rename(tempPath, this.filePath);
  }
}

function sanitizeState(raw: Partial<MemoryAlchemistState>): MemoryAlchemistState {
  return {
    version: 1,
    memories: Array.isArray(raw.memories) ? sanitizeMemories(raw.memories) : [],
    recalls: sanitizeRecalls(raw.recalls),
    actions: Array.isArray(raw.actions) ? sanitizeActions(raw.actions) : [],
  };
}

function sanitizeMemories(memories: unknown[]): MemoryRecord[] {
  return memories.filter(isMemoryRecord);
}

function sanitizeRecalls(
  recalls: Partial<Record<string, RecallLedgerEntry[]>> | undefined,
): Record<string, RecallLedgerEntry[]> {
  const safe: Record<string, RecallLedgerEntry[]> = {};
  if (!recalls || typeof recalls !== "object") {
    return safe;
  }
  for (const [key, value] of Object.entries(recalls)) {
    if (Array.isArray(value)) {
      safe[key] = value.filter(isRecallLedgerEntry);
    }
  }
  return safe;
}

function sanitizeActions(actions: unknown[]): GovernanceLogEntry[] {
  return actions.filter(isGovernanceAction);
}

function isMemoryRecord(value: unknown): value is MemoryRecord {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.content === "string" &&
    typeof record.type === "string" &&
    typeof record.score === "number" &&
    typeof record.coreFlag === "boolean" &&
    typeof record.createdAt === "number" &&
    typeof record.updatedAt === "number" &&
    typeof record.metadata === "object" &&
    record.metadata !== null
  );
}

function isRecallLedgerEntry(value: unknown): value is RecallLedgerEntry {
  if (!value || typeof value !== "object") {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.memoryId === "string" &&
    typeof entry.similarity === "number" &&
    typeof entry.recalledAt === "number"
  );
}

function isGovernanceAction(value: unknown): value is GovernanceLogEntry {
  if (!value || typeof value !== "object") {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    typeof entry.action === "string" &&
    Array.isArray(entry.memoryIds) &&
    typeof entry.reason === "string" &&
    typeof entry.createdAt === "number"
  );
}
