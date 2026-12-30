#!/usr/bin/env bash
# System-level setup: 8 GiB swapfile + earlyoom instead of systemd-oomd.
# Run with sudo:  sudo bash scripts/setup-system.sh
set -euo pipefail

SWAPFILE="/swapfile"
SWAP_SIZE_GB=8
SWAP_SIZE_BYTES=$((SWAP_SIZE_GB * 1024 * 1024 * 1024))
INSTALL_BUILD_TOOLS="${INSTALL_BUILD_TOOLS:-0}"

if [[ "${1:-}" == "--help" ]]; then
  cat <<'EOF'
Использование: sudo bash scripts/setup-system.sh

Что делает скрипт:
  1. Увеличивает /swapfile до 8 ГиБ (запись /swapfile в /etc/fstab сохраняется).
  2. Отключает и маскирует systemd-oomd.
  3. Устанавливает и настраивает earlyoom.

Node.js и npm по умолчанию не устанавливаются (они нужны только для
сборки и тестов, а не для работы расширения). Чтобы установить их
системно через apt, задайте INSTALL_BUILD_TOOLS=1:
  sudo env INSTALL_BUILD_TOOLS=1 bash scripts/setup-system.sh

Скрипт можно запускать повторно.
EOF
  exit 0
fi

if [[ ${EUID} -ne 0 ]]; then
  echo "Запустите скрипт через sudo: sudo bash \"$0\"" >&2
  exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemd не найден; скрипт рассчитан на Ubuntu с systemd." >&2
  exit 1
fi

log() {
  printf '\n==> %s\n' "$*"
}

# ---------------------------------------------------------------------------
# Packages
# ---------------------------------------------------------------------------
log "Установка пакетов"
PACKAGES=(earlyoom)
if [[ "$INSTALL_BUILD_TOOLS" == "1" ]]; then
  PACKAGES+=(nodejs npm)
fi

missing=()
for pkg in "${PACKAGES[@]}"; do
  if ! dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed"; then
    missing+=("$pkg")
  fi
done

if (( ${#missing[@]} > 0 )); then
  echo "Будут установлены: ${missing[*]}"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"
else
  echo "Все нужные пакеты уже установлены."
fi

# ---------------------------------------------------------------------------
# Swapfile: replace the existing 2 GiB /swapfile with an 8 GiB one.
# ---------------------------------------------------------------------------
log "Проверка swap (${SWAPFILE} -> ${SWAP_SIZE_GB} ГиБ)"

current_size=0
if [[ -f "$SWAPFILE" ]]; then
  current_size=$(stat -c %s "$SWAPFILE")
fi

is_active=0
swap_used_bytes=0
if swapon --show=NAME --noheadings 2>/dev/null | awk '{print $1}' | grep -Fxq "$SWAPFILE"; then
  is_active=1
  swap_used_bytes=$(swapon --show=NAME,USED --bytes --noheadings 2>/dev/null | awk -v f="$SWAPFILE" '$1 == f {print $2; exit}')
  swap_used_bytes=${swap_used_bytes:-0}
fi

if [[ "$is_active" == "1" && "$current_size" == "$SWAP_SIZE_BYTES" ]]; then
  echo "Swap уже имеет нужный размер (${SWAP_SIZE_GB} ГиБ) и активен."
else
  if [[ "$is_active" == "1" ]]; then
    mem_available_kb=$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)
    swap_used_kb=$(( (swap_used_bytes + 1023) / 1024 ))
    reserve_kb=$((1024 * 1024)) # keep at least 1 GiB free in RAM after swapoff

    if (( swap_used_kb + reserve_kb > mem_available_kb )); then
      echo "Недостаточно свободной памяти, чтобы безопасно выполнить swapoff ${SWAPFILE}." >&2
      echo "  Занято в swap: $((swap_used_kb / 1024)) МиБ, доступно RAM: $((mem_available_kb / 1024)) МиБ." >&2
      echo "  Освободите память или закройте тяжёлые приложения и запустите скрипт снова." >&2
      exit 1
    fi

    echo "Отключаю текущий swap (занято $((swap_used_kb / 1024)) МиБ, доступно RAM $((mem_available_kb / 1024)) МиБ)..."
    swapoff "$SWAPFILE"
  fi

  rm -f "$SWAPFILE"
  echo "Создаю ${SWAPFILE} размером ${SWAP_SIZE_GB} ГиБ..."
  if ! fallocate -l "${SWAP_SIZE_GB}G" "$SWAPFILE" 2>/dev/null; then
    dd if=/dev/zero of="$SWAPFILE" bs=1M count=$((SWAP_SIZE_GB * 1024)) status=none
  fi
  chmod 600 "$SWAPFILE"
  mkswap "$SWAPFILE" >/dev/null
  swapon "$SWAPFILE"
fi

if ! grep -Eq '^[[:space:]]*/swapfile[[:space:]]+none[[:space:]]+swap[[:space:]]' /etc/fstab; then
  printf '\n/swapfile                                 none            swap    sw              0       0\n' >> /etc/fstab
  echo "Добавлена запись /swapfile в /etc/fstab."
fi

swapon --show

# ---------------------------------------------------------------------------
# systemd-oomd must not race with earlyoom.
# ---------------------------------------------------------------------------
log "Отключение systemd-oomd"
systemctl disable --now systemd-oomd.service systemd-oomd.socket >/dev/null 2>&1 || true
systemctl mask systemd-oomd.service systemd-oomd.socket >/dev/null 2>&1 || true
echo "systemd-oomd: $(systemctl is-enabled systemd-oomd.service 2>&1 || true), $(systemctl is-active systemd-oomd.service 2>&1 || true)"

# ---------------------------------------------------------------------------
# earlyoom configuration.
# ---------------------------------------------------------------------------
log "Настройка earlyoom"
cat > /etc/default/earlyoom <<'EOF'
# Managed by the RAM watcher setup script.
# SIGTERM when both available RAM and free swap drop below 10%;
# SIGKILL when both drop below 5%.
# --avoid protects the desktop/session; --prefer targets heavy apps first.
EARLYOOM_ARGS="-m 10,5 -s 10,5 -r 60 -p --ignore-root-user --avoid '(^|/)(systemd|systemd-oomd|gnome-shell|gnome-session|Xwayland|Xorg|sshd|earlyoom)$' --prefer '(^|/)(codium|code|chrome|chromium|firefox|vkworkspace|electron)$'"
EOF

systemctl enable earlyoom.service >/dev/null 2>&1 || true
systemctl restart earlyoom.service
sleep 1

if ! systemctl is-active --quiet earlyoom.service; then
  echo "earlyoom не запустился. Последние строки журнала:" >&2
  journalctl -u earlyoom.service -n 20 --no-pager >&2 || true
  exit 1
fi

echo "earlyoom активен."

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
log "Готово"
free -h
echo
echo "earlyoom:      $(systemctl is-active earlyoom.service) / $(systemctl is-enabled earlyoom.service)"
echo "systemd-oomd:  $(systemctl is-active systemd-oomd.service 2>&1 || true) / $(systemctl is-enabled systemd-oomd.service 2>&1 || true)"
echo "Журнал earlyoom: journalctl -u earlyoom.service -n 50 --no-pager"
if [[ "$INSTALL_BUILD_TOOLS" == "1" ]]; then
  echo "Node.js: $(node --version 2>/dev/null || echo 'не найден')"
fi
