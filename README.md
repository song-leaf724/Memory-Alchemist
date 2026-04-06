# Memory-Alchemist

Memory-Alchemist is now packaged as an OpenClaw-native TypeScript plugin.
It focuses on memory lifecycle governance:

- structured memory records
- credit-assignment scoring
- recall ranked by similarity plus importance
- automatic `keep`, `compress`, `merge`, and `forget`
- automatic sync to `MEMORY.md`
- explicit `/remember`, `/memories`, `/forgetmem` commands

## What This Version Is

This folder is designed to be loaded directly by OpenClaw as a local plugin.
The plugin entry is [`index.ts`](D:/develop/Memory-Alchemist/index.ts) and the main implementation is [`plugin.ts`](D:/develop/Memory-Alchemist/src/plugin.ts).

The previous Python prototype is still kept in [`memory_alchemist/`](D:/develop/Memory-Alchemist/memory_alchemist) as a legacy reference, but OpenClaw should use the TypeScript plugin.

## Direct Use

### Option 1: one-step install on your machine

Run:

```powershell
powershell -ExecutionPolicy Bypass -File D:\develop\Memory-Alchemist\install-openclaw.ps1
```

This script:

- adds `D:\develop\Memory-Alchemist` to `plugins.load.paths`
- enables the `memory-alchemist` plugin
- enables prompt-context injection for the plugin
- sets the memory slot to `memory-alchemist`

Then restart OpenClaw gateway.

### Option 2: manual config

Edit [`openclaw.json`](C:/Users/Lenovo/.openclaw/openclaw.json) and make sure it contains something like:

```json
{
  "plugins": {
    "load": {
      "paths": ["D:\\develop\\Memory-Alchemist"]
    },
    "slots": {
      "memory": "memory-alchemist"
    },
    "entries": {
      "memory-alchemist": {
        "enabled": true,
        "hooks": {
          "allowPromptInjection": true
        }
      }
    }
  }
}
```

## How It Works

Memory-Alchemist uses OpenClaw lifecycle hooks:

- before agent start: recalls relevant memories and injects them into context
- agent end: scores recalled memories based on outcome and auto-captures new durable facts/preferences
- session end / background maintenance: compresses, merges, promotes, or forgets memories

The plugin stores its state by default in:

`~/.openclaw/memory/memory-alchemist.json`

When enabled, it also syncs high-value memories into:

`~/.openclaw/workspace/MEMORY.md`

The plugin writes only to a managed block inside that file, so your own handwritten notes outside the block are preserved.

## Commands

After the plugin is enabled, you can use:

- `/remember <text>`: store a memory explicitly
- `/memories`: show stats
- `/memories <query>`: search memories
- `/forgetmem <id or query>`: delete matching memories

CLI commands:

```powershell
openclaw memory-alchemist stats
openclaw memory-alchemist search "weekly report"
```

## Files

- [`package.json`](D:/develop/Memory-Alchemist/package.json): OpenClaw package manifest
- [`openclaw.plugin.json`](D:/develop/Memory-Alchemist/openclaw.plugin.json): plugin metadata
- [`index.ts`](D:/develop/Memory-Alchemist/index.ts): plugin entry
- [`plugin.ts`](D:/develop/Memory-Alchemist/src/plugin.ts): hook registration and commands
- [`engine.ts`](D:/develop/Memory-Alchemist/src/engine.ts): scoring, recall, governance
- [`exporter.ts`](D:/develop/Memory-Alchemist/src/exporter.ts): sync to `MEMORY.md`
- [`store.ts`](D:/develop/Memory-Alchemist/src/store.ts): JSON persistence
- [`helpers.ts`](D:/develop/Memory-Alchemist/src/helpers.ts): tokenization, similarity, heuristics
- [`install-openclaw.ps1`](D:/develop/Memory-Alchemist/install-openclaw.ps1): Windows installer script
