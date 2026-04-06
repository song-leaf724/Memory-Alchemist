import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { MemoryRecord } from "./types.js";

const START_MARKER = "<!-- MEMORY-ALCHEMIST:START -->";
const END_MARKER = "<!-- MEMORY-ALCHEMIST:END -->";

export class MemoryMdExporter {
  constructor(private readonly filePath: string) {}

  async sync(memories: MemoryRecord[]): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });

    let existing = "";
    try {
      existing = await readFile(this.filePath, "utf8");
    } catch {
      existing = "# MEMORY.md - Long-Term Memory\n\n";
    }

    const managedSection = buildManagedSection(memories);
    const next = upsertManagedSection(existing, managedSection);
    await writeFile(this.filePath, next, "utf8");
  }
}

function buildManagedSection(memories: MemoryRecord[]): string {
  const lines = [
    START_MARKER,
    "## Memory-Alchemist Managed Memories",
    "",
    "The section below is generated automatically by Memory-Alchemist.",
    "You can keep writing your own notes outside this managed block.",
    "",
  ];

  if (memories.length === 0) {
    lines.push("- No managed memories yet.");
  } else {
    for (const memory of memories) {
      const tags = [
        memory.type,
        `score=${memory.score.toFixed(2)}`,
        `calls=${memory.metadata.callCount}`,
        memory.coreFlag ? "core" : null,
        memory.metadata.conflictFlag ? "conflict" : null,
      ]
        .filter(Boolean)
        .join(", ");
      lines.push(`- **${escapeInline(memory.content)}**`);
      lines.push(`  - ${tags}`);
    }
  }

  lines.push("", END_MARKER);
  return lines.join("\n");
}

function upsertManagedSection(existing: string, managedSection: string): string {
  const start = existing.indexOf(START_MARKER);
  const end = existing.indexOf(END_MARKER);

  if (start >= 0 && end >= start) {
    const afterEnd = end + END_MARKER.length;
    const before = existing.slice(0, start).trimEnd();
    const after = existing.slice(afterEnd).trimStart();
    return [before, "", managedSection, "", after].filter(Boolean).join("\n");
  }

  const normalized = existing.trimEnd();
  return `${normalized}\n\n${managedSection}\n`;
}

function escapeInline(text: string): string {
  return text.replaceAll("\n", " ").replaceAll("**", "*").trim();
}
