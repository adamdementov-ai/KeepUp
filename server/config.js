'use strict';
/**
 * Loads keepup.config.json (optional) and merges it over defaults.
 * Environment variables win over the file:
 *   KEEPUP_PORT, KEEPUP_AI_PROVIDER (auto|claude|codex|gemini|none), KEEPUP_WORKSPACE
 * See keepup.config.example.json and docs/08-ai-bridge.md.
 */
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  port: 4477,
  workspaceDir: 'workspace',
  ai: {
    // "auto" picks the first CLI found in this order: claude, codex, gemini.
    provider: 'auto',
    timeoutMs: 180000,
    // Each command is an argv array. "{prompt}" is replaced with the prompt text.
    // If no element contains "{prompt}", the prompt is written to stdin instead.
    commands: {
      claude: ['claude', '-p'],
      codex: ['codex', 'exec', '{prompt}'],
      gemini: ['gemini', '-p', '{prompt}'],
    },
  },
};

function deepMerge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

function loadConfig(root) {
  let fileCfg = {};
  const p = path.join(root, 'keepup.config.json');
  if (fs.existsSync(p)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      console.warn('[keepup] Ignoring invalid keepup.config.json:', e.message);
    }
  }
  const cfg = deepMerge(DEFAULTS, fileCfg);
  if (process.env.KEEPUP_PORT) cfg.port = Number(process.env.KEEPUP_PORT);
  if (process.env.KEEPUP_AI_PROVIDER) cfg.ai.provider = process.env.KEEPUP_AI_PROVIDER;
  if (process.env.KEEPUP_WORKSPACE) cfg.workspaceDir = process.env.KEEPUP_WORKSPACE;
  cfg.root = root;
  cfg.workspaceDir = path.resolve(root, cfg.workspaceDir);
  return cfg;
}

module.exports = { loadConfig, DEFAULTS };
