#!/usr/bin/env node
import { startBridgeDeckServer } from './server.js';

async function main() {
  const runtime = await startBridgeDeckServer();
  const pairing = await runtime.getPairingBundle();
  console.log('====================================================');
  console.log(` BridgeDeck PC Agent 已启动 (v1.0.0)`);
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

main().catch((err) => {
  console.error('启动失败:', err);
  process.exit(1);
});
