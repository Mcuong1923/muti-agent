import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function configureStart(mode, env = process.env) {
  if (mode !== 'dev' && mode !== 'start') throw new Error('Dùng: node bin/start.mjs dev|start');
  env.OFFICE_PORT ||= '4320';
  env.OFFICE_LANG ||= 'vi';
  if (mode === 'start') env.NODE_ENV = 'production';
  return mode === 'dev' ? ['--dev'] : [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = configureStart(process.argv[2]);
    process.argv = [process.execPath, fileURLToPath(new URL('../server/index.mjs', import.meta.url)), ...args];
    await import('../server/index.mjs');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
