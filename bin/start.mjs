import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function configureStart(mode, env = process.env) {
  if (mode !== 'dev' && mode !== 'start') throw new Error('Dùng: node bin/start.mjs dev|start');
  env.OFFICE_PORT ||= '4320';
  env.OFFICE_LANG ||= 'vi';
  if (mode === 'start') env.NODE_ENV = 'production';
  return mode === 'dev' ? ['--dev'] : [];
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
}

if (isEntryPoint()) {
  try {
    const args = configureStart(process.argv[2]);
    process.argv = [process.execPath, fileURLToPath(new URL('../server/index.mjs', import.meta.url)), ...args];
    await import('../server/index.mjs');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
