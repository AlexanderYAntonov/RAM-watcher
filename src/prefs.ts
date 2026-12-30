import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
  SETTINGS_KEYS,
  THRESHOLD_LIMITS,
  validateThresholdValues,
  type ThresholdValues,
} from './config.ts';

type FieldKey = keyof ThresholdValues;
type FieldKind = 'double' | 'int';

interface FieldSpec {
  key: FieldKey;
  settingsKey: string;
  group: 'memory' | 'psi' | 'behavior';
  title: string;
  subtitle: string;
  kind: FieldKind;
  digits: number;
  min: number;
  max: number;
  step: number;
  page: number;
}

const FIELDS: FieldSpec[] = [
  {
    key: 'warnAvailableGib',
    settingsKey: SETTINGS_KEYS.warnAvailableGib,
    group: 'memory',
    title: 'Предупреждение',
    subtitle: 'Показывать предупреждение, если доступно не больше указанного объёма, ГиБ. По умолчанию: 2,0.',
    kind: 'double',
    digits: THRESHOLD_LIMITS.warnAvailableGib.digits,
    min: THRESHOLD_LIMITS.warnAvailableGib.min,
    max: THRESHOLD_LIMITS.warnAvailableGib.max,
    step: THRESHOLD_LIMITS.warnAvailableGib.step,
    page: 0.5,
  },
  {
    key: 'criticalAvailableGib',
    settingsKey: SETTINGS_KEYS.criticalAvailableGib,
    group: 'memory',
    title: 'Критическое состояние',
    subtitle: 'Показывать критическое предупреждение, если доступно не больше указанного объёма, ГиБ. Должно быть меньше порога предупреждения. По умолчанию: 1,0.',
    kind: 'double',
    digits: THRESHOLD_LIMITS.criticalAvailableGib.digits,
    min: THRESHOLD_LIMITS.criticalAvailableGib.min,
    max: THRESHOLD_LIMITS.criticalAvailableGib.max,
    step: THRESHOLD_LIMITS.criticalAvailableGib.step,
    page: 0.5,
  },
  {
    key: 'warnPsiPercent',
    settingsKey: SETTINGS_KEYS.warnPsiPercent,
    group: 'psi',
    title: 'Предупреждение',
    subtitle: 'Порог some avg10, %. По умолчанию: 10.',
    kind: 'int',
    digits: 0,
    min: THRESHOLD_LIMITS.warnPsiPercent.min,
    max: THRESHOLD_LIMITS.warnPsiPercent.max,
    step: THRESHOLD_LIMITS.warnPsiPercent.step,
    page: 5,
  },
  {
    key: 'criticalPsiPercent',
    settingsKey: SETTINGS_KEYS.criticalPsiPercent,
    group: 'psi',
    title: 'Критическое состояние',
    subtitle: 'Критический порог some avg10, %. Не может быть ниже порога предупреждения. По умолчанию: 30.',
    kind: 'int',
    digits: 0,
    min: THRESHOLD_LIMITS.criticalPsiPercent.min,
    max: THRESHOLD_LIMITS.criticalPsiPercent.max,
    step: THRESHOLD_LIMITS.criticalPsiPercent.step,
    page: 5,
  },
  {
    key: 'psiDurationSeconds',
    settingsKey: SETTINGS_KEYS.psiDurationSeconds,
    group: 'psi',
    title: 'Удержание порога',
    subtitle: 'Сколько секунд подряд порог PSI должен удерживаться. По умолчанию: 3.',
    kind: 'int',
    digits: 0,
    min: THRESHOLD_LIMITS.psiDurationSeconds.min,
    max: THRESHOLD_LIMITS.psiDurationSeconds.max,
    step: THRESHOLD_LIMITS.psiDurationSeconds.step,
    page: 5,
  },
  {
    key: 'repeatIntervalMinutes',
    settingsKey: SETTINGS_KEYS.repeatIntervalMinutes,
    group: 'behavior',
    title: 'Повторный показ',
    subtitle: 'Через сколько минут показать окно снова, если память не восстановилась, мин. По умолчанию: 5.',
    kind: 'int',
    digits: 0,
    min: THRESHOLD_LIMITS.repeatIntervalMinutes.min,
    max: THRESHOLD_LIMITS.repeatIntervalMinutes.max,
    step: THRESHOLD_LIMITS.repeatIntervalMinutes.step,
    page: 1,
  },
];

