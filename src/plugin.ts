import type { OpenClawPluginApi } from "openclaw/plugin-sdk/memory-core";

import { memoryAlchemistConfigSchema, resolvePluginConfig } from "./config.js";
import { deriveOutcomeSignal, formatSearchHits, formatStats, MemoryAlchemistEngine, truncateForReply } from "./engine.js";
import { MemoryMdExporter } from "./exporter.js";
import { extractUserTexts } from "./helpers.js";
import { JsonStateStore } from "./store.js";

function resolveTaskId(ctx: {
  sessionId?: string;
  sessionKey?: string;
  runId?: string;
}): string {
  return ctx.runId ?? ctx.sessionId ?? ctx.sessionKey ?? "memory-alchemist-global";
}

const memoryAlchemistPlugin = {
  id: "memory-alchemist",
  name: "Memory Alchemist",
  description:
    "Lifecycle-managed memory for OpenClaw with credit assignment, recall ranking, compression, merge, and forgetting.",
  kind: "memory" as const,
  configSchema: memoryAlchemistConfigSchema,

  register(api: OpenClawPluginApi) {
    const config = resolvePluginConfig(api.pluginConfig, api.resolvePath);
    const store = new JsonStateStore(config.storePath);
    const engine = new MemoryAlchemistEngine(store, config, api.logger);
    const exporter = config.syncToMemoryMd ? new MemoryMdExporter(config.memoryMdPath) : null;
    let maintenanceTimer: NodeJS.Timeout | undefined;

    const ensureReady = async () => {
      await engine.initialize();
    };

    const syncMemoryMd = async (reason: string) => {
      if (!exporter) {
        return;
      }
      const memories = await engine.getMemoriesForExport(config.exportTopN);
      await exporter.sync(memories);
      api.logger.info(
        `memory-alchemist: synced ${memories.length} memories to MEMORY.md (${reason})`,
      );
    };

    api.registerCommand({
      name: "remember",
      description: "Store an explicit long-term memory in Memory Alchemist.",
      acceptsArgs: true,
      handler: async (ctx) => {
        const text = ctx.args?.trim() ?? "";
        if (!text) {
          return { text: "Usage: /remember <text>" };
        }
        await ensureReady();
        const result = await engine.storeMemory(text, ctx.channel);
        if (result.status === "duplicate") {
          return {
            text: `Similar memory already exists:\n${truncateForReply(result.memory.content)}`,
          };
        }
        await syncMemoryMd("remember");
        return {
          text: `Stored memory [${result.memory.type}] ${truncateForReply(result.memory.content)}`,
        };
      },
    });

    api.registerCommand({
      name: "memories",
      description: "Search or inspect Memory Alchemist memory state.",
      acceptsArgs: true,
      handler: async (ctx) => {
        const args = ctx.args?.trim() ?? "";
        await ensureReady();

        if (!args || args.toLowerCase() === "stats") {
          const stats = await engine.getStats();
          return { text: formatStats(stats) };
        }

        const hits = await engine.search(args, 8);
        return { text: formatSearchHits(hits) };
      },
    });

    api.registerCommand({
      name: "forgetmem",
      description: "Delete a memory by id or by fuzzy text match.",
      acceptsArgs: true,
      handler: async (ctx) => {
        const target = ctx.args?.trim() ?? "";
        if (!target) {
          return { text: "Usage: /forgetmem <memory-id or query>" };
        }
        await ensureReady();
        const result = await engine.forgetMemory(target);
        if (result.deleted === 0) {
          return { text: "No matching memories found." };
        }
        await syncMemoryMd("forgetmem");
        if (result.deleted === 1) {
          return { text: `Forgot: ${truncateForReply(result.matches[0].content)}` };
        }
        return { text: `Forgot ${result.deleted} memories.` };
      },
    });

    api.registerCli(
      ({ program }) => {
        const command = program
          .command("memory-alchemist")
          .description("Memory Alchemist management commands");

        command.command("stats").action(async () => {
          await ensureReady();
          const stats = await engine.getStats();
          console.log(formatStats(stats));
        });

        command
          .command("search")
          .argument("<query>", "search query")
          .option("--limit <n>", "max results", "8")
          .action(async (query: string, options: { limit: string }) => {
            await ensureReady();
            const limit = Number.parseInt(options.limit, 10) || 8;
            const hits = await engine.search(query, limit);
            console.log(formatSearchHits(hits));
          });
      },
      { commands: ["memory-alchemist"] },
    );

    if (config.autoRecall) {
      api.on("before_agent_start", async (event, ctx) => {
        if (!event.prompt || event.prompt.trim().length < 5) {
          return;
        }
        await ensureReady();
        const taskId = resolveTaskId(ctx);
        const result = await engine.recall(taskId, event.prompt);
        if (!result.injectedContext) {
          return;
        }
        api.logger.info(
          `memory-alchemist: injected ${result.hits.length} memories for ${ctx.sessionKey ?? ctx.sessionId ?? "session"}`,
        );
        return {
          prependContext: result.injectedContext,
        };
      });
    }

    api.on("agent_end", async (event, ctx) => {
      await ensureReady();
      const taskId = resolveTaskId(ctx);
      const signal = deriveOutcomeSignal(event.success);
      const updates = await engine.settleTask(taskId, signal);

      let captured = 0;
      if (config.autoCapture && Array.isArray(event.messages) && event.messages.length > 0) {
        captured = await engine.autoCapture(taskId, extractUserTexts(event.messages));
      }

      await engine.runGovernance();
      await syncMemoryMd("agent_end");

      api.logger.info(
        `memory-alchemist: task settled signal=${signal} scored=${Object.keys(updates).length} captured=${captured}`,
      );
    });

    api.on("session_end", async () => {
      await ensureReady();
      await engine.runGovernance();
      await syncMemoryMd("session_end");
    });

    api.registerService({
      id: "memory-alchemist",
      start: async () => {
        await ensureReady();
        await syncMemoryMd("service_start");
        maintenanceTimer = setInterval(() => {
          void (async () => {
            await engine.runGovernance();
            await syncMemoryMd("maintenance");
          })().catch((error) => {
            api.logger.warn(`memory-alchemist: maintenance failed: ${String(error)}`);
          });
        }, config.maintenanceIntervalMs);
        api.logger.info(`memory-alchemist: initialized (${config.storePath})`);
      },
      stop: async () => {
        if (maintenanceTimer) {
          clearInterval(maintenanceTimer);
          maintenanceTimer = undefined;
        }
        api.logger.info("memory-alchemist: stopped");
      },
    });
  },
};

export default memoryAlchemistPlugin;
