window.bootInfo = null;
let latestInspectBundle = null;
let latestAgentIntegration = null;

window.toast = function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => (el.style.display = 'none'), 3200);
};

window.apiFetch = async function apiFetch(path, options = {}) {
  const headers = {
    'x-bridgedeck-admin': window.bootInfo.adminSecret,
    ...(options.headers || {}),
  };
  if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${window.bootInfo.apiBase}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

function setupTabs() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.section').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'scripts') {
        window.refreshScripts();
      }
      if (btn.dataset.tab === 'agent') {
        window.refreshAgentTab();
      }
    });
  });
}

window.refreshAll = async function refreshAll() {
  const [pairing, cfg, audit] = await Promise.all([
    window.apiFetch('/api/pairing'),
    window.apiFetch('/api/config'),
    window.apiFetch('/api/audit?limit=40'),
  ]);

  document.getElementById('qrImg').src = pairing.qrDataUrl;
  document.getElementById('pairCodeText').textContent = pairing.pairCode;
  document.getElementById('deviceIdText').textContent = pairing.deviceId;
  document.getElementById('lanUrlsText').textContent = `局域网地址：${pairing.lanUrls.join(' , ')}`;
  document.getElementById('relayUrlText').textContent = pairing.relayPublicUrl || '未配置（可在左侧配置自建域名）';

  document.getElementById('statusPill').innerHTML = `
    <div><span class="dot ok"></span>本地服务运行中 (:${cfg.port})</div>
    <div><span class="dot ${cfg.relayConnected ? 'ok' : 'off'}"></span>远程中继：${cfg.relayConnected ? '已连通' : '未连接'}</div>
    <div>已绑定手机：${cfg.pairedDevices.length} 台</div>
  `;

  // Workspaces
  const wsEl = document.getElementById('workspacesList');
  wsEl.innerHTML = cfg.workspaces
    .map(
      (w) => `
    <div class="list-item">
      <div>
        <div><strong>${escapeHtml(w.name)}</strong></div>
        <div class="mono">${escapeHtml(w.path)}</div>
      </div>
      <button class="btn danger sm" data-del-ws="${escapeHtml(w.id)}">移除</button>
    </div>`,
    )
    .join('');
  wsEl.querySelectorAll('[data-del-ws]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await window.apiFetch(`/api/workspaces/${btn.dataset.delWs}`, { method: 'DELETE' });
      window.toast('已移除工作区');
      window.refreshAll();
    });
  });

  // Relay
  document.getElementById('relayEnabled').checked = Boolean(cfg.relay.enabled);
  document.getElementById('relayServerUrl').value = cfg.relay.serverUrl || '';
  document.getElementById('relaySecret').value = cfg.relay.relaySecret || '';
  document.getElementById('relayStatusLabel').textContent = cfg.relayConnected
    ? '状态：已安全连接至自建中继'
    : cfg.relay.enabled
      ? `状态：连接中 (${cfg.relayError || '等待服务器响应'})`
      : '状态：未启用';

  // Paired devices
  const devEl = document.getElementById('devicesList');
  devEl.innerHTML =
    cfg.pairedDevices.length === 0
      ? '<div class="muted">暂无已配对手机，请扫码配对。</div>'
      : cfg.pairedDevices
          .map(
            (d) => `
        <div class="list-item">
          <div>
            <div><strong>${escapeHtml(d.name)}</strong> (${escapeHtml(d.platform)})</div>
            <div class="muted">绑定时间：${new Date(d.createdAt).toLocaleString()}</div>
          </div>
          <button class="btn danger sm" data-revoke="${escapeHtml(d.id)}">吊销授权</button>
        </div>`,
          )
          .join('');
  devEl.querySelectorAll('[data-revoke]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await window.apiFetch(`/api/devices/${btn.dataset.revoke}`, { method: 'DELETE' });
      window.toast('已吊销该手机授权');
      window.refreshAll();
    });
  });

  // Audit logs
  const audEl = document.getElementById('auditList');
  audEl.innerHTML = audit.logs
    .map(
      (l) => `
    <div class="list-item" style="padding:8px 10px; font-size:12px;">
      <div><span class="mono">[${escapeHtml(l.action)}]</span> ${escapeHtml(l.detail)}</div>
      <div class="muted">${new Date(l.timestamp).toLocaleTimeString()}</div>
    </div>`,
    )
    .join('');
};

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

