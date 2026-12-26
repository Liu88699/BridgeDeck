import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const desktopDir = path.join(root, 'packages/desktop-app');
const mobileDist = path.join(root, 'packages/mobile-ui/dist');
const stageDir = path.join(desktopDir, '.pack-stage');
const releaseDir = path.join(root, 'release');

function run(cmd, cwd = root) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd, stdio: 'inherit' });
}

// Ensure esbuild & electron postinstall binaries exist (npm 11 skips install scripts by default)
const esbuildInstall = path.join(root, 'node_modules/esbuild/install.js');
if (fs.existsSync(esbuildInstall)) {
  run(`node "${esbuildInstall}"`, path.dirname(esbuildInstall));
}
const electronExe = path.join(root, 'node_modules/electron/dist/electron.exe');
const electronInstall = path.join(root, 'node_modules/electron/install.js');
if (!fs.existsSync(electronExe) && fs.existsSync(electronInstall)) {
  run(`node "${electronInstall}"`, path.dirname(electronInstall));
}

// Prepare clean staging dir with bundled CJS main process (zero broken monorepo symlinks!)
fs.rmSync(stageDir, { recursive: true, force: true });
fs.mkdirSync(path.join(stageDir, 'dist'), { recursive: true });
fs.cpSync(path.join(desktopDir, 'renderer'), path.join(stageDir, 'renderer'), { recursive: true });
fs.cpSync(path.join(desktopDir, 'assets'), path.join(stageDir, 'assets'), { recursive: true });
fs.copyFileSync(path.join(desktopDir, 'src/preload.cjs'), path.join(stageDir, 'dist/preload.cjs'));

// Bundle desktop main + pc-agent + shared + express/ws/qrcode into single CJS file
const esbuildCli = path.join(root, 'node_modules/esbuild/bin/esbuild');
run(
  `node "${esbuildCli}" "${path.join(desktopDir, 'src/main.ts')}" --bundle --platform=node --target=node22 --format=cjs --external:electron --outfile="${path.join(stageDir, 'dist/main.cjs')}"`,
  root,
);

// Also bundle standalone zero-dependency CLI & MCP Server CJS binaries for local AI Agents!
fs.mkdirSync(path.join(stageDir, 'agent-bin'), { recursive: true });
run(
  `node "${esbuildCli}" "${path.join(root, 'packages/pc-agent/src/cli.ts')}" --bundle --platform=node --target=node22 --format=cjs --outfile="${path.join(stageDir, 'agent-bin/bridgedeck-cli.cjs')}"`,
  root,
);
run(
  `node "${esbuildCli}" "${path.join(root, 'packages/pc-agent/src/mcp.ts')}" --bundle --platform=node --target=node22 --format=cjs --outfile="${path.join(stageDir, 'agent-bin/bridgedeck-mcp.cjs')}"`,
  root,
);

const stagePkg = {
  name: 'bridgedeck-desktop',
  productName: 'BridgeDeck',
  version: '1.0.0',
  description: 'BridgeDeck Windows Desktop Client & Embedded PC Agent',
  author: 'BridgeDeck Open Source',
  main: 'dist/main.cjs',
};
fs.writeFileSync(path.join(stageDir, 'package.json'), JSON.stringify(stagePkg, null, 2), 'utf8');

const outDir = path.join(os.tmpdir(), `bridgedeck-pack-${Date.now()}`);
const unpackedDir = path.join(outDir, 'win-unpacked');

// Pre-assemble win-unpacked in a brand-new temp dir (completely avoids NTFS pending-delete & Defender locks!)
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(path.join(root, 'node_modules/electron/dist'), unpackedDir, { recursive: true });
fs.renameSync(path.join(unpackedDir, 'electron.exe'), path.join(unpackedDir, 'BridgeDeck.exe'));
const defaultAsar = path.join(unpackedDir, 'resources', 'default_app.asar');
if (fs.existsSync(defaultAsar)) fs.rmSync(defaultAsar, { force: true });
fs.cpSync(stageDir, path.join(unpackedDir, 'resources', 'app'), { recursive: true });
fs.cpSync(mobileDist, path.join(unpackedDir, 'resources', 'mobile-dist'), { recursive: true });
fs.cpSync(path.join(desktopDir, 'renderer'), path.join(unpackedDir, 'resources', 'desktop-renderer'), { recursive: true });
fs.cpSync(path.join(stageDir, 'agent-bin'), path.join(unpackedDir, 'resources', 'agent-bin'), { recursive: true });
fs.cpSync(path.join(desktopDir, 'assets'), path.join(unpackedDir, 'resources', 'assets'), { recursive: true });

const builderCfg = {
  appId: 'com.bridgedeck.desktop',
  productName: 'BridgeDeck',
  copyright: 'Copyright © 2026 BridgeDeck Open Source',
  directories: {
    app: stageDir,
    output: outDir,
  },
  win: {
    icon: path.join(desktopDir, 'assets/icon.png'),
    target: [
      { target: 'portable', arch: ['x64'] },
    ],
  },
  portable: {
    artifactName: 'BridgeDeck-Windows-Portable.exe',
  },
  asar: false,
  npmRebuild: false,
  buildDependenciesFromSource: false,
};

const cfgPath = path.join(stageDir, 'builder.json');
fs.writeFileSync(cfgPath, JSON.stringify(builderCfg, null, 2), 'utf8');

const ebBin = path.join(root, 'node_modules/electron-builder/cli.js');
run(`node "${ebBin}" --win --x64 --prepackaged "${unpackedDir}" --config "${cfgPath}"`, root);

fs.mkdirSync(releaseDir, { recursive: true });
const builtExe = path.join(outDir, 'BridgeDeck-Windows-Portable.exe');
if (!fs.existsSync(builtExe)) {
  throw new Error(`Expected portable exe not found at ${builtExe}`);
}
const finalExe = path.join(releaseDir, 'BridgeDeck-Windows-Portable.exe');
fs.copyFileSync(builtExe, finalExe);
fs.rmSync(stageDir, { recursive: true, force: true });
console.log(`\n✅ Windows Desktop App packaged successfully: ${finalExe}`);
console.log(`   Unpacked dir for verification: ${unpackedDir}`);
