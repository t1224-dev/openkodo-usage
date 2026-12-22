#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchOpenkodoUsage } from '../src/openkodo.mjs';

const outFile = path.resolve(process.argv[2] || 'usage.json');

try {
  const data = await fetchOpenkodoUsage({ env: process.env });
  data.source = 'github-actions';
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
  console.log(`Wrote usage data (${data.plan || 'unknown plan'}, fetched ${data.fetched_at})`);
} catch (err) {
  console.error(err?.message || String(err));
  process.exit(1);
}
