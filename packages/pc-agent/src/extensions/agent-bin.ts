import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface AgentBinSetupOptions {
  /** Optional directory containing bundled standalone `bridgedeck-cli.cjs` and `bridgedeck-mcp.cjs` */
  bundledBinDir?: string;
  /** Optional fallback source directory (`packages/pc-agent/dist`) */
  distDir?: string;
  /** Optional Electron executable path (`ELECTRON_RUN_AS_NODE=1` fallback when system `node` is absent) */
  electronExePath?: string;
}

export interface AgentIntegrationInfo {
  binDir: string;
  cliCmdPath: string;
  mcpCmdPath: string;
  cliScriptPath: string;
  mcpScriptPath: string;
  hasSystemNode: boolean;
  pathInstalled: boolean;
  mcpJsonConfig: string;
  codexTomlConfig: string;
}

function detectSystemNode(): string | null {
  const pathEnv = process.env.PATH || process.env.Path || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir.trim(), process.platform === 'win32' ? 'node.exe' : 'node');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function ensureAgentBinShims(dataDir: string, options: AgentBinSetupOptions = {}): AgentIntegrationInfo {
  const binDir = path.join(dataDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  const cliTargetCjs = path.join(binDir, 'bridgedeck-cli.cjs');
  const mcpTargetCjs = path.join(binDir, 'bridgedeck-mcp.cjs');

  // 1. Copy standalone bundled CJS files if present (from packaged Desktop App or build output)
  const bundledCli = options.bundledBinDir ? path.join(options.bundledBinDir, 'bridgedeck-cli.cjs') : '';
  const bundledMcp = options.bundledBinDir ? path.join(options.bundledBinDir, 'bridgedeck-mcp.cjs') : '';

  let cliScriptPath = cliTargetCjs;
  let mcpScriptPath = mcpTargetCjs;

  if (bundledCli && fs.existsSync(bundledCli)) {
    fs.copyFileSync(bundledCli, cliTargetCjs);
  } else if (options.distDir && fs.existsSync(path.join(options.distDir, 'cli.js'))) {
    cliScriptPath = path.join(options.distDir, 'cli.js');
  }

  if (bundledMcp && fs.existsSync(bundledMcp)) {
    fs.copyFileSync(bundledMcp, mcpTargetCjs);
  } else if (options.distDir && fs.existsSync(path.join(options.distDir, 'mcp.js'))) {
    mcpScriptPath = path.join(options.distDir, 'mcp.js');
  }

  const electronFallback =
    options.electronExePath && fs.existsSync(options.electronExePath) ? options.electronExePath : '';

  const buildCmdContent = (scriptFile: string): string => {
    const lines = [
      '@echo off',
      'setlocal',
      'where node >nul 2>nul',
      'if %ERRORLEVEL% EQU 0 (',
      `  node "${scriptFile}" %*`,
      '  exit /b %ERRORLEVEL%',
      ')',
    ];
    if (electronFallback) {
      lines.push(
        `if exist "${electronFallback}" (`,
        '  set ELECTRON_RUN_AS_NODE=1',
        `  "${electronFallback}" "${scriptFile}" %*`,
        '  exit /b %ERRORLEVEL%',
        ')',
      );
    }
    lines.push(
      'echo [BridgeDeck] 未检测到 Node.js 或 BridgeDeck 运行时，请先启动一次 BridgeDeck 电脑端或安装 Node.js 20+ >&2',
      'exit /b 1',
    );
    return lines.join('\r\n') + '\r\n';
  };

  const cliCmdPath = path.join(binDir, 'bridgedeck.cmd');
  const mcpCmdPath = path.join(binDir, 'bridgedeck-mcp.cmd');
  fs.writeFileSync(cliCmdPath, buildCmdContent(cliScriptPath), 'utf8');
  fs.writeFileSync(mcpCmdPath, buildCmdContent(mcpScriptPath), 'utf8');

  return getAgentIntegrationInfo(dataDir, { cliScriptPath, mcpScriptPath });
}

export function getAgentIntegrationInfo(
  dataDir: string,
  overridePaths?: { cliScriptPath?: string; mcpScriptPath?: string },
): AgentIntegrationInfo {
  const binDir = path.join(dataDir, 'bin');
  const cliCmdPath = path.join(binDir, 'bridgedeck.cmd');
  const mcpCmdPath = path.join(binDir, 'bridgedeck-mcp.cmd');
  const cliCjs = path.join(binDir, 'bridgedeck-cli.cjs');
  const mcpCjs = path.join(binDir, 'bridgedeck-mcp.cjs');

  const cliScriptPath =
    overridePaths?.cliScriptPath || (fs.existsSync(cliCjs) ? cliCjs : cliCmdPath);
  const mcpScriptPath =
    overridePaths?.mcpScriptPath || (fs.existsSync(mcpCjs) ? mcpCjs : mcpCmdPath);

  const sysNode = detectSystemNode();
  const hasSystemNode = Boolean(sysNode);
  const currentPath = (process.env.PATH || process.env.Path || '').toLowerCase();
  const pathInstalled = currentPath.includes(binDir.toLowerCase());

  // Prefer direct `node <script>` when system node exists (fastest spawn, zero cmd.exe wrapper overhead);
  // otherwise use `cmd.exe /c bridgedeck-mcp.cmd` which falls back to ELECTRON_RUN_AS_NODE=1!
  const mcpEntry =
    hasSystemNode && (mcpScriptPath.endsWith('.js') || mcpScriptPath.endsWith('.cjs'))
      ? {
          command: 'node',
          args: [mcpScriptPath],
        }
      : {
          command: 'cmd.exe',
          args: ['/c', mcpCmdPath],
        };

  const mcpJsonConfig = JSON.stringify(
    {
      mcpServers: {
        bridgedeck: mcpEntry,
      },
    },
    null,
    2,
  );

  const escapedArgs = mcpEntry.args.map((a) => JSON.stringify(a)).join(', ');
  const codexTomlConfig = [
    '[mcp_servers.bridgedeck]',
    `command = ${JSON.stringify(mcpEntry.command)}`,
    `args = [${escapedArgs}]`,
  ].join('\n');

  return {
    binDir,
    cliCmdPath,
    mcpCmdPath,
    cliScriptPath,
    mcpScriptPath,
    hasSystemNode,
    pathInstalled,
    mcpJsonConfig,
    codexTomlConfig,
  };
}

export async function installAgentBinToUserPath(dataDir: string): Promise<{ ok: boolean; binDir: string; added: boolean }> {
  const binDir = path.join(dataDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  if (process.platform !== 'win32') {
    return { ok: true, binDir, added: false };
  }
  const escaped = binDir.replace(/'/g, "''");
  const ps = `
$bin = '${escaped}'
$cur = [Environment]::GetEnvironmentVariable('Path', 'User')
$parts = if ($cur) { $cur -split ';' } else { @() }
if ($parts -notcontains $bin) {
  $next = if ($cur) { "$cur;$bin" } else { $bin }
  [Environment]::SetEnvironmentVariable('Path', $next, 'User')
  Write-Output 'ADDED'
} else {
  Write-Output 'EXISTS'
}
`;
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    timeout: 8000,
    windowsHide: true,
  });
  if (!(process.env.PATH || '').toLowerCase().includes(binDir.toLowerCase())) {
    process.env.PATH = `${process.env.PATH || ''}${path.delimiter}${binDir}`;
  }
  return {
    ok: true,
    binDir,
    added: stdout.trim().includes('ADDED'),
  };
}
