import { promises as fs, type Stats } from 'node:fs';
import * as path from 'node:path';
import { classifyFile, isTemporaryDownload, stripTemporarySuffix } from './classify';
import { TEMP_DOWNLOAD_SUFFIXES } from './config';
import { ensureDir, moveFile } from './fsUtils';
import { Logger } from './logger';

export interface OrganizerOptions {
  stabilityMs: number;
}

interface PendingFile {
  stats?: Stats;
  timer?: ReturnType<typeof setTimeout>;
}

export class Organizer {
  private readonly pending = new Map<string, PendingFile>();

  constructor(
    private readonly rootDir: string,
    private readonly logger: Logger,
    private readonly options: OrganizerOptions,
  ) {}

  handleFile(event: 'add' | 'change' | 'unlink', fileName: string, stats?: Stats): void {
    this.cancel(fileName);
    if (event === 'unlink') {
      const finalName = stripTemporarySuffix(fileName);
      if (finalName) this.handleFile('change', finalName);
      return;
    }

    if (fileName.startsWith('.') || isTemporaryDownload(fileName)) {
      if (event === 'add') {
        const reason = fileName.startsWith('.') ? 'hidden file' : 'temporary download';
        void this.logger.skipped(fileName, reason);
      }
      return;
    }

    if (stats && !stats.isFile()) {
      if (event === 'add') void this.logger.skipped(fileName, 'not a regular file');
      return;
    }

    this.schedule(fileName, stats);
  }

  close(): void {
    for (const file of this.pending.values()) {
      clearTimeout(file.timer);
    }
    this.pending.clear();
  }

  private cancel(fileName: string): void {
    const file = this.pending.get(fileName);
    if (file) {
      clearTimeout(file.timer);
      this.pending.delete(fileName);
    }
  }

  private schedule(fileName: string, stats?: Stats): void {
    const file: PendingFile = { stats };
    this.pending.set(fileName, file);

    const check = () => void this.checkFile(fileName, file);
    if (stats) {
      file.timer = setTimeout(check, this.options.stabilityMs);
    } else {
      check();
    }
  }

  private async hasPendingDownload(fileName: string): Promise<boolean> {
    for (const suffix of TEMP_DOWNLOAD_SUFFIXES) {
      try {
        await fs.lstat(path.join(this.rootDir, fileName + suffix));
        return true;
      } catch {
      }
    }
    return false;
  }

  private async checkFile(fileName: string, file: PendingFile): Promise<void> {
    const fullPath = path.join(this.rootDir, fileName);
    // A newer event can supersede this check while filesystem operations are in flight.
    const isCurrent = () => this.pending.get(fileName) === file;

    try {
      const current = await fs.lstat(fullPath);
      if (!isCurrent() || !current.isFile()) return;

      const previous = file.stats;
      if (!previous || previous.size !== current.size || previous.mtimeMs !== current.mtimeMs) {
        this.schedule(fileName, current);
        return;
      }

      const downloading = await this.hasPendingDownload(fileName);
      if (!isCurrent()) return;
      if (downloading) {
        await this.logger.skipped(fileName, 'download in progress');
        return;
      }

      const { folder } = classifyFile(fileName);
      const destDir = path.join(this.rootDir, folder);
      await ensureDir(destDir);
      if (!isCurrent()) return;

      const destPath = await moveFile(fullPath, path.join(destDir, fileName));
      await this.logger.moved(fileName, path.relative(this.rootDir, destPath));
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return;
      const message = err instanceof Error ? err.message : String(err);
      await this.logger.error(`cannot move ${fileName}: ${message}`);
    } finally {
      if (isCurrent()) this.pending.delete(fileName);
    }
  }
}