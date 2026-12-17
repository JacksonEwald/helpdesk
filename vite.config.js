import { defineConfig } from 'vite';
// One plain script and one stylesheet, so scripts/single-file.mjs can fold them into a page that opens without a server.
export default defineConfig({ base: './', build: { target: 'es2022', cssCodeSplit: false, modulePreload: false, rollupOptions: { output: { format: 'iife' } } } });
