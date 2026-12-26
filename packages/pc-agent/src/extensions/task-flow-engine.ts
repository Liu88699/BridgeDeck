import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  AppAdapterScript,
  AppTaskFlow,
  TaskFlowRunResult,
  TaskFlowStep,
  TaskFlowStepResult,
} from '@bridgedeck/shared';
import { AppScriptRunner } from './app-script-runner.js';
import { RemoteDesktopExtension } from './remote-desktop.js';

const execFileAsync = promisify(execFile);

export function createBuiltinTaskFlows(): AppTaskFlow[] {
  const now = '2026-12-26T00:00:00.000Z';
  return [
    {
      id: 'flow-delegate-minimax',
      name: '极速调用 MiniMax Code 执行任务并取回结果',
      version: '1.0.0',
      author: 'BridgeDeck Official',
      description: '通过本机 UIA 预定脚本自动唤醒 MiniMax Code、投递指令与本地文件、轮询等待思考完成并直接返回结构化回复（零截图 VLM 耗时）。',
      tags: ['ai', 'minimax', 'delegate'],
      params: [
        { name: 'prompt', description: '要发给 MiniMax Code 的任务指令', required: true },
        { name: 'file', description: '可选：要一并投递的本机文件绝对路径', required: false, defaultValue: '' },
      ],
      steps: [
        { type: 'launch_app', label: '确保 MiniMax Code 已启动', scriptId: 'script-minimax-code' },
        {
          type: 'uia_send',
          label: '注入任务指令并等待完成',
          scriptId: 'script-minimax-code',
          text: '{{prompt}}',
          files: ['{{file}}'],
          waitForCompletion: true,
          timeoutMs: 90000,
        },
      ],
      builtIn: true,
      updatedAt: now,
    },
    {
      id: 'flow-delegate-antigravity',
      name: '极速调用 Antigravity 反重力执行任务',
      version: '1.0.0',
      author: 'BridgeDeck Official',
      description: '通过本机 UIA 预定脚本自动向 Antigravity 投递指令与上下文文件，同步等待任务回复或审查请求。',
      tags: ['ai', 'antigravity', 'delegate'],
      params: [
        { name: 'prompt', description: '要发给 Antigravity 的指令', required: true },
        { name: 'file', description: '可选：附带的本机文件绝对路径', required: false, defaultValue: '' },
      ],
      steps: [
        { type: 'launch_app', label: '确保 Antigravity 已启动', scriptId: 'script-antigravity' },
        {
          type: 'uia_send',
          label: '发送指令并同步状态',
          scriptId: 'script-antigravity',
          text: '{{prompt}}',
          files: ['{{file}}'],
          waitForCompletion: true,
          timeoutMs: 90000,
        },
      ],
      builtIn: true,
      updatedAt: now,
    },
    {
      id: 'flow-open-url-extract',
      name: '极速打开网页并提取无障碍结构（免截图爬虫/操作）',
      version: '1.0.0',
      author: 'BridgeDeck Official',
      description: '直接调用系统浏览器打开指定网址，通过 Windows UIA 在百毫秒内提取页面所有可点击按钮、输入框与文本坐标，无需视觉大模型看图。',
      tags: ['browser', 'uia', 'fast'],
      params: [
        { name: 'url', description: '要打开的目标网址 (https://...)', required: true, defaultValue: 'https://example.com' },
        { name: 'browserMatch', description: '浏览器窗口匹配名 (Edge 或 Chrome)', required: false, defaultValue: 'Edge' },
      ],
      steps: [
        {
          type: 'launch_app',
          label: '在浏览器打开目标网址',
          target: '{{url}}',
          waitWindowMatch: '{{browserMatch}}',
          timeoutMs: 6000,
        },
        { type: 'sleep', label: '等待页面首屏渲染', ms: 900 },
        {
          type: 'extract_uia',
          label: '极速提取浏览器页面 UIA 控件树',
          windowMatch: '{{browserMatch}}',
          maxNodes: 220,
        },
      ],
      builtIn: true,
      updatedAt: now,
    },
    {
      id: 'flow-quick-notepad-note',
      name: '极速打开记事本写入笔记（毫秒级原生键鼠基准流）',
      version: '1.0.0',
      author: 'BridgeDeck Official',
      description: '演示纯预定脚本驱动桌面软件：拉起记事本 → UIA 零延迟检测窗口就绪 → Win32 Unicode 零剪贴板直输文本，全程 < 1 秒。',
      tags: ['desktop', 'notepad', 'demo'],
      params: [
        { name: 'content', description: '要写入记事本的文本内容', required: true, defaultValue: 'BridgeDeck Fast Script Automation!' },
      ],
      steps: [
        {
          type: 'launch_app',
          label: '启动 Windows 记事本',
          target: 'notepad.exe',
          waitWindowMatch: 'Notepad',
          timeoutMs: 5000,
        },
        {
          type: 'type_text',
          label: 'Unicode 极速直输内容',
          windowMatch: 'Notepad',
          text: '{{content}}',
          pressEnter: true,
          waitMs: 120,
        },
        {
          type: 'extract_uia',
          label: '确认记事本窗口状态',
          windowMatch: 'Notepad',
          maxNodes: 60,
        },
      ],
      builtIn: true,
      updatedAt: now,
    },
  ];
}

