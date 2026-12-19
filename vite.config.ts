import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The Content Security Policy: what the app may load and run. It's the main defence against injected scripts (XSS),
// which could otherwise use an unlocked key. Inline scripts (the theme script in index.html) are allowed by their hash.
const contentSecurityPolicy = (inlineScriptHashes: string[]) => [
    "default-src 'self'",
    ["script-src 'self'", ...inlineScriptHashes].join(' '),
    "style-src 'self'",
    // Media and ads are blob: URLs, the media-error image is a data: URL, and ads show their author's robohash avatar.
    "img-src 'self' data: blob: https://robohash.org",
    "media-src 'self' data: blob:",
    // The node and indexer you choose can be anywhere: on https, or on http on your computer or network (from an https
    // page, browsers only reach http on your computer). data: is the media-error image, read back as bytes.
    "connect-src 'self' https: http: data:",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
].join('; ');

// Adds the policy to index.html as a <meta> tag when the app is built, so it applies wherever the built app is served
// from: idena.social, or your own computer. Not with the dev server, whose inline scripts and injected styles it would
// block. A <meta> policy can't set frame-ancestors (which sites may frame the app): only a header from the host can.
const contentSecurityPolicyPlugin = (): Plugin => ({
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: {
        order: 'post',
        handler: (html) => {
            const inlineScriptHashes = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
                .map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
            const meta = `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(inlineScriptHashes)}" />`;
            const charset = /<meta charset="[^"]*"\s*\/?>/i;

            // Right after the charset, first in <head>: a policy only covers what comes after it.
            if (!charset.test(html)) {
                throw new Error('index.html needs a <meta charset> for the Content Security Policy to follow.');
            }

            return html.replace(charset, (tag) => `${tag}\n\t\t${meta}`);
        },
    },
});

// The app's version, shown next to its title.
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
    plugins: [react(), tailwindcss(), contentSecurityPolicyPlugin()],
    define: {
        __APP_VERSION__: JSON.stringify(version),
    },
    build: {
        chunkSizeWarningLimit: 1000,
    },
});
