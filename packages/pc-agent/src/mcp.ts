#!/usr/bin/env node
/**
 * BridgeDeck Official MCP Server (`bridgedeck-mcp`)
 *
 * Exposes high-speed, deterministic script-driven PC automation over standard MCP stdio (JSON-RPC 2.0).
 * Supports both newline-delimited JSON-RPC (MCP 2024-11-05 / 2025-03-26) and Content-Length framing automatically.
 *
 * Why it's 10x-50x faster than screenshot vision computer-use loops:
 * - Predefined `.bridgedeck-flow.json` Task Flows execute multi-step UIA + Win32 actions in < 1s with zero LLM roundtrips.
 * - UIA semantic control trees return exact button names & coordinates as compact text in < 150ms.
 * - Adapted desktop AI/apps (MiniMax Code, Antigravity, Muse, custom `generic_uia_v1`) run natively with structured replies.
 */
import { AppTaskFlow, RemoteMouseAction, TaskFlowStep } from '@bridgedeck/shared';
import { BridgeLocalController } from './local-control.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: any;
}

const MCP_TOOLS = [
  {
    name: 'bridgedeck_list_capabilities',
    description:
      'List all installed fast predefined Task Flows (.bridgedeck-flow.json), App Adapter Scripts (.bridgedeck-script.json), and currently open Windows desktop windows. Call this first to discover fast deterministic scripts before using raw clicks or screenshots.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'bridgedeck_run_flow',
    description:
      'FASTEST WAY TO AUTOMATE PC TASKS: Execute a predefined multi-step Task Flow by `flowId` (with `params` variables), OR execute an array of deterministic `adhocSteps` (`launch_app`, `focus_window`, `uia_click`, `uia_send`, `wait_uia`, `hotkey`, `type_text`, `mouse`, `handle_dialog`, `extract_uia`) in a single native C#/UIA batch without slow screenshot loops.',
    inputSchema: {
      type: 'object',
      properties: {
        flowId: {
          type: 'string',
          description: 'ID of a predefined Task Flow (e.g. "flow-delegate-minimax", "flow-open-url-extract", "flow-quick-notepad-note"). Omit if passing adhocSteps.',
        },
        params: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Key-value parameter map interpolated into {{paramName}} placeholders.',
        },
        adhocName: {
          type: 'string',
          description: 'Optional name when running inline adhocSteps.',
        },
        adhocSteps: {
          type: 'array',
          description: 'Optional inline array of TaskFlowStep objects to run immediately in one fast batch.',
          items: { type: 'object' },
        },
      },
    },
  },
  {
    name: 'bridgedeck_save_flow',
    description:
      'Save a reusable predefined Task Flow (.bridgedeck-flow.json) into BridgeDeck so future runs of this PC task execute in 1 fast call via `bridgedeck_run_flow`.',
    inputSchema: {
      type: 'object',
      required: ['id', 'name', 'steps'],
      properties: {
        id: { type: 'string', description: 'Unique slug ID, e.g. "flow-export-report"' },
        name: { type: 'string', description: 'Human-readable title of the task script' },
        description: { type: 'string', description: 'What this predefined flow accomplishes' },
        params: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'description'],
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              required: { type: 'boolean' },
              defaultValue: { type: 'string' },
            },
          },
        },
        steps: {
          type: 'array',
          description: 'Ordered array of TaskFlowStep objects',
          items: { type: 'object' },
        },
      },
    },
  },
  {
    name: 'bridgedeck_app_snapshot',
    description:
      'Read instant (<200ms) structured semantic snapshot of an adapted desktop app (e.g. "script-minimax-code", "script-antigravity", "script-muse", or any imported generic_uia_v1 script): active page, thinking state, chat turns, sidebar tasks/projects, model/permission labels, and pending approval prompts.',
    inputSchema: {
      type: 'object',
      required: ['scriptId'],
      properties: {
        scriptId: { type: 'string', description: 'Script ID or app name (e.g. "script-minimax-code")' },
        ensureSidebar: { type: 'boolean', description: 'Expand sidebar before reading if collapsed' },
      },
    },
  },
  {
    name: 'bridgedeck_app_send',
    description:
      'Send a message and optional local PC files to an adapted desktop AI/app via UIA, and optionally wait until it finishes thinking to get its structured assistant reply.',
    inputSchema: {
      type: 'object',
      required: ['scriptId'],
      properties: {
        scriptId: { type: 'string', description: 'Target script ID (e.g. "script-minimax-code", "script-antigravity", "script-muse")' },
        text: { type: 'string', description: 'Prompt or message text to send' },
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional array of absolute local file paths on the PC to attach',
        },
        waitForCompletion: {
          type: 'boolean',
          description: 'Wait until target app finishes generating (default: true)',
        },
        timeoutMs: {
          type: 'number',
          description: 'Max wait time in ms when waitForCompletion is true (default: 90000)',
        },
      },
    },
  },
  {
    name: 'bridgedeck_app_click',
    description:
      'Click or invoke a named UI control inside an adapted desktop app by semantic label (e.g. switch recent task, click approval button, click "新建任务").',
    inputSchema: {
      type: 'object',
      required: ['scriptId', 'name'],
      properties: {
        scriptId: { type: 'string' },
        name: { type: 'string', description: 'Control name or substring to invoke/click' },
        region: { type: 'string', enum: ['', 'sidebar', 'main'] },
        exact: { type: 'boolean' },
        controlType: { type: 'string', description: 'Optional UIA ControlType filter (Button, Hyperlink, RadioButton, TabItem, ListItem)' },
        forceClick: { type: 'boolean' },
      },
    },
  },
  {
    name: 'bridgedeck_app_model',
    description: 'Read or switch the active model and thinking effort on an adapted desktop AI app.',
    inputSchema: {
      type: 'object',
      required: ['scriptId'],
      properties: {
        scriptId: { type: 'string' },
        setModel: { type: 'string', description: 'Optional model name to switch to (omit to only inspect available models)' },
        setEffort: { type: 'string', description: 'Optional thinking effort level to switch to' },
      },
    },
  },
  {
    name: 'bridgedeck_inspect_uia',
    description:
      'Inspect ANY open Windows application or browser window via Windows UI Automation in ~120ms (no screenshot needed). Returns sanitized UI control types, exact [x,y,w,h] bounds, and button/input names.',
    inputSchema: {
      type: 'object',
      required: ['windowMatch'],
      properties: {
        windowMatch: { type: 'string', description: 'Window title or process name substring (e.g. "Edge", "Cursor", "Notepad")' },
        maxNodes: { type: 'number', description: 'Maximum nodes to return (default: 220)' },
      },
    },
  },
  {
    name: 'bridgedeck_uia_action',
    description:
      'Perform a fast direct UIA action (`focus`, `click`, or `send`) on ANY Windows desktop window without needing an adapter script.',
    inputSchema: {
      type: 'object',
      required: ['windowMatch', 'action'],
      properties: {
        windowMatch: { type: 'string', description: 'Target window title or process substring' },
        action: { type: 'string', enum: ['focus', 'click', 'send'] },
        maximize: { type: 'boolean', description: 'For focus: maximize window' },
        controlName: { type: 'string', description: 'For click: UIA control name to click' },
        controlType: { type: 'string', description: 'For click: optional UIA ControlType (e.g. Button, MenuItem, Edit)' },
        exact: { type: 'boolean', description: 'For click: exact name match' },
        text: { type: 'string', description: 'For send: text to paste/submit' },
        files: { type: 'array', items: { type: 'string' }, description: 'For send: absolute file paths to paste' },
        inputHints: { type: 'array', items: { type: 'string' }, description: 'For send: input control name hints' },
        sendButtons: { type: 'array', items: { type: 'string' }, description: 'For send: submit button name hints' },
      },
    },
  },
  {
    name: 'bridgedeck_import_script',
    description:
      'Register or update a declarative `generic_uia_v1` AppAdapterScript (.bridgedeck-script.json) so BridgeDeck adapts a new desktop software immediately without recompiling.',
    inputSchema: {
      type: 'object',
      required: ['script'],
      properties: {
        script: { type: 'object', description: 'Complete AppAdapterScript JSON object' },
      },
    },
  },
  {
    name: 'bridgedeck_system_dialogs',
    description: 'Scan or click global Windows popup confirmation/security dialogs across the entire desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['scan', 'click'], default: 'scan' },
        hwnd: { type: 'string', description: 'Dialog hwnd when action="click"' },
        buttonName: { type: 'string', description: 'Button clickName when action="click"' },
      },
    },
  },
  {
    name: 'bridgedeck_desktop_input',
    description:
      'Low-level <5ms Win32 keyboard (hotkey combos or clipboard-free Unicode text) and mouse actions via persistent native worker.',
    inputSchema: {
      type: 'object',
      required: ['kind'],
      properties: {
        kind: { type: 'string', enum: ['hotkey', 'text', 'mouse_click', 'mouse_move', 'mouse_wheel'] },
        key: { type: 'string', description: 'For hotkey: key name e.g. "c", "v", "enter", "tab", "f5", "esc"' },
        modifiers: {
          type: 'array',
          items: { type: 'string', enum: ['ctrl', 'alt', 'shift', 'win'] },
          description: 'For hotkey: modifier keys',
        },
        text: { type: 'string', description: 'For text: Unicode string to type directly' },
        pressEnter: { type: 'boolean', description: 'For text: press Enter after typing' },
        monitor: { type: 'number', description: 'Monitor index (default 0)' },
        xRatio: { type: 'number', description: 'Normalized X coordinate 0.0 ~ 1.0 on monitor' },
        yRatio: { type: 'number', description: 'Normalized Y coordinate 0.0 ~ 1.0 on monitor' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        double: { type: 'boolean' },
        deltaY: { type: 'number', description: 'For mouse_wheel: positive=up, negative=down (e.g. -360)' },
      },
    },
  },
  {
    name: 'bridgedeck_desktop_screenshot',
    description:
      'Capture a live JPEG screenshot of the PC monitor (fallback when UIA tree alone is insufficient, e.g. canvas/games/visual layout check).',
    inputSchema: {
      type: 'object',
      properties: {
        monitor: { type: 'number', default: 0 },
        maxWidth: { type: 'number', default: 1280 },
        quality: { type: 'number', default: 68 },
      },
    },
  },
];