function interpolateString(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key: string) => {
    return vars[key] !== undefined ? String(vars[key]) : '';
  });
}

function interpolateValue<T>(val: T, vars: Record<string, string>): T {
  if (typeof val === 'string') {
    return interpolateString(val, vars) as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map((item) => interpolateValue(item, vars)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = interpolateValue(v, vars);
    }
    return out as T;
  }
  return val;
}

export class TaskFlowEngine {
  constructor(
    private readonly scriptRunner: AppScriptRunner,
    private readonly remoteDesktop: RemoteDesktopExtension,
    private readonly getScripts: () => AppAdapterScript[],
  ) {}

  private resolveScript(scriptId?: string): AppAdapterScript | undefined {
    if (!scriptId) return undefined;
    return this.getScripts().find((s) => s.id === scriptId);
  }

  private async resolveWindowMatch(scriptId?: string, explicitMatch?: string): Promise<{ match: string; uiaMatch?: string }> {
    if (explicitMatch && explicitMatch.trim()) {
      // Support localized Notepad ('记事本' vs 'Notepad') transparently
      if (explicitMatch.toLowerCase() === 'notepad') {
        const probeEn = await this.scriptRunner.dumpRawWindowNodes('Notepad');
        if (probeEn.running) return { match: 'Notepad' };
        const probeZh = await this.scriptRunner.dumpRawWindowNodes('记事本');
        if (probeZh.running) return { match: '记事本' };
      }
      return { match: explicitMatch.trim() };
    }
    const sc = this.resolveScript(scriptId);
    if (sc) {
      return { match: sc.app.windowTitleMatch, uiaMatch: sc.app.uiaWindowMatch };
    }
    throw new Error('步骤缺少 scriptId 或 windowMatch');
  }

  async runFlow(flow: AppTaskFlow, inputParams: Record<string, string> = {}): Promise<TaskFlowRunResult> {
    const tStart = Date.now();
    const vars: Record<string, string> = {};
    for (const p of flow.params || []) {
      if (p.defaultValue !== undefined) vars[p.name] = p.defaultValue;
    }
    for (const [k, v] of Object.entries(inputParams || {})) {
      if (v !== undefined && v !== null) vars[k] = String(v);
    }
    for (const p of flow.params || []) {
      if (p.required && (!vars[p.name] || !vars[p.name].trim())) {
        return {
          ok: false,
          flowId: flow.id,
          flowName: flow.name,
          totalDurationMs: 0,
          steps: [],
          error: `缺少必填参数: ${p.name} (${p.description})`,
        };
      }
    }

    const stepResults: TaskFlowStepResult[] = [];
    let lastOutput: unknown = undefined;

    for (let i = 0; i < flow.steps.length; i++) {
      const rawStep = flow.steps[i];
      const step = interpolateValue<TaskFlowStep>(rawStep, vars);
      const label = step.label || `${step.type} #${i + 1}`;
      const s0 = Date.now();

      try {
        const res = await this.executeStep(step);
        const dur = Date.now() - s0;
        if (res.output !== undefined) lastOutput = res.output;
        stepResults.push({
          index: i,
          type: step.type,
          label,
          ok: true,
          durationMs: dur,
          detail: res.detail,
          output: res.output,
        });
      } catch (err) {
        const dur = Date.now() - s0;
        const msg = (err as Error).message || String(err);
        stepResults.push({
          index: i,
          type: step.type,
          label,
          ok: false,
          durationMs: dur,
          detail: msg,
        });
        return {
          ok: false,
          flowId: flow.id,
          flowName: flow.name,
          totalDurationMs: Date.now() - tStart,
          steps: stepResults,
          finalOutput: lastOutput,
          error: `步骤 #${i + 1}「${label}」执行失败: ${msg}`,
        };
      }
    }

    return {
      ok: true,
      flowId: flow.id,
      flowName: flow.name,
      totalDurationMs: Date.now() - tStart,
      steps: stepResults,
      finalOutput: lastOutput,
    };
  }