function getSettingValue(settings: any, spec: FieldSpec): number {
  return spec.kind === 'double'
    ? settings.get_double(spec.settingsKey)
    : settings.get_int(spec.settingsKey);
}

function roundToDigits(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export default class RamWatcherPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window: any): void {
    const settings = this.getSettings();
    const rows = new Map<FieldKey, any>();
    let syncing = false;

    window.set_default_size(620, 720);

    const page = new Adw.PreferencesPage({
      title: 'Пороги',
      icon_name: 'dialog-warning-symbolic',
    });
    window.add(page);

    const groups = new Map<string, any>();
    groups.set('memory', new Adw.PreferencesGroup({
      title: 'Доступная память',
      description: 'Предупреждение появляется, когда доступной памяти остаётся мало. Критический порог должен быть ниже порога предупреждения.',
    }));
    groups.set('psi', new Adw.PreferencesGroup({
      title: 'Давление памяти (PSI)',
      description: 'Среднее давление памяти за 10 секунд (some avg10). Порог срабатывает, только если значение удерживается заданное время. Критический порог не может быть ниже порога предупреждения.',
    }));
    groups.set('behavior', new Adw.PreferencesGroup({
      title: 'Поведение',
      description: 'Что происходит после того, как окно предупреждения закрыли.',
    }));

    for (const group of groups.values())
      page.add(group);

    const readCurrentValues = (): ThresholdValues => {
      const values: ThresholdValues = {
        warnAvailableGib: 0,
        criticalAvailableGib: 0,
        warnPsiPercent: 0,
        criticalPsiPercent: 0,
        psiDurationSeconds: 0,
        repeatIntervalMinutes: 0,
      };

      for (const spec of FIELDS) {
        const row = rows.get(spec.key);
        if (!row)
          continue;
        values[spec.key] = roundToDigits(row.get_value(), spec.digits);
      }

      return values;
    };

    const setRowValue = (row: any, value: number): void => {
      syncing = true;
      row.set_value(value);
      syncing = false;
    };

    for (const spec of FIELDS) {
      const initial = getSettingValue(settings, spec);
      const adjustment = new Gtk.Adjustment({
        lower: spec.min,
        upper: spec.max,
        step_increment: spec.step,
        page_increment: spec.page,
        value: initial,
      });

      const row = new Adw.SpinRow({
        title: spec.title,
        subtitle: spec.subtitle,
        adjustment,
        digits: spec.digits,
        numeric: true,
      });
      row.set_value(initial);
      rows.set(spec.key, row);

      row.connect('notify::value', () => {
        if (syncing)
          return;

        const values = readCurrentValues();
        const error = validateThresholdValues(values);
        if (error) {
          window.add_toast(new Adw.Toast({ title: error, timeout: 4 }));
          setRowValue(row, getSettingValue(settings, spec));
          return;
        }

        if (spec.kind === 'double')
          settings.set_double(spec.settingsKey, values[spec.key]);
        else
          settings.set_int(spec.settingsKey, values[spec.key]);
      });

      groups.get(spec.group).add(row);
    }

    const resetRow = new Adw.ActionRow({
      title: 'Сбросить пороги',
      subtitle: 'Вернуть значения по умолчанию',
      activatable: false,
    });
    const resetButton = new Gtk.Button({
      label: 'Сбросить',
      valign: Gtk.Align.CENTER,
    });
    resetButton.connect('clicked', () => {
      for (const spec of FIELDS)
        settings.reset(spec.settingsKey);
      // Rows whose value already matched the default receive no changed signal.
      for (const spec of FIELDS) {
        const value = getSettingValue(settings, spec);
        const row = rows.get(spec.key);
        if (row && Math.abs(row.get_value() - value) > 1e-9)
          setRowValue(row, value);
      }
      window.add_toast(new Adw.Toast({ title: 'Пороги сброшены к значениям по умолчанию', timeout: 3 }));
    });
    resetRow.add_suffix(resetButton);
    groups.get('behavior').add(resetRow);

    const handlerIds: number[] = [];
    for (const spec of FIELDS) {
      const id = settings.connect(`changed::${spec.settingsKey}`, () => {
        const value = getSettingValue(settings, spec);
        const row = rows.get(spec.key);
        if (row && Math.abs(row.get_value() - value) > 1e-9)
          setRowValue(row, value);
      });
      handlerIds.push(id);
    }

    window.connect('close-request', () => {
      for (const id of handlerIds)
        settings.disconnect(id);
      return false;
    });
  }
}
