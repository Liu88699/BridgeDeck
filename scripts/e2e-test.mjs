import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startBridgeDeckServer } from '../packages/pc-agent/dist/index.js';
import { startRelayServer } from '../packages/relay-server/dist/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgedeck-e2e-'));
  const tmpWsDir = path.join(tmpData, 'workspace');
  fs.mkdirSync(tmpWsDir, { recursive: true });
  fs.writeFileSync(path.join(tmpWsDir, 'hello.txt'), 'Hello BridgeDeck!', 'utf8');

  const relaySecret = 'e2e-secret-999';
  const relayPort = 19787;
  const agentPort = 19780;

  console.log('[1/7] Starting Relay Server & PC Agent...');
  const relayServer = await startRelayServer({ port: relayPort, relaySecret });
  const agent = await startBridgeDeckServer({ port: agentPort, dataDir: tmpData });

  try {
    const adminHeaders = { 'x-bridgedeck-admin': agent.adminSecret, 'Content-Type': 'application/json' };
    const wsRes = await fetch(`http://127.0.0.1:${agentPort}/api/workspaces`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'TestWS', path: tmpWsDir }),
    });
    assert.equal(wsRes.status, 200);
    const workspace = await wsRes.json();

    // 1. Unauthorized check & Pairing
    console.log('[2/7] Verifying Auth & Pairing security...');
    const unauth = await fetch(`http://127.0.0.1:${agentPort}/api/config`);
    assert.equal(unauth.status, 401, 'Unauthenticated request must return 401');

    const bundle = await agent.getPairingBundle();
    const pairRes = await fetch(`http://127.0.0.1:${agentPort}/api/public/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairCode: bundle.pairCode, deviceName: 'Mobile-E2E', platform: 'android' }),
    });
    assert.equal(pairRes.status, 200);
    const paired = await pairRes.json();
    assert.ok(paired.token.startsWith('bd_'));
    const mobHeaders = { Authorization: `Bearer ${paired.token}` };

    // 2. File operations + path traversal defense + chunked upload
    console.log('[3/7] Verifying Sandboxed File Manager & Chunked Upload...');
    const escapeRes = await fetch(
      `http://127.0.0.1:${agentPort}/api/files/list?workspaceId=${workspace.id}&path=../../Windows`,
      { headers: mobHeaders },
    );
    assert.equal(escapeRes.status, 403, 'Path traversal must be blocked with 403');

    const listRes = await fetch(`http://127.0.0.1:${agentPort}/api/files/list?workspaceId=${workspace.id}`, {
      headers: mobHeaders,
    });
    const listing = await listRes.json();
    assert.ok(listing.entries.some((e) => e.name === 'hello.txt'));

    const payloadBuf = Buffer.concat([Buffer.alloc(128 * 1024, 0x41), Buffer.alloc(64 * 1024, 0x42)]);
    const expectedHash = crypto.createHash('sha256').update(payloadBuf).digest('hex');
    const initUp = await (
      await fetch(`http://127.0.0.1:${agentPort}/api/files/upload/init`, {
        method: 'POST',
        headers: { ...mobHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: workspace.id,
          folderRelativePath: 'sub',
          fileName: 'chunked.bin',
          totalSize: payloadBuf.length,
          totalChunks: 2,
        }),
      })
    ).json();
    await fetch(`http://127.0.0.1:${agentPort}/api/files/upload/chunk/${initUp.uploadId}/0`, {
      method: 'PUT',
      headers: { ...mobHeaders, 'Content-Type': 'application/octet-stream' },
      body: payloadBuf.subarray(0, 128 * 1024),
    });
    await fetch(`http://127.0.0.1:${agentPort}/api/files/upload/chunk/${initUp.uploadId}/1`, {
      method: 'PUT',
      headers: { ...mobHeaders, 'Content-Type': 'application/octet-stream' },
      body: payloadBuf.subarray(128 * 1024),
    });
    const compRes = await fetch(`http://127.0.0.1:${agentPort}/api/files/upload/complete/${initUp.uploadId}`, {
      method: 'POST',
      headers: { ...mobHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: expectedHash }),
    });
    assert.equal(compRes.status, 200);
    const compData = await compRes.json();
    assert.equal(compData.sha256, expectedHash);

    // 3. Connect PC Agent to Self-Hosted Relay & test HTTP + WS through Relay
    console.log('[4/7] Verifying Self-Hosted Relay Reverse Tunnel (HTTP + WS)...');
    await fetch(`http://127.0.0.1:${agentPort}/api/relay`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ enabled: true, serverUrl: `http://127.0.0.1:${relayPort}`, relaySecret }),
    });

    for (let i = 0; i < 20; i++) {
      if (agent.relay.isConnected()) break;
      await sleep(150);
    }
    assert.equal(agent.relay.isConnected(), true, 'PC Agent must connect to Relay');

    const relayBase = `http://127.0.0.1:${relayPort}/d/${encodeURIComponent(bundle.deviceId)}`;
    const relayConfigRes = await fetch(`${relayBase}/api/config`, { headers: mobHeaders });
    assert.equal(relayConfigRes.status, 200, 'HTTP API through Relay must succeed');
    const relayCfg = await relayConfigRes.json();
    assert.equal(relayCfg.deviceId, bundle.deviceId);

    const wsHello = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${relayPort}/d/${encodeURIComponent(bundle.deviceId)}/ws?token=${encodeURIComponent(paired.token)}`);
      const timer = setTimeout(() => reject(new Error('Relay WS timeout')), 5000);
      ws.on('message', (data) => {
        const evt = JSON.parse(data.toString('utf8'));
        if (evt.type === 'hello') {
          clearTimeout(timer);
          ws.close();
          resolve(evt);
        }
      });
      ws.on('error', reject);
    });
    assert.equal(wsHello.deviceId, bundle.deviceId);

    // 4. Remote Desktop Control (Monitors State, Live Frame Streaming & Cursor Metadata over Relay)
    console.log('[5/7] Verifying Remote Desktop (Screen Stream + Zoom Metadata + Virtual Input API)...');
    const winRes = await fetch(`${relayBase}/api/windows`, { headers: mobHeaders });
    assert.equal(winRes.status, 200);
    const { windows } = await winRes.json();
    console.log(`      Detected ${windows.length} visible desktop windows`);

    const rdStateRes = await fetch(`${relayBase}/api/remote-desktop/state?monitor=0`, { headers: mobHeaders });
    assert.equal(rdStateRes.status, 200);
    const rdState = await rdStateRes.json();
    assert.ok(Array.isArray(rdState.monitors) && rdState.monitors.length >= 1, 'At least 1 monitor must be reported');
    assert.ok(typeof rdState.cursorXRatio === 'number' && typeof rdState.cursorYRatio === 'number');

    const rdFrameRes = await fetch(`${relayBase}/api/remote-desktop/frame?monitor=0&q=65&maxWidth=1280&cursor=1`, {
      headers: mobHeaders,
    });
    assert.equal(rdFrameRes.status, 200);
    const frameBuf = Buffer.from(await rdFrameRes.arrayBuffer());
    assert.ok(frameBuf.length > 1000 && frameBuf[0] === 0xff && frameBuf[1] === 0xd8, 'Remote desktop frame must be valid JPEG');
    assert.ok(Number(rdFrameRes.headers.get('X-Screen-W')) > 100, 'X-Screen-W header must be exposed');
    console.log(
      `      Streamed Remote Desktop frame through Relay (${Math.round(frameBuf.length / 1024)} KB, ${rdFrameRes.headers.get('X-Screen-W')}x${rdFrameRes.headers.get('X-Screen-H')})`,
    );

    const rdMouseRes = await fetch(`${relayBase}/api/remote-desktop/mouse`, {
      method: 'POST',
      headers: { ...mobHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'move_rel', monitor: 0, dx: 0, dy: 0 }),
    });
    assert.equal(rdMouseRes.status, 200);

    // 5. Portable App Adapter Scripts (list + export + generic_uia_v1 cross-PC import round-trip)
    console.log('[6/7] Verifying Portable App Adapter Scripts & generic_uia_v1 Import...');
    const scListRes = await fetch(`${relayBase}/api/app-scripts`, { headers: mobHeaders });
    assert.equal(scListRes.status, 200);
    const { scripts } = await scListRes.json();
    assert.ok(scripts.some((s) => s.id === 'script-minimax-code'), 'Built-in MiniMax Code script must exist');
    assert.ok(scripts.some((s) => s.id === 'script-antigravity'), 'Built-in Antigravity script must exist');
    assert.ok(scripts.some((s) => s.id === 'script-muse'), 'Built-in Muse script must exist');

    const expRes = await fetch(`${relayBase}/api/app-scripts/script-minimax-code/export`, { headers: mobHeaders });
    assert.equal(expRes.status, 200);
    const exportedJson = await expRes.json();
    assert.equal(exportedJson.workspaceId, undefined, 'Exported portable script must strip machine-specific workspaceId');

    const genericCatalog = JSON.parse(
      fs.readFileSync(new URL('../scripts-catalog/generic-ai-template.bridgedeck-script.json', import.meta.url), 'utf8'),
    );
    const impRes = await fetch(`${relayBase}/api/app-scripts/import`, {
      method: 'POST',
      headers: { ...mobHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...genericCatalog, id: 'script-claude-custom', name: 'Claude Custom Adapted' }),
    });
    assert.equal(impRes.status, 200);
    const importedSc = await impRes.json();
    assert.equal(importedSc.driver, 'generic_uia_v1');
    assert.ok(importedSc.workspaceId, 'Imported script must auto-bind target PC primary workspaceId');

    // 6. Global System Dialogs & Stats
    console.log('[7/7] Verifying Global System Dialog Scanner & System Stats...');
    const dlgRes = await fetch(`${relayBase}/api/system/dialogs`, { headers: mobHeaders });
    assert.equal(dlgRes.status, 200);
    const dlgData = await dlgRes.json();
    assert.ok(Array.isArray(dlgData.dialogs));

    const statsRes = await fetch(`${relayBase}/api/system/stats`, { headers: mobHeaders });
    assert.equal(statsRes.status, 200);
    const stats = await statsRes.json();
    assert.ok(stats.cpuCores > 0 && stats.memoryTotalBytes > 0);

    // 7. Agent CLI & MCP Server (stdio JSON-RPC 2.0 + Fast Predefined Task Flow execution!)
    console.log('[8/8] Verifying Agent CLI & MCP Server (stdio JSON-RPC + Fast Predefined Task Flows)...');
    const cliPath = path.join(rootDir, 'packages', 'pc-agent', 'dist', 'cli.js');
    const mcpPath = path.join(rootDir, 'packages', 'pc-agent', 'dist', 'mcp.js');
    const testEnv = { ...process.env, BRIDGEDECK_DATA_DIR: tmpData };

    const { stdout: cliOut } = await execFileAsync(process.execPath, [cliPath, 'status', '--json'], {
      env: testEnv,
      timeout: 15000,
      windowsHide: true,
    });
    const cliStatus = JSON.parse(cliOut);
    assert.equal(cliStatus.daemonRunning, true, 'CLI must auto-connect to warm local BridgeDeck daemon');
    assert.ok(cliStatus.flows.length >= 4, 'CLI must report built-in predefined task flows');

    // Spawn MCP Server over stdio and test initialize -> tools/list -> bridgedeck_save_flow -> bridgedeck_run_flow
    const mcpChild = spawn(process.execPath, [mcpPath], {
      env: testEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const mcpPending = new Map();
    let mcpBuf = '';
    mcpChild.stdout.on('data', (chunk) => {
      mcpBuf += chunk.toString('utf8');
      let nl;
      while ((nl = mcpBuf.indexOf('\n')) >= 0) {
        const line = mcpBuf.slice(0, nl).trim();
        mcpBuf = mcpBuf.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.id !== undefined && mcpPending.has(msg.id)) {
          mcpPending.get(msg.id)(msg);
          mcpPending.delete(msg.id);
        }
      }
    });

    const mcpRpc = (id, method, params = {}) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`MCP RPC timeout: ${method}`)), 15000);
        mcpPending.set(id, (res) => {
          clearTimeout(timer);
          resolve(res);
        });
        mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', 'utf8');
      });

    try {
      const initRpc = await mcpRpc(1, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'e2e-agent', version: '1.0.0' },
      });
      assert.equal(initRpc.result.serverInfo.name, 'bridgedeck-mcp');

      const listToolsRpc = await mcpRpc(2, 'tools/list');
      assert.equal(listToolsRpc.result.tools.length, 13, 'MCP Server must expose all 13 fast tools');

      const saveFlowRpc = await mcpRpc(3, 'tools/call', {
        name: 'bridgedeck_save_flow',
        arguments: {
          id: 'flow-e2e-fast-check',
          name: 'E2E Fast Deterministic Flow',
          description: 'Multi-step native check without screenshots',
          params: [{ name: 'pauseMs', description: 'Short pause', required: true, defaultValue: '15' }],
          steps: [
            { type: 'handle_dialog', label: 'Optional dialog check', optional: true },
            { type: 'mouse', label: 'Zero-delta pointer ping', action: { kind: 'move_rel', monitor: 0, dx: 0, dy: 0 } },
            { type: 'sleep', label: 'Parameterized step', ms: 15 },
          ],
        },
      });
      assert.ok(!saveFlowRpc.result.isError);

      const runFlowRpc = await mcpRpc(4, 'tools/call', {
        name: 'bridgedeck_run_flow',
        arguments: {
          flowId: 'flow-e2e-fast-check',
          params: { pauseMs: '15' },
        },
      });
      assert.ok(!runFlowRpc.result.isError, 'MCP bridgedeck_run_flow must succeed');
      const runResult = JSON.parse(runFlowRpc.result.content[0].text);
      assert.equal(runResult.ok, true);
      assert.equal(runResult.steps.length, 3);
      console.log(`      MCP predefined 3-step TaskFlow executed in ${runResult.totalDurationMs}ms!`);
    } finally {
      mcpChild.stdin.end();
      mcpChild.kill();
    }

    console.log('\n✅ ALL E2E TESTS PASSED (LAN + Self-Hosted Relay + Remote Desktop + Agent CLI & MCP + Predefined Task Flows + Security)!');
  } finally {
    await agent.close();
    await relayServer.close();
    try {
      fs.rmSync(tmpData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch {
      // ignore transient Windows handle cleanup in temp dir
    }
  }
}

run().catch((err) => {
  console.error('❌ E2E TEST FAILED:', err);
  process.exit(1);
});
