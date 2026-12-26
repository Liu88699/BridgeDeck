#!/usr/bin/env node
/**
 * BridgeDeck Unified PC CLI (`bridgedeck`)
 *
 * Fast deterministic script-driven PC automation CLI for local AI Agents & developers.
 */
import fs from 'node:fs';
import path from 'node:path';
import { startBridgeDeckServer } from './server.js';
import { BridgeLocalController } from './local-control.js';
import { runMcpStdioServer } from './mcp.js';
import { installAgentBinToUserPath } from './extensions/agent-bin.js';
import { getDataDir } from './config.js';

function parseFlags(args: string[]) {
  const positional: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        const k = a.slice(2, eq);
        const v = a.slice(eq + 1);
        if (k === 'param' || k === 'file') {
          const cur = Array.isArray(flags[k]) ? (flags[k] as string[]) : [];
          flags[k] = [...cur, v];
        } else {
          flags[k] = v;
        }
      } else {
        const k = a.slice(2);
        const next = args[i + 1];
        const boolOnly = new Set(['json', 'sidebar', 'exact', 'wait', 'no-wait', 'maximize', 'enter', 'double', 'help']);
        if (boolOnly.has(k) || next === undefined || next.startsWith('--')) {
          flags[k] = true;
        } else {
          if (k === 'param' || k === 'file') {
            const cur = Array.isArray(flags[k]) ? (flags[k] as string[]) : [];
            flags[k] = [...cur, next];
          } else {
            flags[k] = next;
          }
          i++;
        }
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function printHelp() {
  console.log(`BridgeDeck CLI v1.1.0 — 极速脚本驱动型电脑自动化与本地 AI 桥接工具

用法:
  bridgedeck status [--json]                                  查看服务运行状态、已适配软件与预定任务流清单
  bridgedeck windows [--json]                                 列出当前电脑所有可见窗口与句柄尺寸

  # 1. 预定任务动作流 (最快！一次调用完成多步电脑操作，免截图循环)
  bridgedeck flow list [--json]                               查看所有预定任务动作流 (.bridgedeck-flow.json)
  bridgedeck flow run <flowId或json路径> [--param k=v ...]     极速执行预定任务动作流
  bridgedeck flow save <file.bridgedeck-flow.json>            导入/保存新的预定任务动作流供后续复用

  # 2. 已适配桌面软件/AI 原生操控 (MiniMax Code / Antigravity / Muse / generic_uia_v1)
  bridgedeck scripts list [--json]                            列出已安装的应用适配脚本
  bridgedeck scripts import <file.bridgedeck-script.json>     导入跨电脑应用适配脚本
  bridgedeck app launch <scriptId>                            自动寻路并启动目标电脑软件
  bridgedeck app snapshot <scriptId> [--sidebar] [--json]     毫秒级读取目标软件界面结构与最新聊天流
  bridgedeck app send <scriptId> "<消息>" [--file <路径>] [--no-wait]
                                                              发送消息与文件给桌面软件 (默认自动等待回复完成)
  bridgedeck app click <scriptId> "<按钮名>" [--region sidebar|main] [--exact]
  bridgedeck app model <scriptId> [--model <模型>] [--effort <强度>]

  # 3. 任意未适配软件极速 UIA 探查与键鼠直控
  bridgedeck uia inspect "<窗口关键字>" [--max 200] [--out dump.json]
  bridgedeck uia click "<窗口关键字>" "<控件名>" [--exact] [--ct Button]
  bridgedeck uia send "<窗口关键字>" "<文本>" [--hint "<输入框提示>"] [--send-btn "<发送按钮>"]
  bridgedeck dialogs [--click <hwnd> "<按钮名>"]               扫描或一键点击全局系统弹窗
  bridgedeck input hotkey <key> [--mod ctrl,shift]            发送全局快捷键 (如: bridgedeck input hotkey c --mod ctrl)
  bridgedeck input text "<内容>" [--enter]                    零剪贴板 Unicode 极速直输文字
  bridgedeck input click <xRatio> <yRatio> [--button left|right] [--double]
  bridgedeck screenshot [--monitor 0] [--out screen.jpg]      抓取显示器高清 JPEG 截图

  # 4. 服务与 Agent 接入
  bridgedeck mcp                                              启动标准 MCP (stdio) 服务供 Agent 挂载
  bridgedeck install-path                                     将 bridgedeck 注册到当前系统用户 PATH
  bridgedeck serve                                            后台常驻启动 BridgeDeck PC Agent 服务
`);
}

async function startDaemon() {
  const runtime = await startBridgeDeckServer();
  const pairing = await runtime.getPairingBundle();
  console.log('====================================================');
  console.log(` BridgeDeck PC Agent 已启动 (v1.1.0 · 监听端口 :${runtime.port})`);
  console.log(` 设备名称: ${pairing.deviceName} (${pairing.deviceId})`);
  console.log(` 局域网地址: ${pairing.lanUrls.join(', ')}`);
  console.log(` 6 位配对码: ${pairing.pairCode}`);
  console.log('====================================================');

  const shutdown = async () => {
    console.log('\n正在优雅关闭 BridgeDeck...');
    await runtime.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const binName = path.basename(process.argv[1] || '').toLowerCase();

  // Backward compatibility: `bridgedeck-agent` with no args starts the server daemon
  if (rawArgs.length === 0 && binName.includes('bridgedeck-agent')) {
    await startDaemon();
    return;
  }

  if (rawArgs.length === 0 || rawArgs[0] === 'help' || rawArgs[0] === '--help' || rawArgs[0] === '-h') {
    printHelp();
    return;
  }

  const cmd = rawArgs[0];
  if (cmd === 'serve' || cmd === 'daemon') {
    await startDaemon();
    return;
  }

  if (cmd === 'mcp') {
    await runMcpStdioServer();
    return;
  }

  if (cmd === 'install-path') {
    const res = await installAgentBinToUserPath(getDataDir());
    console.log(`✅ 已将 ${res.binDir} 配置到系统用户 PATH（新开终端可直接输入 bridgedeck）`);
    return;
  }

  const { positional, flags } = parseFlags(rawArgs.slice(1));
  const asJson = Boolean(flags.json);
  const controller = new BridgeLocalController();

  try {
    if (cmd === 'status') {
      const st = await controller.getStatus();
      if (asJson) {
        console.log(JSON.stringify(st, null, 2));
      } else {
        console.log(`BridgeDeck 状态: ${st.daemonRunning ? `常驻服务已连接 (:${st.port})` : '离线直连模式 (Direct Headless)'}`);
        console.log(`设备名称: ${st.deviceName} | 可见桌面窗口: ${st.windowsCount} 个`);
        console.log(`已安装应用适配脚本 (${st.scripts.length}): ${st.scripts.map((s) => `${s.id}[${s.name}]`).join(', ')}`);
        console.log(`预定任务动作流 (${st.flows.length}): ${st.flows.map((f) => `${f.id}(${f.stepCount}步)`).join(', ')}`);
      }
      return;
    }

    if (cmd === 'windows') {
      const wins = await controller.listWindows();
      if (asJson) {
        console.log(JSON.stringify(wins, null, 2));
      } else {
        for (const w of wins) {
          console.log(`[${w.hwnd}] ${w.processName} | ${w.title} (${w.width}x${w.height})`);
        }
      }
      return;
    }

    if (cmd === 'scripts') {
      const sub = positional[0] || 'list';
      if (sub === 'list') {
        const list = await controller.listScripts();
        if (asJson) console.log(JSON.stringify(list, null, 2));
        else list.forEach((s) => console.log(`- ${s.id} | ${s.name} (driver=${s.driver}, match="${s.app.windowTitleMatch}")`));
        return;
      }
      if (sub === 'import') {
        const file = positional[1];
        if (!file) throw new Error('用法: bridgedeck scripts import <file.bridgedeck-script.json>');
        const parsed = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
        const saved = await controller.importScript(parsed);
        console.log(`✅ 已导入脚本: ${saved.id} (${saved.name})`);
        return;
      }
    }

    if (cmd === 'flow') {
      const sub = positional[0] || 'list';
      if (sub === 'list') {
        const list = await controller.listFlows();
        if (asJson) {
          console.log(JSON.stringify(list, null, 2));
        } else {
          for (const f of list) {
            const pStr = (f.params || []).map((p) => `${p.name}${p.required ? '*' : ''}`).join(', ');
            console.log(`- ${f.id} (${f.steps.length}步): ${f.name}${pStr ? ` [参数: ${pStr}]` : ''}`);
          }
        }
        return;
      }
      if (sub === 'save') {
        const file = positional[1];
        if (!file) throw new Error('用法: bridgedeck flow save <file.bridgedeck-flow.json>');
        const parsed = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
        const saved = await controller.saveFlow(parsed);
        console.log(`✅ 已保存预定任务动作流: ${saved.id} (${saved.name})`);
        return;
      }
      if (sub === 'run') {
        const target = positional[1];
        if (!target) throw new Error('用法: bridgedeck flow run <flowId或json文件> [--param key=val]');
        const params: Record<string, string> = {};
        if (typeof flags['params-json'] === 'string') {
          Object.assign(params, JSON.parse(flags['params-json']));
        }
        const kvList = Array.isArray(flags.param) ? flags.param : typeof flags.param === 'string' ? [flags.param] : [];
        for (const kv of kvList) {
          const eq = kv.indexOf('=');
          if (eq > 0) params[kv.slice(0, eq)] = kv.slice(eq + 1);
        }

        const isFile = fs.existsSync(path.resolve(target)) && target.endsWith('.json');
        const res = isFile
          ? await controller.runAdhocFlow(JSON.parse(fs.readFileSync(path.resolve(target), 'utf8')), params)
          : await controller.runFlow(target, params);

        if (asJson) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          console.log(`${res.ok ? '✅' : '❌'} 动作流「${res.flowName}」总耗时 ${res.totalDurationMs}ms`);
          for (const st of res.steps) {
            console.log(`  [${st.ok ? 'OK' : 'ERR'} ${st.durationMs}ms] #${st.index + 1} ${st.label}${st.detail ? ` — ${st.detail}` : ''}`);
          }
          if (res.finalOutput !== undefined) {
            console.log('输出:', typeof res.finalOutput === 'string' ? res.finalOutput : JSON.stringify(res.finalOutput, null, 2));
          }
          if (!res.ok && res.error) {
            console.error(res.error);
          }
        }
        if (!res.ok) process.exitCode = 1;
        return;
      }
    }

    if (cmd === 'app') {
      const sub = positional[0];
      const scriptId = positional[1];
      if (!sub || !scriptId) throw new Error('用法: bridgedeck app <launch|snapshot|send|click|model> <scriptId> ...');

      if (sub === 'launch') {
        const out = await controller.appLaunch(scriptId);
        console.log(JSON.stringify(out, null, 2));
        return;
      }
      if (sub === 'snapshot') {
        const snap = await controller.appSnapshot(scriptId, Boolean(flags.sidebar));
        if (asJson) {
          console.log(JSON.stringify(snap, null, 2));
        } else {
          console.log(`[${snap.appName}] 运行=${snap.appRunning} | 页面=${snap.pageTitle} (${snap.pageType}) | 思考中=${Boolean(snap.chat.isThinking)}`);
          console.log(`模型=${snap.chat.composer.modelLabel || '-'} | 权限=${snap.chat.composer.permissionLabel || '-'} | 对话轮数=${snap.chat.messages.length}`);
          const last = snap.chat.messages[snap.chat.messages.length - 1];
          if (last) {
            const preview = last.blocks.map((b) => ('text' in b ? b.text : '')).filter(Boolean).join(' ').slice(0, 180);
            console.log(`最新消息 (${last.role}): ${preview}`);
          }
        }
        return;
      }
      if (sub === 'click') {
        const name = positional[2];
        if (!name) throw new Error('用法: bridgedeck app click <scriptId> "<按钮名>"');
        const snap = await controller.appClick(scriptId, {
          name,
          region: typeof flags.region === 'string' ? flags.region : '',
          exact: Boolean(flags.exact),
          ct: typeof flags.ct === 'string' ? flags.ct : '',
        });
        console.log(asJson ? JSON.stringify(snap, null, 2) : `✅ 已点击「${name}」，当前页面：${snap.pageTitle}`);
        return;
      }
      if (sub === 'send') {
        const text = positional[2] || (typeof flags.text === 'string' ? flags.text : '');
        const files = Array.isArray(flags.file) ? flags.file : typeof flags.file === 'string' ? [flags.file] : [];
        const waitForCompletion = !flags['no-wait'];
        const timeoutMs = typeof flags.timeout === 'string' ? Number(flags.timeout) : 90000;
        const out = await controller.appSend(scriptId, { text, absFiles: files, waitForCompletion, timeoutMs });
        if (asJson) {
          console.log(JSON.stringify(out, null, 2));
        } else {
          console.log(`✅ 发送完成 (状态: ${out.completed ? '回复完毕' : '运行中或待确认'})`);
          if (out.assistantReply) {
            console.log('\n--- 助手回复 ---\n' + out.assistantReply);
          }
          if (out.snapshot.chat.activePrompt) {
            console.log('\n⚠️ 检测到待确认提示框:', JSON.stringify(out.snapshot.chat.activePrompt));
          }
        }
        return;
      }
      if (sub === 'model') {
        if (typeof flags.model === 'string' || typeof flags.effort === 'string') {
          const snap = await controller.appModelSet(scriptId, {
            model: typeof flags.model === 'string' ? flags.model : undefined,
            effort: typeof flags.effort === 'string' ? flags.effort : undefined,
          });
          console.log(`✅ 当前模型: ${snap.chat.composer.modelLabel} ${snap.chat.composer.effortLabel || ''}`);
        } else {
          const cfg = await controller.appModelGet(scriptId);
          console.log(JSON.stringify(cfg, null, 2));
        }
        return;
      }
    }

    if (cmd === 'uia') {
      const sub = positional[0];
      const match = positional[1];
      if (!sub || !match) throw new Error('用法: bridgedeck uia <inspect|click|send|focus> "<窗口关键字>" ...');

      if (sub === 'inspect') {
        const bundle = await controller.inspectUia(match);
        const max = typeof flags.max === 'string' ? Number(flags.max) : bundle.nodes.length;
        const outObj = { ...bundle, nodes: bundle.nodes.slice(0, max) };
        const json = JSON.stringify(outObj, null, 2);
        if (typeof flags.out === 'string') {
          fs.writeFileSync(path.resolve(flags.out), json, 'utf8');
          console.log(`✅ 已导出 ${outObj.nodes.length}/${bundle.nodeCount} 个 UIA 控件 -> ${path.resolve(flags.out)}`);
        } else {
          console.log(json);
        }
        return;
      }
      if (sub === 'focus') {
        const res = await controller.uiaFocus(match, Boolean(flags.maximize));
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (sub === 'click') {
        const name = positional[2];
        if (!name) throw new Error('用法: bridgedeck uia click "<窗口关键字>" "<控件名>"');
        const res = await controller.uiaClick(match, {
          name,
          exact: Boolean(flags.exact),
          ct: typeof flags.ct === 'string' ? flags.ct : '',
        });
        console.log(JSON.stringify(res, null, 2));
        if (!res.ok) process.exitCode = 1;
        return;
      }
      if (sub === 'send') {
        const text = positional[2] || '';
        const res = await controller.uiaSend(match, {
          text,
          inputHints: typeof flags.hint === 'string' ? [flags.hint] : [],
          sendButtons: typeof flags['send-btn'] === 'string' ? [flags['send-btn']] : [],
        });
        console.log(JSON.stringify(res, null, 2));
        return;
      }
    }

    if (cmd === 'dialogs') {
      if (flags.click) {
        const hwnd = typeof flags.click === 'string' ? flags.click : positional[0];
        const btnName = typeof flags.click === 'string' ? positional[0] : positional[1];
        if (!hwnd || !btnName) throw new Error('用法: bridgedeck dialogs --click <hwnd> "<按钮名>"');
        const res = await controller.clickDialog(hwnd, btnName);
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      const dialogs = await controller.scanDialogs();
      console.log(JSON.stringify({ dialogs }, null, 2));
      return;
    }

    if (cmd === 'input') {
      const sub = positional[0];
      if (sub === 'hotkey' || sub === 'key') {
        const key = positional[1];
        if (!key) throw new Error('用法: bridgedeck input hotkey <key> [--mod ctrl,shift]');
        const mods =
          typeof flags.mod === 'string'
            ? (flags.mod.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) as Array<'ctrl' | 'alt' | 'shift' | 'win'>)
            : [];
        const res = await controller.desktopKey({ key, modifiers: mods });
        console.log(JSON.stringify(res));
        return;
      }
      if (sub === 'text') {
        const text = positional[1] || '';
        const res = await controller.desktopKey({ text, pressEnter: Boolean(flags.enter) });
        console.log(JSON.stringify(res));
        return;
      }
      if (sub === 'click') {
        const xRatio = Number(positional[1] ?? 0.5);
        const yRatio = Number(positional[2] ?? 0.5);
        const button = (typeof flags.button === 'string' ? flags.button : 'left') as 'left' | 'right' | 'middle';
        const res = await controller.desktopMouse({
          kind: 'click',
          monitor: typeof flags.monitor === 'string' ? Number(flags.monitor) : 0,
          xRatio,
          yRatio,
          button,
          double: Boolean(flags.double),
        });
        console.log(JSON.stringify(res));
        return;
      }
    }

    if (cmd === 'screenshot') {
      const outFile = path.resolve(typeof flags.out === 'string' ? flags.out : 'bridgedeck-screen.jpg');
      const shot = await controller.desktopScreenshot({
        monitor: typeof flags.monitor === 'string' ? Number(flags.monitor) : 0,
      });
      fs.writeFileSync(outFile, shot.buffer);
      console.log(`✅ 截图已保存 (${shot.width}x${shot.height}, ${Math.round(shot.buffer.length / 1024)} KB) -> ${outFile}`);
      return;
    }

    printHelp();
    process.exitCode = 1;
  } finally {
    controller.close();
  }
}

main().catch((err) => {
  console.error(`❌ 执行失败: ${(err as Error).message}`);
  process.exit(1);
});
