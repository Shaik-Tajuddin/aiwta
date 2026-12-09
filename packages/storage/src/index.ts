import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export function findProjectRoot(start = process.cwd()): string {
  let current = path.resolve(start);
  while (true) {
    if (current === path.dirname(current)) return path.resolve(start);
    try {
      require('node:fs').accessSync(path.join(current, 'pnpm-workspace.yaml'));
      return current;
    } catch {
      current = path.dirname(current);
    }
  }
}

export function localRoot(): string {
  const workspaceRoot = findProjectRoot();
  return process.env.LOCAL_DATA_ROOT
    ? path.resolve(workspaceRoot, process.env.LOCAL_DATA_ROOT)
    : path.join(workspaceRoot, '.local');
}

export function resolveInside(root: string, relative: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`))
    throw new Error('Unsafe path: artifact path escapes its storage root.');
  return resolved;
}

export async function ensureLocalDirectories(root = localRoot()): Promise<void> {
  // 0777 so Docker Desktop bind mounts stay writable by container pwuser (uid 999)
  // when the host process that created the dir maps to a different uid.
  const dirs = ['artifacts', 'projects', 'private'].map((name) => path.join(root, name));
  await Promise.all(dirs.map((dir) => fs.mkdir(dir, { recursive: true, mode: 0o777 })));
  await Promise.all(
    dirs.map(async (dir) => {
      try {
        await fs.chmod(dir, 0o777);
      } catch {
        // Windows host paths and some bind mounts ignore chmod; startup script applies ACLs.
      }
    }),
  );
}

export async function writeArtifact(
  scanId: string,
  kind: string,
  extension: string,
  data: Buffer | string,
): Promise<{ id: string; storageKey: string; sha256: string; absolutePath: string }> {
  if (
    !/^[a-zA-Z0-9_-]+$/.test(scanId) ||
    !/^[a-zA-Z0-9_-]+$/.test(kind) ||
    !/^\.[a-z0-9]{1,8}$/i.test(extension)
  )
    throw new Error('Invalid artifact path component.');
  const id = randomUUID();
  const root = path.join(localRoot(), 'artifacts');
  const relative = path.join(scanId, `${id}-${kind}${extension}`);
  const absolutePath = resolveInside(root, relative);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, data);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  return {
    id,
    storageKey: path.join(scanId, `${id}-${kind}${extension}`).replaceAll(path.sep, '/'),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    absolutePath,
  };
}

export function artifactPath(storageKey: string): string {
  return resolveInside(path.join(localRoot(), 'artifacts'), storageKey);
}

export function projectPath(projectId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) throw new Error('Invalid project id.');
  return resolveInside(path.join(localRoot(), 'projects'), projectId);
}

export async function removeScanFiles(scanId: string, projectIds: string[] = []): Promise<void> {
  if (!/^[a-zA-Z0-9_-]+$/.test(scanId)) throw new Error('Invalid scan id.');
  const artifactDir = resolveInside(path.join(localRoot(), 'artifacts'), scanId);
  await fs.rm(artifactDir, { recursive: true, force: true });
  for (const projectId of projectIds) {
    if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) continue;
    await fs.rm(projectPath(projectId), { recursive: true, force: true });
  }
}