window.refreshScripts = async function refreshScripts() {
  const grid = document.getElementById('scriptsGrid');
  if (!grid) return;
  try {
    const { scripts } = await window.apiFetch('/api/app-scripts');
    if (!scripts || scripts.length === 0) {
      grid.innerHTML = '<div class="muted">暂无适配脚本，点击右上角导入 .bridgedeck-script.json。</div>';
      return;
    }
    grid.innerHTML = scripts
      .map(
        (sc) => `
      <div class="proj-card" data-script-card="${escapeHtml(sc.id)}">
        <div class="proj-head">
          <div class="proj-icon">
            ${sc.iconDataUrl ? `<img src="${sc.iconDataUrl}" alt="" />` : escapeHtml((sc.name || 'S').slice(0, 1))}
          </div>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:15px;">${escapeHtml(sc.name)}</strong>
              <span class="mono" style="background:rgba(56,189,248,0.12); padding:2px 6px; border-radius:6px;">v${escapeHtml(sc.version || '1.0.0')}</span>
              <span style="font-size:11px; padding:2px 7px; border-radius:999px; background:${sc.builtIn ? 'rgba(16,185,129,0.15); color:#6ee7b7;' : 'rgba(99,102,241,0.18); color:#a5b4fc;'}">
                ${sc.builtIn ? '内置官方脚本' : '自定义/AI适配'}
              </span>
            </div>
            <div class="muted" style="margin-top:3px;">窗口匹配：${escapeHtml(sc.app?.windowTitleMatch || '-')} · 引擎：${escapeHtml(sc.driver || 'generic_uia_v1')}</div>
          </div>
        </div>
        <div class="muted" style="line-height:1.6;">${escapeHtml(sc.description || '')}</div>
        <div id="scriptTestOut-${escapeHtml(sc.id)}" style="display:none; background:#090d16; border:1px solid var(--border); border-radius:10px; padding:10px; font-size:11.5px; line-height:1.65;"></div>
        <div class="row" style="margin-top:auto; flex-wrap:wrap;">
          <button class="btn emerald sm" data-test-script="${escapeHtml(sc.id)}">🧪 测试后台同步</button>
          <button class="btn secondary sm" data-launch-script="${escapeHtml(sc.id)}">🚀 启动软件</button>
          <button class="btn amber sm" data-ai-fix="${escapeHtml(sc.app?.windowTitleMatch || sc.name)}" data-ai-proc="${escapeHtml((sc.app?.processNames || [])[0] || '')}">🤖 AI 修复/微调</button>
          <button class="btn sm" data-export-script="${escapeHtml(sc.id)}">📤 导出跨电脑脚本</button>
          ${!sc.builtIn ? `<button class="btn danger sm" data-del-script="${escapeHtml(sc.id)}">删除</button>` : ''}
        </div>
      </div>`,
      )
      .join('');

    grid.querySelectorAll('[data-test-script]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.testScript;
        const out = document.getElementById(`scriptTestOut-${id}`);
        btn.disabled = true;
        btn.textContent = '同步中…';
        out.style.display = 'block';
        out.innerHTML = '<span class="muted">正在从后台静默读取目标软件控件树与聊天流…</span>';
        const t0 = Date.now();
        try {
          const snap = await window.apiFetch(`/api/app-scripts/${encodeURIComponent(id)}/snapshot?sidebar=1`);
          const ms = Date.now() - t0;
          if (!snap.appRunning) {
            out.innerHTML = `<span style="color:#fda4af;">未检测到软件运行</span>（耗时 ${ms}ms），可点击「🚀 启动软件」自动寻路拉起。`;
          } else {
            out.innerHTML = `
              <div style="color:#6ee7b7; font-weight:600;">✅ 后台同步成功（${ms}ms · 无需切屏）</div>
              <div>当前页面：<strong>${escapeHtml(snap.pageTitle)}</strong> (${escapeHtml(snap.pageType)})</div>
              <div>侧边栏：${escapeHtml(snap.sidebar?.envMode || '本地')} · 项目 ${snap.sidebar?.projects?.length || 0} 个 · 最近任务 ${snap.sidebar?.recentTasks?.length || 0} 个</div>
              <div>聊天流：${snap.chat?.messages?.length || 0} 轮对话 · 进度步骤 ${snap.chat?.progressSteps?.length || 0} 步</div>
              <div>模型与授权：${escapeHtml(snap.chat?.composer?.modelLabel || '-')} / ${escapeHtml(snap.chat?.composer?.permissionLabel || '-')}</div>
            `;
          }
        } catch (err) {
          out.innerHTML = `<span style="color:#fda4af;">同步失败：${escapeHtml(err.message)}</span>`;
        } finally {
          btn.disabled = false;
          btn.textContent = '🧪 测试后台同步';
        }
      });
    });

    grid.querySelectorAll('[data-launch-script]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.launchScript;
        btn.disabled = true;
        try {
          const res = await window.apiFetch(`/api/app-scripts/${encodeURIComponent(id)}/launch`, { method: 'POST' });
          window.toast(res.running ? '目标软件已就绪' : '未在默认路径或开始菜单找到安装文件，请手动打开软件');
        } catch (err) {
          window.toast(`启动失败：${err.message}`);
        } finally {
          btn.disabled = false;
        }
      });
    });

    grid.querySelectorAll('[data-ai-fix]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openAiWizard(btn.dataset.aiFix || '', btn.dataset.aiProc || '');
      });
    });

    grid.querySelectorAll('[data-export-script]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.exportScript;
        try {
          const res = await fetch(`${window.bootInfo.apiBase}/api/app-scripts/${encodeURIComponent(id)}/export`, {
            headers: { 'x-bridgedeck-admin': window.bootInfo.adminSecret },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${id}.bridgedeck-script.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          window.toast(`已导出 ${id}.bridgedeck-script.json，可复制到其他电脑直接导入`);
        } catch (err) {
          window.toast(`导出失败：${err.message}`);
        }
      });
    });

    grid.querySelectorAll('[data-del-script]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.delScript;
        await window.apiFetch(`/api/app-scripts/${encodeURIComponent(id)}`, { method: 'DELETE' });
        window.toast('已删除脚本');
        window.refreshScripts();
      });
    });
  } catch (err) {
    grid.innerHTML = `<div class="muted">加载失败：${escapeHtml(err.message)}</div>`;
  }
};

