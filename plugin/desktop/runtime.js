import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const release = '43.3.0';
const windowsSha256 = {
  x64: '18528bedc6a9b04bdc5efb7b803cbc3cb0e5ea6415d54046e23d464d89a00da9',
  arm64: 'b315ea6feef1ee8bedc01c28ae2f89c0631f4521f888dcbecb9bdb28281c37e7',
};

async function download(url, archive, sha256, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error('Electron download HTTP ' + response.status);
  const hash = createHash('sha256');
  const check = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), check, createWriteStream(archive), { signal });
  if (hash.digest('hex') !== sha256) throw new Error('Electron SHA-256 verification failed');
}

async function installWindows(stateDir, signal) {
  const expected = windowsSha256[process.arch];
  if (!expected) throw new Error('Please set DSH_PET_AI_ELECTRON_PATH to an installed Electron runtime');
  const folder = resolve(stateDir, 'runtime-' + release);
  const exe = join(folder, 'electron.exe');
  if (existsSync(exe)) return exe;
  const parent = dirname(folder);
  await mkdir(parent, { recursive: true });
  const temp = await mkdtemp(join(parent, '.electron-install-'));
  const asset = 'electron-v' + release + '-win32-' + process.arch + '.zip';
  const archive = join(temp, asset);
  const unpacked = join(temp, 'unpacked');
  try {
    let error;
    for (const source of [
      'https://github.com/electron/electron/releases/download/v' + release + '/',
      'https://npmmirror.com/mirrors/electron/v' + release + '/',
    ]) {
      try {
        await download(source + asset, archive, expected, AbortSignal.any([signal, AbortSignal.timeout(180000)]));
        error = null;
        break;
      } catch (current) {
        signal.throwIfAborted();
        error = current;
      }
    }
    if (error) throw error;
    await mkdir(unpacked);
    const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await run(tar, ['-xf', archive, '-C', unpacked], { windowsHide: true, signal });
    if (!existsSync(join(unpacked, 'electron.exe'))) throw new Error('Electron archive is incomplete');
    try {
      await rename(unpacked, folder);
    } catch (race) {
      if (!existsSync(exe)) throw race;
    }
    return exe;
  } finally {
    if (dirname(temp) === parent && basename(temp).startsWith('.electron-install-')) {
      await rm(temp, { recursive: true, force: true });
    }
  }
}

export async function electronPath(home, stateDir, signal) {
  const specified = process.env.DSH_PET_AI_ELECTRON_PATH;
  if (specified) {
    if (!existsSync(specified)) throw new Error('DSH_PET_AI_ELECTRON_PATH does not exist');
    return resolve(specified);
  }
  const file = process.platform === 'win32' ? 'electron.exe' : 'electron';
  const installed = [
    join(home, 'electron', file),
    ...String(process.env.PATH || '').split(delimiter).filter(Boolean).map((dir) => join(dir, file)),
  ].find(existsSync);
  if (installed) return installed;
  if (process.platform === 'win32') return installWindows(stateDir, signal);
  throw new Error('Please set DSH_PET_AI_ELECTRON_PATH to an installed Electron runtime');
}
