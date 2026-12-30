import GLib from 'gi://GLib';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { readThresholds } from './config.ts';
import type { MonitorUpdate, Sample } from './monitor.ts';
import { MemoryMonitor } from './monitor.ts';
import { WarningOverlay, type WarningView } from './overlay.ts';
import {
  launchSystemMonitor,
  nowMs,
  readSample,
  readTopProcesses,
} from './procfs.ts';

const POLL_INTERVAL_MS = 1000;

export default class RamWatcherExtension extends Extension {
  private _settings: any = null;
  private _monitor: MemoryMonitor | null = null;
  private _overlay: WarningOverlay | null = null;
  private _timerId = 0;
  private _settingsChangedId = 0;

  enable(): void {
    this._settings = this.getSettings();
    this._monitor = new MemoryMonitor(readThresholds(this._settings));
    this._overlay = new WarningOverlay({
      onDismiss: () => this._dismissWarning(),
      onOpenMonitor: () => this._openSystemMonitor(),
    });

    this._settingsChangedId = this._settings.connect('changed', () => {
      if (this._settings && this._monitor)
        this._monitor.setThresholds(readThresholds(this._settings));
    });

    this._timerId = GLib.timeout_add(
      GLib.PRIORITY_DEFAULT,
      POLL_INTERVAL_MS,
      () => {
        this._tick();
        return GLib.SOURCE_CONTINUE;
      },
    );
  }

  disable(): void {
    if (this._settingsChangedId !== 0 && this._settings) {
      this._settings.disconnect(this._settingsChangedId);
      this._settingsChangedId = 0;
    }

    if (this._timerId !== 0) {
      GLib.source_remove(this._timerId);
      this._timerId = 0;
    }

    this._overlay?.destroy();
    this._overlay = null;
    this._monitor = null;
    this._settings = null;
  }

  private _dismissWarning(): void {
    this._monitor?.dismiss(nowMs());
    this._overlay?.hide();
  }

  private _openSystemMonitor(): void {
    this._dismissWarning();
    launchSystemMonitor();
  }

  private _tick(): void {
    const monitor = this._monitor;
    const overlay = this._overlay;
    if (!monitor || !overlay)
      return;

    try {
      const sample = readSample(nowMs());
      const update = monitor.update(sample);
      this._applyUpdate(update, sample, overlay);
    } catch (error) {
      console.error(`[ram-watcher] Ошибка при проверке памяти: ${error}`);
    }
  }

  private _applyUpdate(
    update: MonitorUpdate,
    sample: Sample,
    overlay: WarningOverlay,
  ): void {
    if (update.action === 'hide') {
      overlay.hide();
      console.log(`[ram-watcher] Память восстановилась: ${update.previousLevel} -> ok`);
      return;
    }

    if (update.action !== 'show' && update.action !== 'update')
      return;

    if (update.level === 'ok')
      return;

    const view: WarningView = {
      level: update.level,
      totalBytes: sample.totalBytes,
      availableBytes: sample.availableBytes,
      psiSomeAvg10: sample.psiSomeAvg10,
      processes: readTopProcesses(5),
    };

    overlay.show(view);

    if (update.action === 'show') {
      console.log(
        `[ram-watcher] ${update.previousLevel} -> ${update.level}: ` +
        `доступно ${Math.round(sample.availableBytes / (1024 * 1024))} МиБ, ` +
        `PSI ${sample.psiSomeAvg10}%`,
      );
    }
  }
}
