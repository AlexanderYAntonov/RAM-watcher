import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { ModalDialog } from 'resource:///org/gnome/shell/ui/modalDialog.js';

import { availablePercent, formatBytes, formatPercent } from './format.ts';
import type { AlertLevel } from './monitor.ts';
import type { ProcessGroup } from './parsers.ts';

export interface WarningView {
  level: AlertLevel;
  totalBytes: number;
  availableBytes: number;
  psiSomeAvg10: number;
  processes: ProcessGroup[];
}

export interface WarningOverlayCallbacks {
  onDismiss: () => void;
  onOpenMonitor: () => void;
}

/**
 * Shell-level modal warning. ModalDialog lives in layoutManager.modalDialogGroup,
 * which is above the window group, so the warning is visible over fullscreen apps.
 */
export class WarningOverlay {
  #dialog: any = null;
  #callbacks: WarningOverlayCallbacks;

  constructor(callbacks: WarningOverlayCallbacks) {
    this.#callbacks = callbacks;
  }

  show(view: WarningView): void {
    if (this.#dialog) {
      this.#render(view);
      return;
    }

    const dialog = new ModalDialog({ styleClass: 'ram-watcher-dialog' });

    dialog.setButtons([
      {
        label: 'Понятно',
        action: () => this.#callbacks.onDismiss(),
        key: Clutter.KEY_Escape,
      },
      {
        label: 'Открыть монитор',
        action: () => this.#callbacks.onOpenMonitor(),
      },
    ]);

    dialog.connect('closed', () => {
      if (this.#dialog === dialog)
        this.#dialog = null;
    });

    this.#dialog = dialog;
    this.#render(view);

    if (!dialog.open()) {
      console.warn('[ram-watcher] Не удалось открыть модальное окно');
      this.#dialog = null;
      try {
        dialog.destroy();
      } catch {
        // The dialog may already be partially disposed.
      }
    }
  }

  hide(): void {
    const dialog = this.#dialog;
    this.#dialog = null;
    if (!dialog)
      return;

    try {
      dialog.close();
    } catch (error) {
      console.warn(`[ram-watcher] Ошибка при закрытии окна: ${error}`);
    }
  }

  destroy(): void {
    this.hide();
  }

  #render(view: WarningView): void {
    const dialog = this.#dialog;
    if (!dialog)
      return;

    const content = dialog.contentLayout;
    content.destroy_all_children();
    content.add_child(this.#buildContent(view));
  }

  #buildContent(view: WarningView): any {
    const critical = view.level === 'critical';

    const box = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      style_class: 'ram-watcher-content',
      x_expand: true,
    });

    const header = new St.BoxLayout({
      orientation: Clutter.Orientation.HORIZONTAL,
      style_class: 'ram-watcher-header',
      x_expand: true,
    });

    header.add_child(new St.Icon({
      icon_name: critical ? 'dialog-error-symbolic' : 'dialog-warning-symbolic',
      icon_size: 48,
      style_class: 'ram-watcher-icon',
      y_align: Clutter.ActorAlign.CENTER,
    }));

    const heading = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      style_class: 'ram-watcher-heading',
      x_expand: true,
      y_align: Clutter.ActorAlign.CENTER,
    });

    heading.add_child(new St.Label({
      text: critical ? 'КРИТИЧНО' : 'ВНИМАНИЕ',
      style_class: `ram-watcher-badge ${critical ? 'ram-watcher-badge-critical' : 'ram-watcher-badge-warning'}`,
      x_align: Clutter.ActorAlign.START,
    }));

    const title = new St.Label({
      text: critical ? 'Критически мало памяти' : 'Заканчивается оперативная память',
      style_class: 'ram-watcher-title',
    });
    title.clutter_text.line_wrap = true;
    heading.add_child(title);

    const subtitle = new St.Label({
      text: critical
        ? 'Система может зависнуть. Закройте лишние программы или вкладки.'
        : 'Освободите память заранее, чтобы система не зависла.',
      style_class: 'ram-watcher-subtitle',
      opacity: 210,
    });
    subtitle.clutter_text.line_wrap = true;
    heading.add_child(subtitle);

    header.add_child(heading);
    box.add_child(header);

    const metrics = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      style_class: 'ram-watcher-metrics',
      x_expand: true,
    });
    metrics.add_child(this.#metricRow(
      'Доступно памяти',
      `${formatBytes(view.availableBytes)} из ${formatBytes(view.totalBytes)} (${availablePercent(view.availableBytes, view.totalBytes)}%)`,
    ));
    metrics.add_child(this.#metricRow(
      'Давление памяти (PSI)',
      formatPercent(view.psiSomeAvg10),
    ));
    box.add_child(metrics);

    if (view.processes.length > 0) {
      box.add_child(new St.Label({
        text: 'Больше всего памяти занимают',
        style_class: 'ram-watcher-section-title',
        opacity: 210,
      }));

      const processes = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        style_class: 'ram-watcher-processes',
        x_expand: true,
      });

      for (const process of view.processes)
        processes.add_child(this.#processRow(process));

      box.add_child(processes);
    }

    const footer = new St.Label({
      text: 'Окно исчезнет автоматически, когда памяти станет достаточно.',
      style_class: 'ram-watcher-footer',
      opacity: 170,
    });
    footer.clutter_text.line_wrap = true;
    box.add_child(footer);

    return box;
  }

  #metricRow(labelText: string, valueText: string): any {
    const row = new St.BoxLayout({
      orientation: Clutter.Orientation.HORIZONTAL,
      style_class: 'ram-watcher-metric-row',
      x_expand: true,
    });

    row.add_child(new St.Label({
      text: labelText,
      style_class: 'ram-watcher-metric-label',
      x_expand: true,
      y_align: Clutter.ActorAlign.CENTER,
    }));

    row.add_child(new St.Label({
      text: valueText,
      style_class: 'ram-watcher-metric-value',
      x_align: Clutter.ActorAlign.END,
      y_align: Clutter.ActorAlign.CENTER,
    }));

    return row;
  }

  #processRow(process: ProcessGroup): any {
    const row = new St.BoxLayout({
      orientation: Clutter.Orientation.HORIZONTAL,
      style_class: 'ram-watcher-process-row',
      x_expand: true,
    });

    const name = new St.Label({
      text: process.name,
      style_class: 'ram-watcher-process-name',
      x_expand: true,
      y_align: Clutter.ActorAlign.CENTER,
    });
    name.clutter_text.ellipsize = Pango.EllipsizeMode.END;

    const valueText = process.count > 1
      ? `${formatBytes(process.rssBytes)} (${process.count} проц.)`
      : formatBytes(process.rssBytes);

    row.add_child(name);
    row.add_child(new St.Label({
      text: valueText,
      style_class: 'ram-watcher-process-value',
      y_align: Clutter.ActorAlign.CENTER,
    }));

    return row;
  }
}