  private async executeStep(step: TaskFlowStep): Promise<{ detail?: string; output?: unknown }> {
    switch (step.type) {
      case 'launch_app': {
        if (step.scriptId) {
          const sc = this.resolveScript(step.scriptId);
          if (!sc) throw new Error(`未找到适配脚本: ${step.scriptId}`);
          const st = await this.scriptRunner.ensureAppRunning(sc);
          if (!st.running) throw new Error(`未能启动或检测到目标软件: ${sc.name}`);
          return { detail: `${sc.name} 已就绪`, output: st };
        }
        if (step.target) {
          const tgt = step.target.trim();
          if (/^https?:\/\//i.test(tgt)) {
            await execFileAsync('cmd.exe', ['/c', 'start', '', tgt], { timeout: 6000, windowsHide: true });
          } else {
            const child = spawn(tgt, step.args || [], { detached: true, stdio: 'ignore', shell: false });
            child.unref();
          }
          if (step.waitWindowMatch) {
            const deadline = Date.now() + Math.max(1000, step.timeoutMs ?? 6000);
            let ready = false;
            while (Date.now() < deadline) {
              const { match } = await this.resolveWindowMatch(undefined, step.waitWindowMatch);
              const dump = await this.scriptRunner.dumpRawWindowNodes(match);
              if (dump.running) {
                ready = true;
                break;
              }
              await new Promise((r) => setTimeout(r, 140));
            }
            if (!ready) throw new Error(`等待窗口「${step.waitWindowMatch}」超时`);
          }
          return { detail: `已拉起 ${tgt}` };
        }
        throw new Error('launch_app 需要提供 scriptId 或 target');
      }

      case 'focus_window': {
        const { match } = await this.resolveWindowMatch(undefined, step.windowMatch);
        const focused = await this.scriptRunner.focusWindow(match, Boolean(step.maximize));
        if (!focused.running) throw new Error(`未找到运行窗口: ${step.windowMatch}`);
        return { detail: `已置顶窗口: ${focused.title || match}` };
      }

      case 'uia_click': {
        if (step.scriptId) {
          const sc = this.resolveScript(step.scriptId);
          if (!sc) throw new Error(`未找到适配脚本: ${step.scriptId}`);
          const snap = await this.scriptRunner.clickControl(sc, {
            name: step.name,
            exact: step.exact,
            region: step.region,
            occ: step.occurrence,
            ct: step.controlType,
            forceClick: step.forceClick,
            waitMs: step.waitMs ?? 280,
          });
          return { detail: `已在 ${sc.name} 点击控件「${step.name}」`, output: { pageTitle: snap.pageTitle } };
        }
        const { match, uiaMatch } = await this.resolveWindowMatch(step.scriptId, step.windowMatch);
        const res = await this.scriptRunner.clickRawWindowControl(match, {
          name: step.name,
          uiaWindowMatch: uiaMatch,
          exact: step.exact,
          region: step.region,
          occ: step.occurrence,
          ct: step.controlType,
          forceClick: step.forceClick,
          waitMs: step.waitMs ?? 250,
        });
        if (!res.ok) throw new Error(res.error || `未找到控件: ${step.name}`);
        return { detail: `已点击控件「${step.name}」`, output: res };
      }

      case 'uia_send': {
        const cleanFiles = (step.files || []).map((f) => f.trim()).filter(Boolean);
        if (step.scriptId) {
          const sc = this.resolveScript(step.scriptId);
          if (!sc) throw new Error(`未找到适配脚本: ${step.scriptId}`);
          const out = await this.scriptRunner.sendAndWaitForReply(sc, step.text || '', cleanFiles, {
            waitForCompletion: step.waitForCompletion,
            timeoutMs: step.timeoutMs,
          });
          return {
            detail: step.waitForCompletion
              ? `${sc.name} 已处理完毕 (${out.completed ? '已完成' : '等待确认/超时'})`
              : `已发送到 ${sc.name}`,
            output: {
              completed: out.completed,
              assistantReply: out.assistantReply,
              pageTitle: out.snapshot.pageTitle,
              activePrompt: out.snapshot.chat.activePrompt || null,
            },
          };
        }
        const { match, uiaMatch } = await this.resolveWindowMatch(undefined, step.windowMatch);
        const res = await this.scriptRunner.sendRawWindowInput(match, {
          text: step.text,
          files: cleanFiles,
          inputHints: step.inputHints,
          sendButtons: step.sendButtons,
          uiaWindowMatch: uiaMatch,
        });
        if (!res.running) throw new Error(`目标窗口未运行: ${match}`);
        return { detail: `已向窗口「${res.title || match}」发送输入`, output: res };
      }

      case 'wait_uia': {
        const { match, uiaMatch } = await this.resolveWindowMatch(step.scriptId, step.windowMatch);
        const wantState = step.state || 'appear';
        const needle = step.containsName.toLowerCase();
        const deadline = Date.now() + Math.max(500, step.timeoutMs ?? 10000);

        while (Date.now() < deadline) {
          const dump = await this.scriptRunner.dumpRawWindowNodes(match, uiaMatch);
          const matched = Boolean(
            dump.running &&
              (dump.nodes || []).some(
                (n) =>
                  (!step.controlType || n.ct.toLowerCase() === step.controlType.toLowerCase()) &&
                  (n.nm || '').toLowerCase().includes(needle),
              ),
          );
          if ((wantState === 'appear' && matched) || (wantState === 'disappear' && !matched)) {
            return { detail: `条件满足: 控件「${step.containsName}」已${wantState === 'appear' ? '出现' : '消失'}` };
          }
          await new Promise((r) => setTimeout(r, 140));
        }
        throw new Error(`等待控件「${step.containsName}」${wantState === 'appear' ? '出现' : '消失'}超时`);
      }

      case 'hotkey': {
        if (step.windowMatch) {
          const { match } = await this.resolveWindowMatch(undefined, step.windowMatch);
          await this.scriptRunner.focusWindow(match, false);
        }
        await this.remoteDesktop.sendKey({ key: step.key, modifiers: step.modifiers });
        if (step.waitMs) await new Promise((r) => setTimeout(r, step.waitMs));
        return {
          detail: `已发送快捷键 ${[...(step.modifiers || []), step.key].join('+')}`,
        };
      }

      case 'type_text': {
        if (step.windowMatch) {
          const { match } = await this.resolveWindowMatch(undefined, step.windowMatch);
          await this.scriptRunner.focusWindow(match, false);
        }
        await this.remoteDesktop.sendKey({ text: step.text, pressEnter: step.pressEnter });
        if (step.waitMs) await new Promise((r) => setTimeout(r, step.waitMs));
        return { detail: `已直输文本 (${step.text.length} 字)` };
      }

      case 'mouse': {
        const res = await this.remoteDesktop.sendMouse(step.action);
        if (step.waitMs) await new Promise((r) => setTimeout(r, step.waitMs));
        return { detail: `已执行鼠标动作 ${step.action.kind}`, output: res };
      }

      case 'handle_dialog': {
        const dialogs = await this.scriptRunner.scanSystemDialogs();
        const actionable = dialogs.filter((d) => d.canRemoteClick && d.actions.length > 0);
        if (actionable.length === 0) {
          if (step.optional !== false) return { detail: '当前无系统弹窗，跳过' };
          throw new Error('未检测到可点击的系统弹窗');
        }
        const dlg = actionable[0];
        const keywords = step.buttonKeywords && step.buttonKeywords.length > 0
          ? step.buttonKeywords
          : ['允许', '确定', '是', '同意', '继续', 'Allow', 'OK', 'Yes'];
        const chosen =
          dlg.actions.find((a) => keywords.some((k) => a.label.toLowerCase().includes(k.toLowerCase()))) ||
          dlg.actions.find((a) => a.primary) ||
          dlg.actions[0];
        const clicked = await this.scriptRunner.clickSystemDialog(dlg.hwnd, chosen.clickName);
        if (!clicked.ok && !step.optional) throw new Error(clicked.error || '点击系统弹窗失败');
        return { detail: `已处理弹窗「${dlg.title}」-> ${chosen.label}`, output: clicked };
      }

      case 'extract_uia': {
        if (step.scriptId) {
          const sc = this.resolveScript(step.scriptId);
          if (!sc) throw new Error(`未找到适配脚本: ${step.scriptId}`);
          const snap = await this.scriptRunner.getSnapshot(sc, false);
          return { detail: `已提取 ${sc.name} 结构化快照`, output: snap };
        }
        const { match } = await this.resolveWindowMatch(undefined, step.windowMatch);
        const bundle = await this.scriptRunner.inspectWindowUia(match);
        const limit = step.maxNodes && step.maxNodes > 0 ? step.maxNodes : 200;
        return {
          detail: `已提取窗口「${bundle.windowTitle}」${Math.min(limit, bundle.nodeCount)}/${bundle.nodeCount} 个控件`,
          output: {
            ...bundle,
            nodes: bundle.nodes.slice(0, limit),
          },
        };
      }

      case 'sleep': {
        const ms = Math.max(0, Math.min(30000, Number(step.ms) || 0));
        await new Promise((r) => setTimeout(r, ms));
        return { detail: `等待 ${ms}ms` };
      }
    }
  }
}
