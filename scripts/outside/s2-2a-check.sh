#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="$ROOT/apps/desktop/release/linux-unpacked/second-brain"
WORK="$(mktemp -d)"
PROFILE="$WORK/config/second-brain"
LOG="$WORK/app.log"
PID=""
OPEN_COUNT=0
OWN_GROUPS=()

cleanup() {
  local status=$?
  local group
  for group in "${OWN_GROUPS[@]}"; do
    kill -TERM -- "-$group" 2>/dev/null || true
    for _ in {1..40}; do
      kill -0 -- "-$group" 2>/dev/null || break
      sleep 0.25
    done
    kill -KILL -- "-$group" 2>/dev/null || true
  done
  if (( status != 0 )) && [[ -f "$LOG" ]]; then
    echo "Журнал неудачного запуска:" >&2
    cat "$LOG" >&2
  fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ ! -x "$BIN" ]]; then
  echo "Сначала выполните npm run package:linux в корне репозитория: $BIN" >&2
  exit 1
fi

mkdir -p "$WORK/home" "$WORK/config" "$WORK/cache"
echo "Профиль изолирован: $PROFILE"
echo "Временный HOME применяется только к запущенному приложению. basic_text не обращается к keyring."

launch() {
  local expected=$((OPEN_COUNT + 1))
  setsid env HOME="$WORK/home" XDG_CONFIG_HOME="$WORK/config" XDG_CACHE_HOME="$WORK/cache" \
    "$BIN" --password-store=basic_text >>"$LOG" 2>&1 &
  PID=$!
  OWN_GROUPS+=("$PID")
  for _ in {1..120}; do
    OPEN_COUNT="$(grep -c 'database: opened v2' "$LOG" || true)"
    if (( OPEN_COUNT >= expected )); then return 0; fi
    if ! kill -0 "$PID" 2>/dev/null; then
      echo "Приложение завершилось до открытия базы." >&2
      return 1
    fi
    sleep 0.25
  done
  echo "Не дождался database: opened v2." >&2
  return 1
}

launch
DB="$PROFILE/data/second-brain.db"
if [[ ! -f "$DB" || "$(stat -c %a "$PROFILE/data")" != 700 ]]; then
  echo "База отсутствует или права каталога data не равны 700: $PROFILE/data" >&2
  exit 1
fi
echo "База создана, каталог data имеет права 700."
echo "В приложении откройте «Настройки», раздел «Модель», задайте адрес https://api.example.invalid/v1 и модель test-model, затем сохраните. Ключ не вводите."
read -r -p "Когда сохранили настройки, нажмите Enter. " _ || true
echo "Закройте приложение целиком через Ctrl+Q."
wait "$PID" || true
FIRST_PID=$PID
PID=""
for _ in {1..40}; do
  kill -0 -- "-$FIRST_PID" 2>/dev/null || break
  sleep 0.25
done
if kill -0 -- "-$FIRST_PID" 2>/dev/null; then
  echo "Процессы первого запуска ещё работают." >&2
  exit 1
fi
OWN_GROUPS=()

launch
echo "Второй запуск открыл ту же базу без миграции. Откройте «Настройки», раздел «Модель», и проверьте адрес и модель."
read -r -p "Видите оба сохранённых значения? [да/нет] " answer || answer=""
if [[ ! "$answer" =~ ^(да|Да|ДА|д|Д|y|Y|yes|Yes)$ ]]; then
  echo "Проверка сохранения не подтверждена. Журнал: $LOG" >&2
  exit 1
fi
echo "S2-2a: проверка сохранения завершена."
