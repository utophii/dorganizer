import { promises as fs, constants as fsConstants } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { splitForUniqueSuffix } from './classify';

export class AccessError extends Error {}

export function expandHome(inputPath: string): string {
  if (inputPath === '~') {
    return os.homedir();
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export async function ensureAccessibleDirectory(dirPath: string): Promise<void> {
  let stat;
  try {
    stat = await fs.stat(dirPath);
  } catch {
    throw new AccessError(`Folder not found: ${dirPath}`);
  }

  if (!stat.isDirectory()) {
    throw new AccessError(`Path is not a folder: ${dirPath}`);
  }

  try {
    await fs.access(dirPath, fsConstants.R_OK | fsConstants.W_OK);
  } catch {
    throw new AccessError(`Insufficient read/write permissions for folder: ${dirPath}`);
  }
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function moveFile(source: string, destination: string): Promise<string> {
  const destDir = path.dirname(destination);
  const { base, suffix } = splitForUniqueSuffix(path.basename(destination));
  let candidate = destination;
  let counter = 0;
  let useCopy = false;

  while (true) {
    try {
      if (useCopy) {
        await fs.copyFile(source, candidate, fsConstants.COPYFILE_EXCL);
      } else {
        await fs.link(source, candidate);
      }
      break;
    } catch (err) {
      const code = err instanceof Error && 'code' in err ? err.code : undefined;
      if (code === 'EXDEV' && !useCopy) {
        useCopy = true;
      } else if (code === 'EEXIST') {
        counter += 1;
        candidate = path.join(destDir, `${base} (${counter})${suffix}`);
      } else {
        throw err;
      }
    }
  }

  await fs.unlink(source);
  return candidate;
}