function buildAiAdapterPrompt(bundle, procName) {
  const compactNodes = (bundle.nodes || [])
    .filter((n) => n.nm || n.ct === 'Edit' || n.ct === 'ComboBox' || n.ct === 'Separator')
    .slice(0, 320)
    .map((n) => `${n.ct} [${n.x},${n.y} ${n.w}x${n.h}]${n.sel ? ' *sel*' : ''}: ${JSON.stringify(n.nm)}`)
    .join('\n');

  const slug = String(procName || bundle.windowMatch || 'custom-app')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'custom-app';

  return `请帮我为开源远程控制工具 BridgeDeck 编写或修复一个跨电脑桌面应用适配脚本（保存为 \`script-${slug}.bridgedeck-script.json\`）。
目标电脑软件在本机因为版本、语言包或主题插件差异，需要基于我当前电脑实测抓取的 Windows UI Automation (UIA) 脱敏控件树来对齐选择器。

### 目标窗口信息
- 窗口标题：${bundle.windowTitle}
- 匹配关键字 (windowTitleMatch)：${bundle.windowMatch}
- 进程名 (processNames)：${procName ? JSON.stringify([procName]) : JSON.stringify([bundle.windowMatch])}
- 窗口尺寸：${bundle.winW} x ${bundle.winH}（共 ${bundle.nodeCount} 个 UIA 节点，长文本与路径已脱敏）

### 输出要求（无需重新编译 BridgeDeck，直接采用 \`generic_uia_v1\` 声明式引擎）
请直接输出一个合法的 JSON 文件内容（不要省略字段），符合以下 \`AppAdapterScript\` 结构：
\`\`\`json
{
  "id": "script-${slug}",
  "name": "${bundle.windowMatch}",
  "version": "1.0.0",
  "author": "AI Local Adapter",
  "description": "由本机 AI Agent 根据 UIA 控件树自动生成的适配脚本",
  "category": "both",
  "driver": "generic_uia_v1",
  "app": {
    "processNames": [${JSON.stringify(procName || bundle.windowMatch)}],
    "windowTitleMatch": ${JSON.stringify(bundle.windowMatch)},
    "launchExeCandidates": [],
    "launchArgs": ["--force-renderer-accessibility"]
  },
  "selectors": {
    "sidebarSeparator": "从下方 Separator 节点找侧边栏分隔条名称（无则留空）",
    "expandSidebar": "展开侧边栏按钮名（无则留空）",
    "collapseSidebar": "收起侧边栏按钮名（无则留空）",
    "navItems": ["新建对话等顶部导航按钮名"],
    "envTabs": [],
    "inputBoxHints": ["从下方底部 Edit/ComboBox/Group 节点提取输入框名称关键字"],
    "sendButtons": ["发送按钮名称", "停止生成按钮名称"],
    "attachButton": "上传/附件按钮名",
    "modelButtonHints": ["模型切换按钮关键字"],
    "permissionButtonHints": ["权限/审查模式按钮关键字"],
    "terminalButton": "",
    "workspaceButton": ""
  },
  "rules": {
    "defaultSidebarWidth": 280,
    "taskItemControlTypes": ["Button", "Hyperlink", "ListItem"],
    "ignoreSidebarNames": ["设置"],
    "userTurnStartMarkers": ["您说", "You said", "你："],
    "userTurnEndButtons": ["回退", "复制回复"],
    "assistantTurnStartMarkers": ["智能体正在工作"],
    "assistantTurnEndButtons": ["点赞", "答得好", "留下心情"],
    "thinkingIndicators": ["停止", "正在思考", "Stop"],
    "approvalButtonKeywords": ["允许", "批准", "同意", "拒绝", "取消", "Allow", "Reject"],
    "ignoreChatNames": []
  },
  "uploadFolder": ".bridgedeck-inbox/${slug}"
}
\`\`\`

### 本机实测脱敏 UIA 控件树（格式：ControlType [x,y wxh]: "Name"）
\`\`\`text
${compactNodes}
\`\`\`

请仔细根据上方控件的坐标分布（左侧 x < 320 为侧边栏，中间为主聊天流，底部 y 较大处为输入框、模型切换与发送按钮）填好准确的 \`selectors\` 与 \`rules\`，并输出完整 JSON，方便我直接导入 BridgeDeck！`;
}

