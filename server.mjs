#!/usr/bin/env node
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.mjs';
import { createUsageService } from './src/openkodo.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.join(ROOT, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'server.log');
const PID_FILE = path.join(LOG_DIR, 'server.pid');
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT ?? '18800', 10);
const CACHE_TTL_MS = Number.parseInt(process.env.CACHE_TTL_MS ?? '20000', 10) || 20_000;

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('PORT must be an integer between 1 and 65535');
  process.exit(1);
}

mkdirSync(LOG_DIR, { recursive: true });

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    process.stdout.write(line);
  } catch {
    // The launcher runs without a console; the log file below is the record.
  }
  try {
    if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > 1_000_000) {
      renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
    appendFileSync(LOG_FILE, line, 'utf8');
  } catch {
    // Logging must never take the dashboard down.
  }
}

function cleanupPid() {
  try {
    if (existsSync(PID_FILE) && readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
      unlinkSync(PID_FILE);
    }
  } catch {
    // Ignore cleanup failures.
  }
}

const service = createUsageService({ ttlMs: CACHE_TTL_MS });
const app = createApp({ service });
const server = createServer((req, res) => {
  Promise.resolve(app(req, res)).catch((err) => {
    log(`request failed: ${err?.name || 'Error'}`);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    } else {
      res.end();
    }
  });
});

let exiting = false;
function shutdown(signal) {
  if (exiting) return;
  exiting = true;
  log(`stopping (${signal})`);
  cleanupPid();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (err) => {
  log(`uncaughtException: ${err?.message || 'unknown'}`);
  cleanupPid();
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  log(`unhandledRejection: ${reason?.message || String(reason)}`);
});

server.on('error', (err) => {
  log(`listen failed: ${err?.code || err?.message || 'unknown'}`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  writeFileSync(PID_FILE, String(process.pid), 'utf8');
  log(`OpenKodo usage dashboard listening on http://${HOST}:${PORT}`);
  service
    .get()
    .then((result) => {
      if (!result.body.ok) {
        log(`initial usage unavailable: ${result.body.error?.code || 'unknown'}`);
      } else if (result.body.stale) {
        log(`initial refresh failed: ${result.body.error?.code || 'unknown'}`);
      } else {
        log('initial usage fetched');
      }
    })
    .catch((err) => log(`initial warm-up failed: ${err?.message || 'unknown'}`));
});
