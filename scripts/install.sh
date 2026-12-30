#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UUID="ram-watcher@local"
BUILD_DIR="$ROOT/dist/$UUID"
EXT_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions"
EXT_DIR="$EXT_ROOT/$UUID"

if [[ ! -f "$BUILD_DIR/extension.js" || ! -f "$BUILD_DIR/schemas/gschemas.compiled" ]]; then
  echo "Сборка не найдена. Сначала выполните: npm run build" >&2
  exit 1
fi

mkdir -p "$EXT_ROOT"
rm -rf "$EXT_DIR"
cp -a "$BUILD_DIR" "$EXT_DIR"

echo "Расширение установлено в $EXT_DIR"

# If the running Shell has not scanned the new extension yet, gnome-extensions
# enable fails. In that case add the UUID to enabled-extensions directly so the
# extension is active right after the next login.
enable_for_next_login() {
  if command -v gjs >/dev/null 2>&1; then
    if gjs -c '
      const Gio = imports.gi.Gio;
      const uuid = ARGV[0];
      const settings = new Gio.Settings({schema_id: "org.gnome.shell"});
      const enabled = settings.get_strv("enabled-extensions");
      if (!enabled.includes(uuid)) {
        enabled.push(uuid);
        settings.set_strv("enabled-extensions", enabled);
      }
    ' "$UUID" >/dev/null 2>&1; then
      return 0
    fi
  fi

  if command -v python3 >/dev/null 2>&1 && command -v gsettings >/dev/null 2>&1; then
    local current updated
    current="$(gsettings get org.gnome.shell enabled-extensions)"
    updated="$(CURRENT="$current" UUID="$UUID" python3 - <<'PY'
import ast
import os

items = ast.literal_eval(os.environ["CURRENT"])
uuid = os.environ["UUID"]
if uuid not in items:
    items.append(uuid)
print("[" + ", ".join(repr(item) for item in items) + "]")
PY
)"
    gsettings set org.gnome.shell enabled-extensions "$updated"
    return 0
  fi

  return 1
}

if command -v gnome-extensions >/dev/null 2>&1 && gnome-extensions enable "$UUID" >/dev/null 2>&1; then
  echo "Расширение включено."
  if command -v gnome-extensions >/dev/null 2>&1 && gnome-extensions info "$UUID" 2>/dev/null | grep -q 'ACTIVE'; then
    echo "Расширение уже активно."
  else
    echo "Если расширение ещё не активно, один раз выйдите из сеанса и войдите снова."
  fi
elif enable_for_next_login; then
  echo "Расширение включено и загрузится автоматически после перезахода в сеанс GNOME."
  echo "На Wayland перезаход нужен один раз: выйдите из сеанса и войдите снова."
  echo "После входа проверьте: gnome-extensions info $UUID"
else
  echo
  echo "Не удалось включить расширение автоматически."
  echo "После перезахода в сеанс выполните: gnome-extensions enable $UUID"
fi

echo
echo "Настройки порогов:"
echo "  gnome-extensions prefs $UUID"