async function loadAdaptWindows() {
  const listEl = document.getElementById('adaptWinList');
  if (!listEl) return;
  listEl.innerHTML = '<div class="muted">正在扫描当前桌面窗口…</div>';
  try {
    const { windows } = await window.apiFetch('/api/windows');
    if (!windows || windows.length === 0) {
      listEl.innerHTML = '<div class="muted">未检测到可见桌面窗口，请先打开目标软件。</div>';
      return;
    }
    listEl.innerHTML = windows
      .map(
        (w) => `
      <div class="win-pick-item" data-pick-title="${escapeHtml(w.title)}" data-pick-proc="${escapeHtml(w.processName)}" style="padding:7px 10px; border-bottom:1px solid rgba(255,255,255,0.05); cursor:pointer; display:flex; justify-content:space-between; gap:10px; font-size:12px;">
        <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"><strong>${escapeHtml(w.processName)}</strong> · ${escapeHtml(w.title)}</span>
        <span class="muted" style="flex-shrink:0;">${w.width}×${w.height}</span>
      </div>`,
      )
      .join('');
    listEl.querySelectorAll('[data-pick-title]').forEach((row) => {
      row.addEventListener('click', () => {
        const proc = row.dataset.pickProc || '';
        const title = row.dataset.pickTitle || '';
        document.getElementById('adaptProcInput').value = proc;
        document.getElementById('adaptMatchInput').value = proc && proc.toLowerCase() !== 'explorer' && proc.toLowerCase() !== 'applicationframehost' ? proc : title.slice(0, 24);
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="muted">读取窗口失败：${escapeHtml(err.message)}</div>`;
  }
}

function openAiWizard(prefillMatch = '', prefillProc = '') {
  const modal = document.getElementById('aiAdaptModal');
  modal.style.display = 'flex';
  if (prefillMatch) document.getElementById('adaptMatchInput').value = prefillMatch;
  if (prefillProc) document.getElementById('adaptProcInput').value = prefillProc;
  loadAdaptWindows();
}

function setupAiWizard() {
  const modal = document.getElementById('aiAdaptModal');
  document.getElementById('btnOpenAiWizard').addEventListener('click', () => openAiWizard());
  document.getElementById('btnCloseAiWizard').addEventListener('click', () => (modal.style.display = 'none'));
  document.getElementById('btnReloadAdaptWins').addEventListener('click', () => loadAdaptWindows());

  document.getElementById('btnRunInspectUia').addEventListener('click', async () => {
    const match = document.getElementById('adaptMatchInput').value.trim();
    const proc = document.getElementById('adaptProcInput').value.trim();
    if (!match) {
      window.toast('请先点选窗口或输入窗口匹配关键字');
      return;
    }
    const btn = document.getElementById('btnRunInspectUia');
    const statusEl = document.getElementById('adaptInspectStatus');
    btn.disabled = true;
    btn.textContent = '抓取中…';
    statusEl.textContent = `正在静默读取「${match}」的 UIA 控件树并进行隐私脱敏…`;
    try {
      const bundle = await window.apiFetch(`/api/app-scripts/inspect-uia?match=${encodeURIComponent(match)}`);
      latestInspectBundle = bundle;
      const prompt = buildAiAdapterPrompt(bundle, proc);
      document.getElementById('adaptPromptBox').value = prompt;
      document.getElementById('btnCopyAiPrompt').disabled = false;
      document.getElementById('btnDownloadInspectJson').disabled = false;
      statusEl.innerHTML = `<span style="color:#6ee7b7;">✅ 成功提取 ${bundle.nodeCount} 个控件（窗口 ${bundle.winW}×${bundle.winH}），长对话文本与本机用户名已自动脱敏！</span>`;
    } catch (err) {
      statusEl.innerHTML = `<span style="color:#fda4af;">抓取失败：${escapeHtml(err.message)}</span>`;
    } finally {
      btn.disabled = false;
      btn.textContent = '🔍 抓取脱敏控件树';
    }
  });

  document.getElementById('btnCopyAiPrompt').addEventListener('click', async () => {
    const val = document.getElementById('adaptPromptBox').value;
    if (!val) return;
    await navigator.clipboard.writeText(val);
    window.toast('已复制完整 AI 适配提示词！直接粘贴给本机 AI Agent 即可');
  });

  document.getElementById('btnDownloadInspectJson').addEventListener('click', () => {
    if (!latestInspectBundle) return;
    const blob = new Blob([JSON.stringify(latestInspectBundle, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `uia-inspect-${(latestInspectBundle.windowMatch || 'window').replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
}

window.refreshAgentTab = async function refreshAgentTab() {
  const flowsGrid = document.getElementById('taskFlowsGrid');
  try {
    const [info, flowsRes] = await Promise.all([
      window.apiFetch('/api/agent-integration'),
      window.apiFetch('/api/task-flows'),
    ]);
    latestAgentIntegration = info;

    const mcpPre = document.getElementById('mcpConfigPre');
    if (mcpPre) mcpPre.textContent = info.mcpJsonConfig;

    const badge = document.getElementById('cliPathBadge');
    if (badge) {
      badge.textContent = info.pathInstalled ? '已注册系统 PATH' : '可一键注册 PATH';
      badge.style.background = info.pathInstalled ? 'rgba(16,185,129,0.16)' : 'rgba(245,158,11,0.18)';
      badge.style.color = info.pathInstalled ? '#6ee7b7' : '#fcd34d';
    }

    const flows = flowsRes.flows || [];
    if (!flowsGrid) return;
    if (flows.length === 0) {
      flowsGrid.innerHTML = '<div class="muted">暂无预定任务动作流，可导入 .bridgedeck-flow.json 或让 Agent 通过 MCP bridgedeck_save_flow 自动创建。</div>';
      return;
    }

    flowsGrid.innerHTML = flows
      .map((fl) => {
        const stepChain = (fl.steps || []).map((s) => s.type).join(' → ');
        const paramBadges = (fl.params || [])
          .map(
            (p) =>
              `<span class="mono" style="font-size:11px; padding:1px 6px; border-radius:6px; background:rgba(255,255,255,0.06);">${escapeHtml(p.name)}${p.required ? '*' : ''}</span>`,
          )
          .join(' ');
        return `
      <div class="proj-card">
        <div class="proj-head">
          <div class="proj-icon" style="background:linear-gradient(135deg,#0ea5e9,#6366f1); color:#fff; font-weight:700;">⚡</div>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:14.5px;">${escapeHtml(fl.name)}</strong>
              <span class="mono" style="font-size:11px; background:rgba(56,189,248,0.12); padding:2px 6px; border-radius:6px;">${escapeHtml(fl.id)}</span>
              <span style="font-size:11px; padding:2px 7px; border-radius:999px; background:${fl.builtIn ? 'rgba(16,185,129,0.15); color:#6ee7b7;' : 'rgba(99,102,241,0.18); color:#a5b4fc;'}">
                ${fl.builtIn ? '内置极速流' : 'Agent 沉淀流'} · ${(fl.steps || []).length} 步
              </span>
            </div>
            <div class="muted" style="margin-top:3px; font-size:11.5px;">步骤链：<span class="mono">${escapeHtml(stepChain)}</span></div>
          </div>
        </div>
        <div class="muted" style="line-height:1.55;">${escapeHtml(fl.description || '')}</div>
        ${paramBadges ? `<div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;"><span class="muted" style="font-size:11px;">参数：</span>${paramBadges}</div>` : ''}
        <div id="flowRunOut-${escapeHtml(fl.id)}" style="display:none; background:#090d16; border:1px solid var(--border); border-radius:10px; padding:10px; font-size:11.5px; line-height:1.6;"></div>
        <div class="row" style="margin-top:auto; flex-wrap:wrap;">
          <button class="btn emerald sm" data-run-flow="${escapeHtml(fl.id)}">▶ 极速试跑</button>
          <button class="btn secondary sm" data-copy-flow-cli="${escapeHtml(fl.id)}">📋 复制 CLI 命令</button>
          <button class="btn sm" data-export-flow="${escapeHtml(fl.id)}">📤 导出动作流</button>
          ${!fl.builtIn ? `<button class="btn danger sm" data-del-flow="${escapeHtml(fl.id)}">删除</button>` : ''}
        </div>
      </div>`;
      })
      .join('');

    const flowMap = Object.fromEntries(flows.map((f) => [f.id, f]));

    flowsGrid.querySelectorAll('[data-run-flow]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.runFlow;
        const fl = flowMap[id];
        if (!fl) return;
        const params = {};
        for (const p of fl.params || []) {
          if (p.required && !p.defaultValue) {
            const val = window.prompt(`请输入参数 ${p.name}（${p.description}）：`, '');
            if (val === null) return;
            params[p.name] = val;
          } else if (p.defaultValue !== undefined) {
            params[p.name] = p.defaultValue;
          }
        }
        const out = document.getElementById(`flowRunOut-${id}`);
        btn.disabled = true;
        btn.textContent = '执行中…';
        out.style.display = 'block';
        out.innerHTML = '<span class="muted">正在通过本机 UIA / Win32 原生通道极速执行动作流…</span>';
        try {
          const res = await window.apiFetch(`/api/task-flows/${encodeURIComponent(id)}/run`, {
            method: 'POST',
            body: JSON.stringify({ params }),
          });
          const stepsHtml = (res.steps || [])
            .map(
              (st) =>
                `<div><span class="mono" style="color:${st.ok ? '#6ee7b7' : '#fda4af'};">[${st.durationMs}ms]</span> #${st.index + 1} ${escapeHtml(st.label)}${st.detail ? ` — <span class="muted">${escapeHtml(st.detail)}</span>` : ''}</div>`,
            )
            .join('');
          out.innerHTML = `
            <div style="color:${res.ok ? '#6ee7b7' : '#fda4af'}; font-weight:600;">
              ${res.ok ? '✅ 执行成功' : `❌ ${escapeHtml(res.error || '执行失败')}`}（总耗时 ${res.totalDurationMs}ms）
            </div>
            ${stepsHtml}
          `;
        } catch (err) {
          out.innerHTML = `<span style="color:#fda4af;">执行失败：${escapeHtml(err.message)}</span>`;
        } finally {
          btn.disabled = false;
          btn.textContent = '▶ 极速试跑';
        }
      });
    });

    flowsGrid.querySelectorAll('[data-copy-flow-cli]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const fl = flowMap[btn.dataset.copyFlowCli];
        if (!fl) return;
        const pArgs = (fl.params || [])
          .filter((p) => p.required || p.defaultValue)
          .map((p) => `--param ${p.name}="${p.defaultValue || '填写值'}"`)
          .join(' ');
        const cmd = `bridgedeck flow run ${fl.id}${pArgs ? ' ' + pArgs : ''}`;
        await navigator.clipboard.writeText(cmd);
        window.toast(`已复制命令：${cmd}`);
      });
    });

    flowsGrid.querySelectorAll('[data-export-flow]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.exportFlow;
        try {
          const res = await fetch(`${window.bootInfo.apiBase}/api/task-flows/${encodeURIComponent(id)}/export`, {
            headers: { 'x-bridgedeck-admin': window.bootInfo.adminSecret },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${id}.bridgedeck-flow.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          window.toast(`已导出 ${id}.bridgedeck-flow.json`);
        } catch (err) {
          window.toast(`导出失败：${err.message}`);
        }
      });
    });

    flowsGrid.querySelectorAll('[data-del-flow]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await window.apiFetch(`/api/task-flows/${encodeURIComponent(btn.dataset.delFlow)}`, { method: 'DELETE' });
        window.toast('已删除任务动作流');
        window.refreshAgentTab();
      });
    });
  } catch (err) {
    if (flowsGrid) flowsGrid.innerHTML = `<div class="muted">加载失败：${escapeHtml(err.message)}</div>`;
  }
};

