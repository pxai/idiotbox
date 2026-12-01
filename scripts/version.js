/**
 * The version a build ships as.
 *
 * The Chrome Web Store refuses any upload whose version is not higher than
 * the one it already has, and bumping a number by hand on every change is a
 * step that gets forgotten. So the last number is counted, not typed:
 *
 *   major.minor  from package.json — raised by hand, for a release worth naming
 *   patch        the number of commits on the first-parent line of HEAD
 *
 * On master, first-parent means one per merged pull request, so every merge
 * ships a version one higher than the last. Reproducible: the same commit
 * always builds the same version, locally or in CI — as long as the clone
 * has the history (CI checks out with `fetch-depth: 0` for this).
 */
import { execFileSync } from 'node:child_process';

/** Pure. `0.3.0` + 34 commits → `0.3.34`. */
export function releaseVersion(base, count) {
  const match = /^(\d+)\.(\d+)(?:\.\d+)?$/.exec(String(base ?? '').trim());
  if (!match) throw new Error(`package.json version must be major.minor[.patch], got "${base}"`);
  if (!Number.isInteger(count) || count < 0) return `${match[1]}.${match[2]}.0`;
  // Chrome allows each part up to 65535.
  return `${match[1]}.${match[2]}.${Math.min(count, 65535)}`;
}

/** Commits on HEAD's first-parent line, or null outside a git checkout. */
export function firstParentCount(cwd) {
  try {
    const out = execFileSync('git', ['rev-list', '--count', '--first-parent', 'HEAD'], {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const count = Number.parseInt(String(out).trim(), 10);
    if (!Number.isInteger(count)) return null;

    // A shallow clone counts only what it fetched, and would ship a version
    // lower than one already published. Better to refuse than to guess.
    const shallow = String(
      execFileSync('git', ['rev-parse', '--is-shallow-repository'], {
        cwd,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    ).trim();
    if (shallow === 'true') {
      throw new Error('shallow clone: fetch the full history (fetch-depth: 0) to number this build');
    }
    return count;
  } catch (error) {
    if (/shallow clone/.test(error.message)) throw error;
    return null;
  }
}
