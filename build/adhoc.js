// Runs as afterPack. Without an Apple developer certificate the Mac app is left unsigned, and an unsigned
// Apple Silicon app refuses to start. An ad-hoc signature fixes that; users then only
// confirm the first launch in System Settings → Privacy & Security → "Open Anyway".
const { execSync } = require('child_process');
const path = require('path');

exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin') return;
  const appPath = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execSync(`codesign --force --deep --sign - "${appPath}"`, { stdio: 'inherit' });
};
