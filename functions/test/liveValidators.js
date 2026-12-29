import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

// Match live:sync without requiring a generated bundle in a clean checkout.
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('../../src/utils/scheduleValidation.js', import.meta.url))],
  bundle: true, platform: 'node', target: 'node22', format: 'esm',
  alias: { 'expo-crypto': 'node:crypto' }, write: false,
});
export const validators = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
