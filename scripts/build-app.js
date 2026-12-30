'use strict';
/**
 * Builds the one-file app for the OS and CPU this runs on, using Node's single executable
 * application (SEA) feature: the bundled server and everything in public/ are put inside a
 * copy of the Node program, so people can run OBS Pomodoro without installing Node.
 *
 *   npm run build:app      ->  dist/OBS-Pomodoro-<os>-<arch>[.exe]
 *
 * GitHub Actions runs this on Windows, macOS and Linux (see .github/workflows/release.yml).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const BUILD = path.join(DIST, 'build');
const OS_NAME = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform] || process.platform;
const EXE = path.join(DIST, `OBS-Pomodoro-${OS_NAME}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`);
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
const step = (msg) => console.log(`\n> ${msg}`);

/**
 * node.exe carries Node's own Authenticode signature, which stops being valid once the app is
 * injected. A broken signature looks worse to antivirus than none, so remove it first:
 * clear the PE "security" data directory and drop the certificate table from the end of the file.
 */
function stripWindowsSignature(file) {
  const buf = fs.readFileSync(file);
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('Not a Windows program');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  const dirs = opt + (magic === 0x20b ? 112 : 96); // PE32+ : PE32
  const sec = dirs + 4 * 8; // data directory 4 = certificate table
  const offset = buf.readUInt32LE(sec);
  const size = buf.readUInt32LE(sec + 4);
  if (!offset || !size) return;
  buf.writeUInt32LE(0, sec);
  buf.writeUInt32LE(0, sec + 4);
  const out = offset + size >= buf.length ? buf.subarray(0, offset) : buf;
  fs.writeFileSync(file, out);
  console.log('  removed the original Node signature');
}

/**
 * Mark the program as a Windows GUI app so double-clicking it doesn't open a console window.
 * (It's stopped from the control panel's power button instead.) Set BUILD_CONSOLE=1 to keep the console.
 */
function setWindowsGuiSubsystem(file) {
  const buf = fs.readFileSync(file);
  const opt = buf.readUInt32LE(0x3c) + 24;
  buf.writeUInt16LE(2, opt + 68); // IMAGE_SUBSYSTEM_WINDOWS_GUI (console is 3)
  fs.writeFileSync(file, buf);
  console.log('  no console window');
}

/** macOS: wrap the program in "OBS Pomodoro.app" so it runs without a Terminal window or Dock icon. */
function makeMacApp(exe, version) {
  const app = path.join(DIST, 'OBS Pomodoro.app');
  fs.rmSync(app, { recursive: true, force: true });
  const contents = path.join(app, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });
  fs.copyFileSync(exe, path.join(contents, 'MacOS', 'obs-pomodoro'));
  fs.chmodSync(path.join(contents, 'MacOS', 'obs-pomodoro'), 0o755);

  let icon = '';
  try { // app icon from public/icons/icon-512.png
    const set = path.join(BUILD, 'AppIcon.iconset');
    fs.mkdirSync(set, { recursive: true });
    const src = path.join(ROOT, 'public', 'icons', 'icon-512.png');
    for (const s of [16, 32, 128, 256, 512]) {
      execFileSync('sips', ['-z', String(s), String(s), src, '--out', path.join(set, `icon_${s}x${s}.png`)], { stdio: 'ignore' });
      if (s <= 256) execFileSync('sips', ['-z', String(s * 2), String(s * 2), src, '--out', path.join(set, `icon_${s}x${s}@2x.png`)], { stdio: 'ignore' });
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(contents, 'Resources', 'AppIcon.icns')]);
    icon = '<key>CFBundleIconFile</key><string>AppIcon</string>';
  } catch (_) { console.log('  (no app icon)'); }

  fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OBS Pomodoro</string>
  <key>CFBundleDisplayName</key><string>OBS Pomodoro</string>
  <key>CFBundleIdentifier</key><string>io.github.w3rew0lf.obs-pomodoro</string>
  <key>CFBundleExecutable</key><string>obs-pomodoro</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>13.5</string>
  <key>LSUIElement</key><true/>
  ${icon}
</dict></plist>
`);
  run('codesign', ['--force', '--deep', '--sign', '-', app]);
  console.log(`  ${path.relative(ROOT, app)}`);
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p) : [p];
  });
}

async function main() {
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 22) throw new Error(`Building the app needs Node 22 or newer (this is ${process.version}).`);

  fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(BUILD, { recursive: true });

  step('Bundling the server into one file');
  await require('esbuild').build({
    entryPoints: [path.join(ROOT, 'server.js')],
    outfile: path.join(BUILD, 'server.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: `node${major}`,
    minify: false,
    legalComments: 'inline',
    logLevel: 'warning',
  });

  step('Collecting the pages, fonts and icons');
  const assets = {};
  for (const file of listFiles(path.join(ROOT, 'public'))) {
    const key = 'public/' + path.relative(path.join(ROOT, 'public'), file).split(path.sep).join('/');
    assets[key] = file;
  }
  console.log(`  ${Object.keys(assets).length} files`);

  step('Preparing the app blob');
  const config = {
    main: path.join(BUILD, 'server.cjs'),
    output: path.join(BUILD, 'sea-prep.blob'),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  };
  fs.writeFileSync(path.join(BUILD, 'sea-config.json'), JSON.stringify(config, null, 2));
  run(process.execPath, ['--experimental-sea-config', path.join(BUILD, 'sea-config.json')]);

  step(`Writing ${path.relative(ROOT, EXE)}`);
  fs.rmSync(EXE, { force: true });
  fs.copyFileSync(process.execPath, EXE);
  fs.chmodSync(EXE, 0o755);
  if (process.platform === 'darwin') run('codesign', ['--remove-signature', EXE]);
  if (process.platform === 'win32') stripWindowsSignature(EXE);

  const { inject } = require('postject');
  await inject(EXE, 'NODE_SEA_BLOB', fs.readFileSync(config.output), {
    sentinelFuse: FUSE,
    machoSegmentName: process.platform === 'darwin' ? 'NODE_SEA' : undefined,
    overwrite: true,
  });

  // macOS won't run an unsigned binary on Apple silicon: give it an ad-hoc signature.
  if (process.platform === 'darwin') {
    run('codesign', ['--sign', '-', EXE]);
    makeMacApp(EXE, require(path.join(ROOT, 'package.json')).version);
  }
  if (process.platform === 'win32' && !process.env.BUILD_CONSOLE) setWindowsGuiSubsystem(EXE);

  const mb = (fs.statSync(EXE).size / 1048576).toFixed(1);
  console.log(`\nDone: ${EXE} (${mb} MB)`);
}

main().catch((err) => {
  console.error(`\nBuild failed: ${err.message}`);
  process.exit(1);
});
