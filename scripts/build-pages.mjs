#!/usr/bin/env node
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'public');
const target = path.join(root, 'docs');
const repository = process.env.GITHUB_REPOSITORY || 't1224-dev/openkodo-usage';
const dataUrl = `https://raw.githubusercontent.com/${repository}/data/usage.json`;

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });

for (const name of ['style.css', 'app.js', 'favicon.svg']) {
  await cp(path.join(source, name), path.join(target, name));
}

let html = await readFile(path.join(source, 'index.html'), 'utf8');
if (!html.includes('</head>')) throw new Error('public/index.html has no </head>');

const metaTags = [
  `<meta name="usage-api" content="${dataUrl}">`,
  '<meta name="refresh-seconds" content="60">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'self\'; script-src \'self\'; connect-src \'self\' https://raw.githubusercontent.com; img-src \'self\' data:; base-uri \'none\'; form-action \'none\'">'
].join('\n  ');

html = html.replace('</head>', `  ${metaTags}\n</head>`);
await writeFile(path.join(target, 'index.html'), html, 'utf8');
await writeFile(path.join(target, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf8');
await writeFile(path.join(target, '.nojekyll'), '', 'utf8');

console.log(`Built docs/ with data source ${dataUrl}`);