function setupAgentIntegrationEvents() {
  document.getElementById('btnRefreshAgentTab')?.addEventListener('click', () => window.refreshAgentTab());

  document.getElementById('btnCopyMcpJson')?.addEventListener('click', async () => {
    if (!latestAgentIntegration?.mcpJsonConfig) return;
    await navigator.clipboard.writeText(latestAgentIntegration.mcpJsonConfig);
    window.toast('已复制标准 MCP JSON 配置！直接粘贴到 Agent 的 mcpServers 配置即可');
  });

  document.getElementById('btnCopyCodexToml')?.addEventListener('click', async () => {
    if (!latestAgentIntegration?.codexTomlConfig) return;
    await navigator.clipboard.writeText(latestAgentIntegration.codexTomlConfig);
    window.toast('已复制 Codex MCP TOML 配置！');
  });

  document.getElementById('btnCopyCliSheet')?.addEventListener('click', async () => {
    const txt = document.getElementById('cliCheatsheetPre')?.textContent || '';
    if (!txt) return;
    await navigator.clipboard.writeText(txt);
    window.toast('已复制 CLI 极速指令示例');
  });

  document.getElementById('btnInstallCliPath')?.addEventListener('click', async () => {
    try {
      const res = await window.apiFetch('/api/agent-integration/install-path', { method: 'POST' });
      window.toast(`已将 ${res.binDir} 注册到用户 PATH！新开终端即可直接运行 bridgedeck`);
      window.refreshAgentTab();
    } catch (err) {
      window.toast(`注册 PATH 失败：${err.message}`);
    }
  });

  const importFlowInput = document.getElementById('importFlowInput');
  const btnImportFlow = document.getElementById('btnImportFlow');
  if (btnImportFlow && importFlowInput) {
    btnImportFlow.addEventListener('click', () => importFlowInput.click());
    importFlowInput.addEventListener('change', async () => {
      const f = importFlowInput.files?.[0];
      if (!f) return;
      try {
        const json = JSON.parse(await f.text());
        const saved = await window.apiFetch('/api/task-flows', {
          method: 'POST',
          body: JSON.stringify(json),
        });
        window.toast(`已导入预定任务动作流：${saved.name} (${saved.steps.length} 步)`);
        window.refreshAgentTab();
      } catch (err) {
        window.toast(`导入失败：${err.message}`);
      } finally {
        importFlowInput.value = '';
      }
    });
  }
}

