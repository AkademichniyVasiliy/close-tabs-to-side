// Builds the unpacked Chrome and Firefox extensions from src/ and packages
// them into dist/chrome.zip and dist/firefox.xpi.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src');
const distDir = join(root, 'dist');

const base = JSON.parse(readFileSync(join(srcDir, 'manifest.base.json'), 'utf8'));

const chromeManifest = {
  ...base,
  background: { service_worker: 'background.js' }
};

const firefoxManifest = {
  ...base,
  background: { scripts: ['lib/close-logic.js', 'background.js'] },
  browser_specific_settings: {
    gecko: {
      id: 'close-tabs-to-side@akademichniyvasiliy.github.io',
      strict_min_version: '115.0',
      // The extension collects no data; declared for newer Firefox/AMO.
      data_collection_permissions: { required: ['none'] }
    }
  }
};

function buildTarget(name, manifest) {
  const target = join(distDir, name);
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  // manifest.base.json is build input only and must not ship in the extension.
  cpSync(srcDir, target, {
    recursive: true,
    filter: (source) => basename(source) !== 'manifest.base.json'
  });
  writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return target;
}

function zipDirectory(dir, zipPath) {
  rmSync(zipPath, { force: true });
  let result;
  // Pass the top-level entries explicitly so archive paths have no "./" prefix
  // (Firefox rejects a manifest that is not exactly at the archive root).
  const entries = readdirSync(dir);
  if (process.platform === 'win32') {
    // bsdtar ships with Windows 10+ and creates real zip archives with "-a".
    result = spawnSync('tar', ['-a', '-c', '-f', zipPath, '-C', dir, ...entries], { encoding: 'utf8' });
    if (result.status !== 0) {
      result = spawnSync(
        'powershell',
        ['-NoProfile', '-Command', `Compress-Archive -Path '${dir}\\*' -DestinationPath '${zipPath}' -Force`],
        { encoding: 'utf8' }
      );
    }
  } else {
    result = spawnSync('zip', ['-r', '-q', zipPath, '.'], { cwd: dir, encoding: 'utf8' });
  }
  if (result.status !== 0) {
    throw new Error(`Could not create ${zipPath}: ${result.stderr || result.stdout}`);
  }
}

mkdirSync(distDir, { recursive: true });

const chromeDir = buildTarget('chrome', chromeManifest);
// chrome.zip is created from inside the target directory so manifest.json sits at the archive root.
const chromeZip = join(distDir, 'chrome.zip');
zipDirectory(chromeDir, chromeZip);

const firefoxDir = buildTarget('firefox', firefoxManifest);
const firefoxTmpZip = join(distDir, 'firefox.zip');
zipDirectory(firefoxDir, firefoxTmpZip);
const firefoxXpi = join(distDir, 'firefox.xpi');
rmSync(firefoxXpi, { force: true });
renameSync(firefoxTmpZip, firefoxXpi);

if (!existsSync(join(distDir, 'chrome', 'manifest.json')) || !existsSync(firefoxXpi)) {
  throw new Error('Build failed: expected artifacts are missing.');
}

console.log('Built:');
console.log('  dist/chrome/        (load unpacked in Chrome/Edge)');
console.log('  dist/firefox/       (temporary add-on in Firefox)');
console.log('  dist/chrome.zip');
console.log('  dist/firefox.xpi');
