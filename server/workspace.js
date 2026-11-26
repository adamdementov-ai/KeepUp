'use strict';
/**
 * Reads and writes the per-project files under workspace/<slug>/:
 *
 *   inventory.json   written by the coding AI (keepup-scan / keepup-recheck skills)
 *   course.json      written by the coding AI (keepup-build-course skill)
 *   progress.json    written by the browser (learner state; never committed)
 *   queue/pending/   AI requests waiting for the learner's agent (fallback mode)
 *   queue/done/      answers written by the learner's agent (keepup-grade skill)
 *
 * See docs/01-architecture.md for the full file layout.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function assertSlug(slug) {
  if (!SLUG_RE.test(slug)) throw httpError(400, 'Invalid project slug');
}
function assertId(id) {
  if (!ID_RE.test(id)) throw httpError(400, 'Invalid id');
}

function projectDir(cfg, slug) {
  assertSlug(slug);
  return path.join(cfg.workspaceDir, slug);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT' && fallback !== undefined) return fallback;
    if (e.code === 'ENOENT') throw httpError(404, `Missing ${path.basename(file)}`);
    throw httpError(500, `Could not parse ${path.basename(file)}: ${e.message}`);
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function listProjects(cfg) {
  if (!fs.existsSync(cfg.workspaceDir)) return { projects: [] };
  const projects = [];
  for (const ent of fs.readdirSync(cfg.workspaceDir, { withFileTypes: true })) {
    if (!ent.isDirectory() || !SLUG_RE.test(ent.name)) continue;
    const dir = path.join(cfg.workspaceDir, ent.name);
    const inv = readJson(path.join(dir, 'inventory.json'), null);
    const course = readJson(path.join(dir, 'course.json'), null);
    if (!inv && !course) continue;
    let status = null;
    try {
      status = getStatus(cfg, ent.name);
    } catch {
      /* ignore */
    }
    projects.push({
      slug: ent.name,
      name: inv?.project?.name || course?.title || ent.name,
      summary: inv?.project?.summary || '',
      isExample: Boolean(inv?.project?.isExample),
      technologies: (inv?.technologies || []).map((t) => t.name),
      capabilityCount: inv?.capabilities?.length || 0,
      lessonCount: course?.lessons?.length || 0,
      hasCourse: Boolean(course),
      status,
    });
  }
  projects.sort((a, b) => Number(a.isExample) - Number(b.isExample) || a.name.localeCompare(b.name));
  return { projects };
}

function getProjectBundle(cfg, slug) {
  const dir = projectDir(cfg, slug);
  if (!fs.existsSync(dir)) throw httpError(404, 'Unknown project');
  return {
    slug,
    inventory: readJson(path.join(dir, 'inventory.json'), null),
    course: readJson(path.join(dir, 'course.json'), null),
    progress: readJson(path.join(dir, 'progress.json'), null),
    status: getStatus(cfg, slug),
  };
}

function git(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

/**
 * Compares the git HEAD recorded at the last scan with the project's current HEAD.
 * This is how the dashboard knows to say "your app changed - run keepup-recheck".
 */
function getStatus(cfg, slug) {
  const dir = projectDir(cfg, slug);
  const inv = readJson(path.join(dir, 'inventory.json'), null);
  const course = readJson(path.join(dir, 'course.json'), null);
  if (!inv) return { state: 'no-inventory', message: 'No inventory yet. Ask your coding AI to run keepup-scan.' };

  const out = {
    scannedAt: inv.fingerprint?.scannedAt || null,
    scannedHead: inv.fingerprint?.gitHead || null,
    currentHead: null,
    commitsSince: null,
    projectPathFound: false,
    courseMatchesInventory: course ? course.basedOn?.gitHead === inv.fingerprint?.gitHead : null,
  };

  if (inv.project?.isExample) {
    return { ...out, state: 'example', message: 'Bundled example project (not a real repo).' };
  }

  const projPath = inv.project?.path ? path.resolve(cfg.root, inv.project.path) : null;
  if (projPath && fs.existsSync(projPath)) {
    out.projectPathFound = true;
    out.currentHead = git(projPath, ['rev-parse', 'HEAD']);
    if (out.currentHead && out.scannedHead && out.currentHead !== out.scannedHead) {
      const n = git(projPath, ['rev-list', '--count', `${out.scannedHead}..${out.currentHead}`]);
      out.commitsSince = n === null ? null : Number(n);
    } else if (out.currentHead && out.currentHead === out.scannedHead) {
      out.commitsSince = 0;
    }
  }

  if (!out.projectPathFound) {
    out.state = 'project-missing';
    out.message = `Cannot find the project at ${inv.project?.path}. Check that it is cloned next to KeepUp.`;
  } else if (out.commitsSince && out.commitsSince > 0) {
    out.state = 'stale';
    out.message = `${out.commitsSince} new commit(s) since the last scan. Ask your coding AI to run keepup-recheck.`;
  } else if (out.currentHead && out.scannedHead && out.currentHead !== out.scannedHead) {
    out.state = 'stale';
    out.message = 'The project HEAD changed since the last scan. Ask your coding AI to run keepup-recheck.';
  } else if (course && out.courseMatchesInventory === false) {
    out.state = 'course-outdated';
    out.message = 'The inventory is newer than the course. Ask your coding AI to run keepup-build-course in update mode.';
  } else {
    out.state = 'fresh';
    out.message = 'Up to date with the latest scan.';
  }
  return out;
}

function readProgress(cfg, slug) {
  return readJson(path.join(projectDir(cfg, slug), 'progress.json'), null);
}

function writeProgress(cfg, slug, body) {
  if (!body || typeof body !== 'object' || body.schemaVersion !== 1) {
    throw httpError(400, 'progress must be an object with schemaVersion 1');
  }
  const dir = projectDir(cfg, slug);
  if (!fs.existsSync(dir)) throw httpError(404, 'Unknown project');
  body.updatedAt = new Date().toISOString();
  writeJsonAtomic(path.join(dir, 'progress.json'), body);
  return { ok: true, updatedAt: body.updatedAt };
}

function queueDir(cfg, slug, which) {
  return path.join(projectDir(cfg, slug), 'queue', which);
}

function enqueue(cfg, slug, item) {
  assertId(item.id);
  writeJsonAtomic(path.join(queueDir(cfg, slug, 'pending'), item.id + '.json'), item);
}

function readQueueItem(cfg, slug, id) {
  assertId(id);
  const done = path.join(queueDir(cfg, slug, 'done'), id + '.json');
  if (fs.existsSync(done)) return { state: 'done', ...readJson(done) };
  const pending = path.join(queueDir(cfg, slug, 'pending'), id + '.json');
  if (fs.existsSync(pending)) return { state: 'pending', id };
  throw httpError(404, 'Unknown queue item');
}

function readInventory(cfg, slug) {
  return readJson(path.join(projectDir(cfg, slug), 'inventory.json'), null);
}
function readCourse(cfg, slug) {
  return readJson(path.join(projectDir(cfg, slug), 'course.json'), null);
}

module.exports = {
  listProjects,
  getProjectBundle,
  getStatus,
  readProgress,
  writeProgress,
  enqueue,
  readQueueItem,
  readInventory,
  readCourse,
  writeJsonAtomic,
  projectDir,
  assertId,
  httpError,
};
