import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { DELIVERABLES_FILE } from './project';

/** A director score describes the reviewed set. Never roll back just its hero. */
export async function reviewSnapshot(project: string, directories: string[]) {
  const root = await realpath(project);
  const files = [...new Set(directories)].map(dir => join(dir, 'index.html'));
  const manifest = join(project, DELIVERABLES_FILE);
  const declared = await readFile(manifest, 'utf8').catch(() => null);
  if (declared !== null) files.push(manifest);
  const paths = await Promise.all(files.map(file => realpath(file).catch(() => null)));
  if (!paths.every(path => path?.startsWith(root + sep))) return null;
  const contents = await Promise.all(files.map(file => readFile(file, 'utf8').catch(() => null)));
  if (contents.includes(null)) return null;
  return async () => {
    // A rewrite may have removed a variant or replaced a path with a symlink.
    const now = await Promise.all(files.map(file => realpath(file).catch(() => null)));
    if (now.some((path, i) => path !== paths[i])) return false;
    if (declared === null && await realpath(manifest).catch(() => null)) return false;
    for (const [i, file] of files.entries()) {
      if (await readFile(file, 'utf8') !== contents[i]) await writeFile(file, contents[i]!);
    }
    return true;
  };
}