export async function runMcpStdioServer(): Promise<void> {
  const controller = new BridgeLocalController();
  let useContentLengthFraming = false;

  const writeResponse = (msg: Record<string, unknown>) => {
    const json = JSON.stringify(msg);
    if (useContentLengthFraming) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(json + '\n');
    }
  };

  const handleToolCall = async (name: string, args: Record<string, any> = {}) => {
    switch (name) {
      case 'bridgedeck_list_capabilities': {
        const [status, windows] = await Promise.all([controller.getStatus(), controller.listWindows()]);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ...status,
                  openWindows: windows.map((w) => ({
                    hwnd: w.hwnd,
                    processName: w.processName,
                    title: w.title,
                    size: `${w.width}x${w.height}`,
                  })),
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case 'bridgedeck_run_flow': {
        let res;
        if (Array.isArray(args.adhocSteps) && args.adhocSteps.length > 0) {
          const adhocFlow: AppTaskFlow = {
            id: 'flow-adhoc',
            name: String(args.adhocName || 'Agent Adhoc Fast Script'),
            version: '1.0.0',
            description: 'Inline deterministic UIA batch',
            steps: args.adhocSteps as TaskFlowStep[],
            updatedAt: new Date().toISOString(),
          };
          res = await controller.runAdhocFlow(adhocFlow, args.params || {});
        } else if (args.flowId) {
          res = await controller.runFlow(String(args.flowId), args.params || {});
        } else {
          throw new Error('请提供 flowId 或 adhocSteps');
        }
        return {
          isError: !res.ok,
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }

      case 'bridgedeck_save_flow': {
        const saved = await controller.saveFlow({
          id: String(args.id),
          name: String(args.name),
          description: String(args.description || ''),
          params: args.params || [],
          steps: args.steps as TaskFlowStep[],
        });
        return {
          content: [{ type: 'text', text: JSON.stringify({ ok: true, savedFlow: saved }, null, 2) }],
        };
      }

      case 'bridgedeck_app_snapshot': {
        const snap = await controller.appSnapshot(String(args.scriptId), Boolean(args.ensureSidebar));
        return {
          content: [{ type: 'text', text: JSON.stringify(snap, null, 2) }],
        };
      }

      case 'bridgedeck_app_send': {
        const out = await controller.appSend(String(args.scriptId), {
          text: args.text ? String(args.text) : '',
          absFiles: Array.isArray(args.files) ? args.files.map(String) : [],
          waitForCompletion: args.waitForCompletion !== false,
          timeoutMs: args.timeoutMs ? Number(args.timeoutMs) : 90000,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  completed: out.completed,
                  assistantReply: out.assistantReply,
                  pageTitle: out.snapshot.pageTitle,
                  isThinking: out.snapshot.chat.isThinking,
                  activePrompt: out.snapshot.chat.activePrompt || null,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case 'bridgedeck_app_click': {
        const snap = await controller.appClick(String(args.scriptId), {
          name: String(args.name),
          region: args.region ? String(args.region) : '',
          exact: Boolean(args.exact),
          ct: args.controlType ? String(args.controlType) : '',
          forceClick: Boolean(args.forceClick),
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: true,
                  pageTitle: snap.pageTitle,
                  pageType: snap.pageType,
                  isThinking: snap.chat.isThinking,
                  activePrompt: snap.chat.activePrompt || null,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      case 'bridgedeck_app_model': {
        if (args.setModel || args.setEffort) {
          const snap = await controller.appModelSet(String(args.scriptId), {
            model: args.setModel ? String(args.setModel) : undefined,
            effort: args.setEffort ? String(args.setEffort) : undefined,
          });
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    ok: true,
                    modelLabel: snap.chat.composer.modelLabel,
                    effortLabel: snap.chat.composer.effortLabel,
                    activePrompt: snap.chat.activePrompt || null,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
        const cfg = await controller.appModelGet(String(args.scriptId));
        return {
          content: [{ type: 'text', text: JSON.stringify(cfg, null, 2) }],
        };
      }

      case 'bridgedeck_inspect_uia': {
        const bundle = await controller.inspectUia(String(args.windowMatch));
        const limit = args.maxNodes ? Math.max(10, Number(args.maxNodes)) : 220;
        const compactLines = bundle.nodes
          .slice(0, limit)
          .map((n) => `${n.ct} [${n.x},${n.y} ${n.w}x${n.h}]${n.sel ? ' *sel*' : ''}: ${JSON.stringify(n.nm)}`)
          .join('\n');
        return {
          content: [
            {
              type: 'text',
              text: `Window: ${bundle.windowTitle} (${bundle.winW}x${bundle.winH}, ${bundle.nodeCount} nodes)\n${compactLines}`,
            },
          ],
        };
      }

      case 'bridgedeck_uia_action': {
        const wm = String(args.windowMatch);
        const act = String(args.action);
        if (act === 'focus') {
          const r = await controller.uiaFocus(wm, Boolean(args.maximize));
          return { content: [{ type: 'text', text: JSON.stringify(r, null, 2) }] };
        }
        if (act === 'click') {
          const r = await controller.uiaClick(wm, {
            name: String(args.controlName || ''),
            ct: args.controlType ? String(args.controlType) : '',
            exact: Boolean(args.exact),
          });
          return { isError: !r.ok, content: [{ type: 'text', text: JSON.stringify(r, null, 2) }] };
        }
        if (act === 'send') {
          const r = await controller.uiaSend(wm, {
            text: args.text ? String(args.text) : '',
            files: Array.isArray(args.files) ? args.files.map(String) : [],
            inputHints: Array.isArray(args.inputHints) ? args.inputHints.map(String) : [],
            sendButtons: Array.isArray(args.sendButtons) ? args.sendButtons.map(String) : [],
          });
          return { isError: !r.ok, content: [{ type: 'text', text: JSON.stringify(r, null, 2) }] };
        }
        throw new Error(`未知 uia action: ${act}`);
      }

      case 'bridgedeck_import_script': {
        const saved = await controller.importScript(args.script);
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, script: saved }, null, 2) }] };
      }

      case 'bridgedeck_system_dialogs': {
        if (args.action === 'click') {
          const out = await controller.clickDialog(String(args.hwnd || '0'), String(args.buttonName || ''));
          return { isError: !out.ok, content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] };
        }
        const dialogs = await controller.scanDialogs();
        return { content: [{ type: 'text', text: JSON.stringify({ dialogs }, null, 2) }] };
      }

      case 'bridgedeck_desktop_input': {
        const kind = String(args.kind);
        if (kind === 'hotkey') {
          const r = await controller.desktopKey({
            key: String(args.key || ''),
            modifiers: Array.isArray(args.modifiers) ? args.modifiers : [],
          });
          return { content: [{ type: 'text', text: JSON.stringify(r) }] };
        }
        if (kind === 'text') {
          const r = await controller.desktopKey({
            text: String(args.text || ''),
            pressEnter: Boolean(args.pressEnter),
          });
          return { content: [{ type: 'text', text: JSON.stringify(r) }] };
        }
        let mouseAct: RemoteMouseAction;
        if (kind === 'mouse_click') {
          mouseAct = {
            kind: 'click',
            monitor: Number(args.monitor ?? 0),
            button: args.button || 'left',
            double: Boolean(args.double),
            xRatio: args.xRatio !== undefined ? Number(args.xRatio) : undefined,
            yRatio: args.yRatio !== undefined ? Number(args.yRatio) : undefined,
          };
        } else if (kind === 'mouse_move') {
          mouseAct = {
            kind: 'move_abs',
            monitor: Number(args.monitor ?? 0),
            xRatio: Number(args.xRatio ?? 0.5),
            yRatio: Number(args.yRatio ?? 0.5),
          };
        } else if (kind === 'mouse_wheel') {
          mouseAct = {
            kind: 'wheel',
            monitor: Number(args.monitor ?? 0),
            deltaY: Number(args.deltaY ?? -360),
          };
        } else {
          throw new Error(`未知 desktop_input kind: ${kind}`);
        }
        const r = await controller.desktopMouse(mouseAct);
        return { content: [{ type: 'text', text: JSON.stringify(r) }] };
      }

      case 'bridgedeck_desktop_screenshot': {
        const shot = await controller.desktopScreenshot({
          monitor: Number(args.monitor ?? 0),
          maxWidth: Number(args.maxWidth ?? 1280),
          quality: Number(args.quality ?? 68),
        });
        return {
          content: [
            {
              type: 'text',
              text: `Screen ${shot.width}x${shot.height}, Cursor=(${shot.cursorXRatio.toFixed(3)}, ${shot.cursorYRatio.toFixed(3)})`,
            },
            {
              type: 'image',
              data: shot.buffer.toString('base64'),
              mimeType: 'image/jpeg',
            },
          ],
        };
      }

      default:
        throw new Error(`未知 MCP 工具: ${name}`);
    }
  };

  const handleRpcMessage = async (msg: JsonRpcRequest) => {
    if (!msg || typeof msg.method !== 'string') return;

    // Notifications have no `id` and must not receive a response
    if (msg.id === undefined) {
      return;
    }

    try {
      if (msg.method === 'initialize') {
        const clientVersion = msg.params?.protocolVersion;
        const negotiated =
          typeof clientVersion === 'string' && ['2024-11-05', '2025-03-26', '2025-06-18'].includes(clientVersion)
            ? clientVersion
            : '2024-11-05';
        writeResponse({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: negotiated,
            capabilities: {
              tools: {},
            },
            serverInfo: {
              name: 'bridgedeck-mcp',
              version: '1.1.0',
            },
            instructions:
              'BridgeDeck Fast Script-Driven PC Automation MCP. Prefer `bridgedeck_list_capabilities` -> `bridgedeck_run_flow` / `bridgedeck_app_send` / `bridgedeck_inspect_uia` for millisecond deterministic UIA control instead of slow screenshot loops. Save new multi-step tasks via `bridgedeck_save_flow` for instant reuse.',
          },
        });
        return;
      }

      if (msg.method === 'ping') {
        writeResponse({ jsonrpc: '2.0', id: msg.id, result: {} });
        return;
      }

      if (msg.method === 'tools/list') {
        writeResponse({
          jsonrpc: '2.0',
          id: msg.id,
          result: { tools: MCP_TOOLS },
        });
        return;
      }

      if (msg.method === 'resources/list') {
        writeResponse({ jsonrpc: '2.0', id: msg.id, result: { resources: [] } });
        return;
      }

      if (msg.method === 'prompts/list') {
        writeResponse({ jsonrpc: '2.0', id: msg.id, result: { prompts: [] } });
        return;
      }

      if (msg.method === 'tools/call') {
        const toolName = String(msg.params?.name || '');
        const toolArgs = (msg.params?.arguments || {}) as Record<string, any>;
        try {
          const toolResult = await handleToolCall(toolName, toolArgs);
          writeResponse({
            jsonrpc: '2.0',
            id: msg.id,
            result: toolResult,
          });
        } catch (toolErr) {
          writeResponse({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `执行失败: ${(toolErr as Error).message}` }],
            },
          });
        }
        return;
      }

      writeResponse({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
    } catch (err) {
      writeResponse({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: (err as Error).message || 'Internal MCP error' },
      });
    }
  };

  // Hybrid stdio parser: handles both newline-delimited JSON-RPC AND Content-Length headers seamlessly
  let buffer = Buffer.alloc(0);

  const drainBuffer = () => {
    while (buffer.length > 0) {
      // Skip leading CR/LF whitespace when not reading a Content-Length body
      let startIdx = 0;
      while (startIdx < buffer.length && (buffer[startIdx] === 0x0d || buffer[startIdx] === 0x0a || buffer[startIdx] === 0x20)) {
        startIdx++;
      }
      if (startIdx > 0) buffer = buffer.subarray(startIdx);
      if (buffer.length === 0) break;

      const preview = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii');
      if (/^Content-Length:/i.test(preview)) {
        useContentLengthFraming = true;
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd < 0) break;
        const headerStr = buffer.subarray(0, headerEnd).toString('ascii');
        const m = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const contentLen = Number(m[1]);
        const bodyStart = headerEnd + 4;
        if (buffer.length < bodyStart + contentLen) break;
        const bodyStr = buffer.subarray(bodyStart, bodyStart + contentLen).toString('utf8');
        buffer = buffer.subarray(bodyStart + contentLen);
        try {
          const parsed = JSON.parse(bodyStr) as JsonRpcRequest;
          void handleRpcMessage(parsed);
        } catch {
          // ignore malformed JSON frame
        }
      } else {
        const nlIdx = buffer.indexOf(0x0a);
        if (nlIdx < 0) break;
        const lineStr = buffer.subarray(0, nlIdx).toString('utf8').trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (!lineStr) continue;
        try {
          const parsed = JSON.parse(lineStr) as JsonRpcRequest;
          void handleRpcMessage(parsed);
        } catch {
          // ignore malformed line
        }
      }
    }
  };

  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    drainBuffer();
  });

  process.stdin.on('end', () => {
    controller.close();
    process.exit(0);
  });

  process.on('SIGINT', () => {
    controller.close();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    controller.close();
    process.exit(0);
  });
}

// Run automatically when executed directly as `bridgedeck-mcp` or `node mcp.js`
const invokedDirectly = (() => {
  const argv1 = (process.argv[1] || '').replace(/\\/g, '/').toLowerCase();
  return argv1.endsWith('/mcp.js') || argv1.endsWith('/bridgedeck-mcp.cjs') || argv1.endsWith('/bridgedeck-mcp');
})();

if (invokedDirectly) {
  runMcpStdioServer().catch((err) => {
    process.stderr.write(`[bridgedeck-mcp] Fatal: ${(err as Error).message}\n`);
    process.exit(1);
  });
}
