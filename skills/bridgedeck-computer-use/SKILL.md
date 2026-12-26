---
name: bridgedeck-computer-use
description: High-speed deterministic PC & desktop software automation via BridgeDeck MCP (`bridgedeck-mcp`) or CLI (`bridgedeck`). Use whenever an AI Agent needs to execute tasks on the user's Windows computer, drive desktop apps or browsers, or delegate work to local desktop AI software (MiniMax Code, Antigravity, Muse, etc.) 10x-50x faster than screenshot vision loops by running predefined `.bridgedeck-flow.json` scripts and Windows UI Automation (UIA).
---

# BridgeDeck Fast Script-Driven Computer Use Skill

Unlike traditional vision-based computer-use tools (which take 25–60 seconds per task due to repeated screenshot → VLM → click loops), **BridgeDeck** executes Windows desktop and browser tasks in **milliseconds** using deterministic **Predefined Task Flows (`.bridgedeck-flow.json`)**, **App Adapter Scripts (`.bridgedeck-script.json`)**, and native **Windows UI Automation (UIA)**.

## Execution Hierarchy (Always Prefer Top-Down for Maximum Speed)

### Priority 1: Run an Existing Predefined Task Flow (`< 1 second`, 1 Tool Call)
1. Check available scripts and flows first:
   - **MCP**: `bridgedeck_list_capabilities`
   - **CLI**: `bridgedeck status --json` or `bridgedeck flow list`
2. If a predefined flow matches the goal (e.g. `flow-delegate-minimax`, `flow-delegate-antigravity`, `flow-open-url-extract`, `flow-quick-notepad-note`, or any user/agent-saved flow), run it in a single call:
   - **MCP**: `bridgedeck_run_flow({ flowId: "flow-...", params: { key: "value" } })`
   - **CLI**: `bridgedeck flow run <flowId> --param key="value"`

### Priority 2: Drive an Adapted Desktop App / Local AI Directly
If the target software already has an installed `AppAdapterScript` (`script-minimax-code`, `script-antigravity`, `script-muse`, or any imported `generic_uia_v1` script):
- **Read live semantic state (`< 200ms`)**:
  - MCP: `bridgedeck_app_snapshot({ scriptId: "script-minimax-code" })`
  - CLI: `bridgedeck app snapshot script-minimax-code --json`
- **Send task + local files & wait for structured reply**:
  - MCP: `bridgedeck_app_send({ scriptId: "script-minimax-code", text: "...", files: ["D:\\work\\spec.md"], waitForCompletion: true })`
  - CLI: `bridgedeck app send script-minimax-code "..." --file "D:\work\spec.md"`
- **Click named UI button / switch task / approve prompt**:
  - MCP: `bridgedeck_app_click({ scriptId: "...", name: "新建任务", region: "sidebar", exact: true })`

### Priority 3: Synthesize & Crystallize a Fast Script for Any Other Windows App or Browser
When operating an unadapted Windows app (Notepad, Edge, Chrome, Excel, Explorer, third-party tools):
1. **Inspect UIA instead of taking screenshots (`~120ms`)**:
   - MCP: `bridgedeck_inspect_uia({ windowMatch: "Edge", maxNodes: 200 })`
   - CLI: `bridgedeck uia inspect "Edge" --max 200`
   - You immediately receive exact `ControlType`, `[x, y, w, h]` bounds, and control names as compact text.
2. **Execute multi-step actions in ONE batch via `adhocSteps`** (no LLM wait between steps!):
   ```json
   {
     "adhocName": "Open Docs and Search",
     "adhocSteps": [
       { "type": "launch_app", "target": "https://example.com", "waitWindowMatch": "Edge" },
       { "type": "wait_uia", "windowMatch": "Edge", "containsName": "Example Domain", "timeoutMs": 6000 },
       { "type": "extract_uia", "windowMatch": "Edge", "maxNodes": 120 }
     ]
   }
   ```
3. **Handle global Windows confirmation popups** if any appear:
   - MCP: `bridgedeck_system_dialogs({ action: "scan" })` → `bridgedeck_system_dialogs({ action: "click", hwnd: "...", buttonName: "..." })` (or include `{ "type": "handle_dialog" }` inside your flow steps!).
4. **Crystallize repeatable workflows**:
   - Once a multi-step sequence succeeds and might be reused, call `bridgedeck_save_flow` (`bridgedeck flow save <file.json>`) with `{{param}}` placeholders so every future execution takes `< 1s`!
5. **Only use `bridgedeck_desktop_screenshot`** when dealing with pure canvas/WebGL/image content that exposes no UIA text nodes.

## Supported `TaskFlowStep` Types Reference

- `launch_app`: `{ type: "launch_app", scriptId?: string, target?: string, args?: string[], waitWindowMatch?: string, timeoutMs?: number }`
- `focus_window`: `{ type: "focus_window", windowMatch: string, maximize?: boolean }`
- `uia_click`: `{ type: "uia_click", scriptId?: string, windowMatch?: string, name: string, controlType?: string, region?: "sidebar" | "main" | "", exact?: boolean, waitMs?: number }`
- `uia_send`: `{ type: "uia_send", scriptId?: string, windowMatch?: string, text?: string, files?: string[], inputHints?: string[], sendButtons?: string[], waitForCompletion?: boolean, timeoutMs?: number }`
- `wait_uia`: `{ type: "wait_uia", scriptId?: string, windowMatch?: string, containsName: string, controlType?: string, state?: "appear" | "disappear", timeoutMs?: number }`
- `hotkey`: `{ type: "hotkey", windowMatch?: string, key: string, modifiers?: ["ctrl" | "alt" | "shift" | "win"], waitMs?: number }`
- `type_text`: `{ type: "type_text", windowMatch?: string, text: string, pressEnter?: boolean, waitMs?: number }` (clipboard-free Win32 Unicode `SendInput`)
- `mouse`: `{ type: "mouse", action: { kind: "click" | "move_abs" | "wheel", button?: "left" | "right", xRatio?: number, yRatio?: number, deltaY?: number } }`
- `handle_dialog`: `{ type: "handle_dialog", buttonKeywords?: string[], optional?: boolean }`
- `extract_uia`: `{ type: "extract_uia", scriptId?: string, windowMatch?: string, maxNodes?: number }`
- `sleep`: `{ type: "sleep", ms: number }`
