import { defineConfig } from 'vite';
// One plain script and one stylesheet, so scripts/single-file.mjs can fold them into a page that opens without a server.
import { readFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
export default defineConfig({ base: './', define: { __VERSION__: JSON.stringify(version) }, build: { outDir: 'dist/web', target: 'es2022', cssCodeSplit: false, modulePreload: false, rollupOptions: { output: { format: 'iife' } } } });