async function init() {
  setupTabs();
  setupAiWizard();
  setupAgentIntegrationEvents();
  window.bootInfo = await window.bridgeDesktop.getBootstrap();

  document.getElementById('btnRotateCode').addEventListener('click', async () => {
    await window.apiFetch('/api/pairing/rotate', { method: 'POST' });
    window.toast('已生成新的 6 位配对码');
    window.refreshAll();
  });

  document.getElementById('btnOpenMobileWeb').addEventListener('click', () => {
    window.bridgeDesktop.openExternal(`${window.bootInfo.apiBase}/?pair=${window.bootInfo.pairing.pairCode}`);
  });

  document.getElementById('btnAddWorkspace').addEventListener('click', async () => {
    const folder = await window.bridgeDesktop.pickFolder();
    if (!folder) return;
    await window.apiFetch('/api/workspaces', { method: 'POST', body: JSON.stringify({ path: folder }) });
    window.toast(`已授权目录：${folder}`);
    window.refreshAll();
  });

  document.getElementById('btnSaveRelay').addEventListener('click', async () => {
    const enabled = document.getElementById('relayEnabled').checked;
    const serverUrl = document.getElementById('relayServerUrl').value.trim();
    const relaySecret = document.getElementById('relaySecret').value.trim();
    await window.apiFetch('/api/relay', { method: 'PUT', body: JSON.stringify({ enabled, serverUrl, relaySecret }) });
    window.toast('中继配置已保存，正在建立连接...');
    setTimeout(() => window.refreshAll(), 1200);
  });

  document.getElementById('btnRefreshAudit').addEventListener('click', () => window.refreshAll());

  const btnRefreshScripts = document.getElementById('btnRefreshScripts');
  if (btnRefreshScripts) btnRefreshScripts.addEventListener('click', () => window.refreshScripts());

  const importScriptInput = document.getElementById('importScriptInput');
  const btnImportScript = document.getElementById('btnImportScript');
  if (btnImportScript && importScriptInput) {
    btnImportScript.addEventListener('click', () => importScriptInput.click());
    importScriptInput.addEventListener('change', async () => {
      const f = importScriptInput.files?.[0];
      if (!f) return;
      try {
        const json = JSON.parse(await f.text());
        const saved = await window.apiFetch('/api/app-scripts/import', {
          method: 'POST',
          body: JSON.stringify(json),
        });
        window.toast(`已成功导入脚本：${saved.name} (v${saved.version})，手机端立刻生效！`);
        window.refreshScripts();
      } catch (err) {
        window.toast(`导入失败：${err.message}`);
      } finally {
        importScriptInput.value = '';
      }
    });
  }

  await window.refreshAll();
  await window.refreshScripts();
  await window.refreshAgentTab();
  setInterval(() => window.refreshAll().catch(() => {}), 10000);
}

init().catch((e) => window.toast(`初始化失败: ${e.message}`));
