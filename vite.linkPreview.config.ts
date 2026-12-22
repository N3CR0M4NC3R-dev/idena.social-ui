import { defineConfig } from 'vite';

// Builds the link preview server (src/linkPreview/handler.ts) into one file. Running the app yourself doesn't need it.
export default defineConfig({
    publicDir: false,
    ssr: { noExternal: true },
    build: {
        ssr: 'src/linkPreview/handler.ts',
        outDir: 'dist-link-preview',
        target: 'node24',
        rollupOptions: { output: { entryFileNames: 'index.mjs' } },
    },
});
