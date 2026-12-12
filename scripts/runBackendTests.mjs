import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.GCLOUD_PROJECT?.startsWith('demo-')) {
  throw new Error('Se requiere un proyecto demo con Firestore emulado.');
}
const files = readdirSync('functions').filter(name => name.endsWith('.test.js')).sort();
if (!files.length) throw new Error('No se encontraron las pruebas de Functions.');
const result = spawnSync(process.execPath, [
  '--test', '--test-concurrency=1', '--test-reporter=tap', ...files.map(name => 'functions/' + name),
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 600000 });
if (result.error) throw result.error;
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
if (result.status !== 0 || !/^# skipped 0\s*$/m.test(result.stdout) || !/^# pass [1-9]\d*\s*$/m.test(result.stdout)) {
  throw new Error('La validación de Functions falló o quedaron pruebas sin ejecutar.');
}
