#!/usr/bin/env node
/**
 * BridgeDeck Cross-PC Compatibility, Theme/Locale Resilience & Zero-Private-Data Verification Suite
 *
 * Verifies:
 * 1. Fresh isolated PC boot (`BRIDGEDECK_DATA_DIR`) works cleanly with zero pre-existing config.
 * 2. Official `scripts-catalog/*.bridgedeck-script.json` files are portable (no machine `workspaceId` or hardcoded user paths).
 * 3. Bilingual (English locale) Antigravity UIA snapshot parses models, efforts, review permissions, and turns accurately.
 * 4. Custom-beautified / third-party plugin-modified desktop app parses accurately via zero-recompile `generic_uia_v1` rules.
 * 5. Repository-wide audit guarantees ZERO personal/private developer strings and ZERO deprecated module remnants.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AppScriptRunner,
  ConfigStore,
  createBuiltinAntigravityScript,
} from '../packages/pc-agent/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function walkTrackedSourceFiles(dir, out = []) {
  const skipDirs = new Set([
    '.git',
    'node_modules',
    'dist',
    'build',
    'release',
    'release-out',
    '.pack-stage',
    '.toolchains',
    '.gradle',
    '.idea',
  ]);
  const textExts = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.mjs',
    '.cjs',
    '.json',
    '.html',
    '.css',
    '.md',
    '.yml',
    '.yaml',
    '.ps1',
    '.sh',
    '.txt',
  ]);

  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    if (ent.isDirectory()) {
      if (skipDirs.has(ent.name)) continue;
      if (rel === 'packages/mobile-ui/android/app/src/main/assets/public') continue;
      walkTrackedSourceFiles(full, out);
    } else if (ent.isFile()) {
      if (ent.name === 'local.properties' || ent.name === 'package-lock.json') continue;
      if (textExts.has(path.extname(ent.name).toLowerCase())) {
        out.push({ full, rel });
      }
    }
  }
  return out;
}

async function main() {
  console.log('[1/4] Testing fresh isolated machine boot (clean BRIDGEDECK_DATA_DIR)...');
  const cleanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgedeck-crosspc-'));
  try {
    const store = new ConfigStore(cleanDir);
    const pub = store.getPublicConfig();
    assert.ok(pub.workspaces.length >= 1, 'Clean machine must auto-detect default user workspace');
    assert.equal(pub.appScripts.length, 3, 'Clean machine must register 3 built-in scripts');

    console.log('[2/4] Auditing scripts-catalog/*.bridgedeck-script.json portability...');
    const catalogDir = path.join(rootDir, 'scripts-catalog');
    const catalogFiles = fs.readdirSync(catalogDir).filter((f) => f.endsWith('.bridgedeck-script.json'));
    assert.ok(catalogFiles.length >= 4, 'scripts-catalog must include official portable scripts + generic template');
    for (const file of catalogFiles) {
      const sc = JSON.parse(fs.readFileSync(path.join(catalogDir, file), 'utf8'));
      assert.equal(sc.workspaceId, undefined, `${file} must not hardcode machine-specific workspaceId`);
      assert.ok(sc.id && sc.name && sc.driver && sc.app?.windowTitleMatch && sc.selectors, `${file} must have complete schema`);
      for (const cand of sc.app.launchExeCandidates || []) {
        assert.ok(!/[A-Za-z]:\\Users\\/i.test(cand), `${file} launchExeCandidates must use %ENV% variables instead of C:\\Users\\...`);
      }
    }

    console.log('[3/4] Replaying cross-locale (English) & custom-beautified UIA trees via generic_uia_v1...');
    const runner = new AppScriptRunner(cleanDir);

    // 3a. English-locale Antigravity UIA replay
    const agyScript = createBuiltinAntigravityScript('ws-test');
    const enAgySnap = runner.parseRawNodesForTest(agyScript, {
      running: true,
      title: 'Antigravity',
      winW: 1920,
      winH: 1080,
      nodes: [
        { ct: 'Hyperlink', nm: 'New conversation', x: 30, y: 110, w: 220, h: 36 },
        { ct: 'Hyperlink', nm: 'Refactor Auth Middleware', x: 30, y: 280, w: 240, h: 36 },
        { ct: 'Button', nm: 'Conversation: Refactor Auth Middleware', x: 420, y: 58, w: 320, h: 34 },
        { ct: 'Text', nm: 'You said', x: 440, y: 160, w: 100, h: 22 },
        { ct: 'Text', nm: 'Please add rate limiting to the login route.', x: 440, y: 190, w: 520, h: 26 },
        { ct: 'Text', nm: 'Agent is working', x: 440, y: 250, w: 140, h: 22 },
        { ct: 'Text', nm: 'I have added token-bucket rate limiting and unit tests.', x: 440, y: 285, w: 560, h: 28 },
        { ct: 'Group', nm: 'Response actions', x: 440, y: 325, w: 200, h: 30 },
        { ct: 'Button', nm: 'Proceed', x: 450, y: 780, w: 110, h: 36 },
        { ct: 'Button', nm: 'Reject', x: 575, y: 780, w: 100, h: 36 },
        { ct: 'ComboBox', nm: 'Message input', x: 430, y: 880, w: 860, h: 72 },
        { ct: 'Button', nm: 'Select model. Current: Gemini Neon High.', x: 445, y: 965, w: 210, h: 32 },
        { ct: 'Button', nm: 'Agent permission. Current: Auto', x: 675, y: 965, w: 180, h: 32 },
        { ct: 'Button', nm: 'Send message', x: 1240, y: 965, w: 40, h: 36 },
      ],
    });
    assert.equal(enAgySnap.pageTitle, 'Refactor Auth Middleware');
    assert.equal(enAgySnap.sidebar.recentTasks.length, 1);
    assert.equal(enAgySnap.chat.composer.modelLabel, 'Gemini Neon');
    assert.equal(enAgySnap.chat.composer.effortLabel, 'High');
    assert.equal(enAgySnap.chat.composer.permissionLabel, 'Auto');
    assert.equal(enAgySnap.chat.messages.length, 2);
    assert.equal(enAgySnap.chat.messages[0].role, 'user');
    assert.equal(enAgySnap.chat.messages[1].role, 'assistant');
    assert.ok(enAgySnap.chat.activePrompt && enAgySnap.chat.activePrompt.actions.length === 2);

    // 3b. Heavily themed / plugin-modified third-party AI app using declarative `generic_uia_v1` (zero recompile!)
    const customThemedScript = {
      id: 'script-themed-cursor',
      name: 'Cursor (Custom Theme)',
      version: '1.0.0',
      author: 'AI Local Adapter',
      description: 'Adapted via generic_uia_v1 for wide 420px custom sidebar & plugin buttons',
      category: 'both',
      driver: 'generic_uia_v1',
      app: {
        processNames: ['Cursor'],
        windowTitleMatch: 'Cursor',
        launchExeCandidates: [],
      },
      selectors: {
        sidebarSeparator: 'Custom Sash Divider',
        expandSidebar: '',
        collapseSidebar: 'Hide Panel',
        navItems: ['+ New Composer'],
        envTabs: [],
        inputBoxHints: ['Plan, search, build anything'],
        sendButtons: ['Run Composer', 'Abort Run'],
        attachButton: 'Add Context',
        modelButtonHints: ['Model:'],
        permissionButtonHints: ['Mode:'],
        terminalButton: '',
        workspaceButton: '',
      },
      rules: {
        defaultSidebarWidth: 420,
        taskItemControlTypes: ['ListItem'],
        ignoreSidebarNames: ['Extensions Theme Pack'],
        userTurnStartMarkers: ['Prompt >>'],
        assistantTurnStartMarkers: ['Composer >>'],
        assistantTurnEndButtons: ['Apply All'],
        thinkingIndicators: ['Abort Run'],
        approvalButtonKeywords: ['Run Command', 'Skip Command'],
      },
      updatedAt: new Date().toISOString(),
    };

    const themedSnap = runner.parseRawNodesForTest(customThemedScript, {
      running: true,
      title: 'Cursor - Custom Catppuccin Theme',
      winW: 2560,
      winH: 1440,
      nodes: [
        { ct: 'Button', nm: '+ New Composer', x: 24, y: 60, w: 360, h: 36 },
        { ct: 'ListItem', nm: 'Extensions Theme Pack', x: 24, y: 110, w: 360, h: 34 },
        { ct: 'ListItem', nm: 'Optimize WebGL Shader Pipeline', x: 24, y: 165, w: 360, h: 38, sel: true },
        { ct: 'Separator', nm: 'Custom Sash Divider', x: 420, y: 40, w: 6, h: 1360 },
        { ct: 'Text', nm: 'Prompt >>', x: 460, y: 120, w: 120, h: 22 },
        { ct: 'Text', nm: 'Profile the fragment shader uniforms.', x: 460, y: 150, w: 600, h: 26 },
        { ct: 'Text', nm: 'Composer >>', x: 460, y: 210, w: 130, h: 22 },
        { ct: 'Text', nm: 'Found 3 redundant matrix uploads per frame.', x: 460, y: 240, w: 640, h: 26 },
        { ct: 'Button', nm: 'Apply All', x: 460, y: 280, w: 100, h: 30 },
        { ct: 'Edit', nm: 'Plan, search, build anything', x: 460, y: 1220, w: 1400, h: 90 },
        { ct: 'Button', nm: 'Model: claude-4-sonnet', x: 470, y: 1330, w: 190, h: 30 },
        { ct: 'Button', nm: 'Mode: Agent', x: 680, y: 1330, w: 130, h: 30 },
        { ct: 'Button', nm: 'Abort Run', x: 1800, y: 1330, w: 90, h: 32 },
      ],
    });
    assert.equal(themedSnap.sidebar.recentTasks.length, 1);
    assert.equal(themedSnap.sidebar.recentTasks[0].title, 'Optimize WebGL Shader Pipeline');
    assert.equal(themedSnap.chat.messages.length, 2);
    assert.equal(themedSnap.chat.messages[0].role, 'user');
    assert.equal(themedSnap.chat.messages[1].role, 'assistant');
    assert.equal(themedSnap.chat.isThinking, true);
    assert.equal(themedSnap.chat.composer.modelLabel, 'Model: claude-4-sonnet');
    assert.equal(themedSnap.chat.composer.permissionLabel, 'Mode: Agent');

    console.log('[4/4] Running full-repository Zero-Private-Data & Zero-Visual-Remnant audit...');
    const files = walkTrackedSourceFiles(rootDir);
    const currentUsername = os.userInfo().username || '';
    const currentHostname = os.hostname() || '';
    const violations = [];

    for (const f of files) {
      const content = fs.readFileSync(f.full, 'utf8');

      // 1. Check current developer machine username & hostname never leak into repo files
      if (currentUsername.length >= 3 && !['runner', 'runneradmin', 'root', 'user', 'admin'].includes(currentUsername.toLowerCase())) {
        if (content.toLowerCase().includes(currentUsername.toLowerCase())) {
          violations.push(`${f.rel}: contains current OS username`);
        }
      }
      if (currentHostname.length >= 4 && !currentHostname.toLowerCase().startsWith('fv-az')) {
        if (content.toLowerCase().includes(currentHostname.toLowerCase())) {
          violations.push(`${f.rel}: contains current OS hostname`);
        }
      }

      // 2. Check no real C:\Users\<realuser> path exists (only generic placeholders YourName / alice allowed in docs)
      const userPathMatch = content.match(/[A-Za-z]:\\+Users\\+(?!YourName\b|alice\b|Public\b|Default\b|<)([A-Za-z0-9_.-]+)/i);
      if (userPathMatch && f.rel !== 'scripts/verify-cross-pc.mjs') {
        violations.push(`${f.rel}: contains hardcoded Windows user path (${userPathMatch[0]})`);
      }

      // 3. Check no hardcoded 192.168.x.x LAN IP in runtime source packages
      if (f.rel.startsWith('packages/')) {
        const lanMatch = content.match(/\b192\.168\.\d{1,3}\.\d{1,3}\b/);
        if (lanMatch) {
          violations.push(`${f.rel}: contains hardcoded LAN IP in source code (${lanMatch[0]})`);
        }
      }

      // 4. Check zero remnants of removed legacy ROI box-binding types
      const legacyPattern = new RegExp(`\\b(?:Visual${'AppProject'}|Visual${'Profile'}|visual-${'studio'})\\b`);
      const visMatch = content.match(legacyPattern);
      if (visMatch) {
        violations.push(`${f.rel}: contains removed legacy identifier (${visMatch[0]})`);
      }
    }

    if (violations.length > 0) {
      console.error('❌ Repository audit failed:\n  - ' + violations.join('\n  - '));
      process.exit(1);
    }

    console.log(`      Audited ${files.length} repository files: 0 personal traces, 0 hardcoded LAN IPs, 0 legacy module remnants.`);
    console.log('\n✅ ALL CROSS-PC, BILINGUAL/THEMED UIA & PRIVACY AUDITS PASSED!');
  } finally {
    fs.rmSync(cleanDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error('❌ CROSS-PC VERIFICATION FAILED:', err);
  process.exit(1);
});
