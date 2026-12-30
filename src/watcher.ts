import chokidar, { FSWatcher } from 'chokidar';
import * as path from 'node:path';
import { Logger } from './logger';
import { Organizer } from './organizer';

export function createWatcher(
  rootDir: string,
  organizer: Organizer,
  logger: Logger,
): FSWatcher {
  const watcher = chokidar.watch(rootDir, {
    depth: 0,
    ignoreInitial: false,
    alwaysStat: true,
    persistent: true,
    awaitWriteFinish: false,
    // Handle unlinks immediately, including renames from temporary files.
    atomic: false,
  });

  watcher.on('all', (event, filePath, stats) => {
    if (event === 'add' || event === 'change' || event === 'unlink') {
      organizer.handleFile(event, path.basename(filePath), stats);
    }
  });

  watcher.on('error', (err) => {
    const message = err instanceof Error ? err.message : String(err);
    void logger.error(`watcher error: ${message}`);
  });

  return watcher;
}