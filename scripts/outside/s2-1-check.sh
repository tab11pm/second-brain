#!/usr/bin/env bash
# Проверки S2-1 вне песочницы: упакованная сборка Linux в обычном терминале (дизайн §7, пункты 1-7).
# Запуск: scripts/outside/s2-1-check.sh (сборка перед этим: npm run package:linux в корне репозитория).
# Пишет только в свой mktemp -d; запускает только собранный бинарник без --no-sandbox;
# убивает только процессы, которые запустил сам, и их потомков. Настоящий профиль не трогает.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BIN="$ROOT/apps/desktop/release/linux-unpacked/second-brain"
APP="second-brain"
SCHEMA="chrome_libsecret_os_crypt_password_v2"

unset SB_TEST_NO_INSTANCE_LOCK ELECTRON_RUN_AS_NODE

cat <<'EOF'
Проверки упакованного Second Brain (Linux), 7 пунктов.

ВНИМАНИЕ: проверка 3 сохранит в системном хранилище ключей (keyring) пароль шифрования,
который использует приложение: запись Chromium «Safe Storage» для приложения second-brain.
Подсказка по удалению записи будет выведена в конце; скрипт ничего не удаляет.

Приложение запускается с временными HOME и XDG_CONFIG_HOME. Настоящий профиль
(~/.config/second-brain*), ~/.codex и ~/.claude скрипт не читает и не меняет.
EOF

if [[ ! -x "$BIN" ]]; then
  echo "НЕТ СБОРКИ: $BIN. Сначала выполните npm run package:linux в корне репозитория."
  exit 1
fi

WORK="$(mktemp -d)"
export HOME="$WORK/home" XDG_CONFIG_HOME="$WORK/config" XDG_CACHE_HOME="$WORK/cache"
mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
LOG="$WORK/app.log"
PROFILE="$XDG_CONFIG_HOME/$APP"
BIN_REAL="$(realpath "$BIN")"
REG=()
declare -a RES=()
LAST=""

# Учёт процессов. REG: запущенные этим скриптом PID и «осиротевшие» процессы того же бинарника,
# которые видели раньше. Процесс считается нашим, если он сам или его предок есть в REG
# и при этом всё ещё работает именно из нашего бинарника (защита от переиспользования PID).
exe_of() { readlink "/proc/$1/exe" 2>/dev/null || true; }
is_app() { [[ "$(exe_of "$1")" == "$BIN_REAL" ]]; }
in_reg() {
  local p
  for p in ${REG[@]+"${REG[@]}"}; do
    [[ $p == "$1" ]] && return 0
  done
  return 1
}
reg() { in_reg "$1" || REG+=("$1"); }
mine() {
  local -A parent=()
  local pid pp q
  while read -r pid pp; do
    parent[$pid]=$pp
  done < <(ps -eo pid=,ppid=)
  for pid in "${!parent[@]}"; do
    q=$pid
    while [[ -n $q && $q -gt 1 ]]; do
      if in_reg "$q" && is_app "$q"; then
        echo "$pid"
        break
      fi
      q=${parent[$q]:-}
    done
  done
  return 0
}
refresh() {
  local p
  for p in $(mine); do
    if is_app "$p"; then reg "$p"; fi
  done
  return 0
}
find_procs() {
  local p
  for p in $(mine); do
    if grep -qa -- "$1" "/proc/$p/cmdline" 2>/dev/null; then echo "$p"; fi
  done
  return 0
}
main_procs() {
  local p
  for p in $(mine); do
    if ! grep -qa -- "--type=" "/proc/$p/cmdline" 2>/dev/null; then echo "$p"; fi
  done
  return 0
}
alive() { [[ -d /proc/$1 ]] && ! grep -q '^State:[[:space:]]*Z' "/proc/$1/status" 2>/dev/null; }
has_renderer() { [[ -n "$(find_procs "--type=renderer")" ]]; }
nothing_left() { [[ -z "$(mine)" ]]; }
main_gone() { ! alive "$1"; }
wait_until() {
  local t=$1 i
  shift
  for ((i = 0; i < t * 4; i++)); do
    if "$@"; then return 0; fi
    sleep 0.25
  done
  return 1
}
launch() {
  "$BIN" "$@" </dev/null >>"$LOG" 2>&1 &
  LAST=$!
  reg "$LAST"
}
step() { echo; echo "=== Проверка $1: $2"; }
res() {
  RES[$1]=$2
  echo "$2 $1: $3"
}
ask() {
  local a=""
  refresh
  read -r -p "$1 [да/нет]: " a || a=""
  [[ $a =~ ^(да|Да|ДА|д|Д|y|Y|yes|Yes)$ ]]
}
pause() {
  local _=""
  refresh
  read -r -p "$1 " _ || true
}
keyring_hint() {
  if ! command -v secret-tool >/dev/null 2>&1; then
    echo "secret-tool не установлен: запись в keyring проверить нельзя."
    echo "Удалите запись «Safe Storage» вручную через менеджер паролей."
    return 0
  fi
  echo "Записи keyring по схеме $SCHEMA (секрет не выводится):"
  secret-tool search --all xdg:schema "$SCHEMA" 2>/dev/null | grep -E '^(\[|label = |created = )' || echo "  записей нет"
  echo "secret-tool clear здесь не подходит: у записей одинаковые атрибуты, он удалит их все, включая запись настоящего Chromium. Если запись приложения нужно убрать, удалите в Seahorse («Пароли и ключи») запись с датой создания этого прогона (время в списке — UTC). Скрипт ничего не удаляет."
}
cleanup() {
  set +e
  refresh
  local p
  for p in $(mine); do kill -TERM "$p" 2>/dev/null; done
  wait_until 5 nothing_left >/dev/null 2>&1
  for p in $(mine); do kill -KILL "$p" 2>/dev/null; done
  rm -rf "$WORK"
}
trap cleanup EXIT INT TERM

echo
echo "Временный каталог: $WORK"

# Проверка 6: fuses читаются из собранного бинарника локальным @electron/fuses (без сети).
step 6 "Fuses соответствуют дизайну §6"
FUSES="$(cd "$ROOT" && npx --no-install @electron/fuses read --app "$BIN" 2>&1 || true)"
fuse_ok=1
for want in "RunAsNode is Disabled" "EnableNodeOptionsEnvironmentVariable is Disabled" \
  "EnableNodeCliInspectArguments is Disabled" "EnableEmbeddedAsarIntegrityValidation is Enabled" \
  "OnlyLoadAppFromAsar is Enabled" "EnableCookieEncryption is Enabled" \
  "GrantFileProtocolExtraPrivileges is Disabled"; do
  grep -qF -- "$want" <<<"$FUSES" || {
    fuse_ok=0
    echo "  нет строки: $want"
  }
done
if ((fuse_ok)); then
  res 6 PASS "все семь fuses как в §6"
else
  res 6 FAIL "fuses не совпадают с §6"
  echo "$FUSES"
fi

# Проверка 1: Chromium-песочница работает (без --no-sandbox, у рендерера включён seccomp).
step 1 "Chromium-песочница работает без --no-sandbox"
launch
MAIN_A=$LAST
sleep 3
why1=""
alive "$MAIN_A" || why1="главный процесс завершился сразу (см. журнал в конце)"
if [[ -z $why1 ]] && ! wait_until 40 has_renderer; then why1="нет процесса рендерера, окно не открылось"; fi
for p in $(mine); do
  if grep -qa -- "--no-sandbox" "/proc/$p/cmdline" 2>/dev/null; then why1="найден --no-sandbox у процесса $p"; fi
done
if [[ -z $why1 ]]; then
  for r in $(find_procs "--type=renderer"); do
    seccomp=$(awk '/^Seccomp:/{print $2}' "/proc/$r/status" 2>/dev/null || true)
    if [[ $seccomp != 2 ]]; then why1="seccomp рендерера $r: ${seccomp:-нет}"; fi
    main_ns=$(readlink "/proc/$MAIN_A/ns/user" 2>/dev/null || true)
    if [[ $(readlink "/proc/$r/ns/user" 2>/dev/null || true) != "$main_ns" ]]; then
      echo "  рендерер $r в отдельном user namespace (песочница через пространства имён)"
    fi
  done
fi
if grep -qiE 'FATAL.*sandbox|No usable sandbox' "$LOG" 2>/dev/null; then why1="в журнале ошибка песочницы"; fi
if [[ -z $why1 ]]; then
  res 1 PASS "рендерер в песочнице (seccomp), --no-sandbox не используется"
else
  res 1 FAIL "$why1"
fi

# Проверка 2: второй запуск завершается, второго главного окна нет.
step 2 "Второй запуск не создаёт второй процесс"
launch
SECOND=$LAST
for ((i = 0; i < 60; i++)); do
  alive "$SECOND" || break
  sleep 0.25
done
if alive "$SECOND"; then kill -KILL "$SECOND" 2>/dev/null || true; fi
rc=0
wait "$SECOND" 2>/dev/null || rc=$?
mains=$(main_procs | wc -l | tr -d ' ')
if [[ $rc == 0 && $mains == 1 ]] && alive "$MAIN_A" && has_renderer; then
  res 2 PASS "второй запуск вышел с кодом 0, главных процессов: 1, окно на месте"
else
  res 2 FAIL "код второго запуска: $rc, главных процессов: $mains"
fi

# Проверка 3: ключ в системном keyring, в файле нет открытого текста.
step 3 "Ключ через системный keyring переживает перезапуск"
echo "В приложении откройте «Настройки», раздел «Модель», и заполните: адрес https://api.example.invalid/v1, модель test, ключ — тестовый, например sk-test-probe-7f3a9."
echo "Нажмите «Сохранить» и подтвердите предупреждение. Настоящий ключ не вводите."
pause "Когда сохранили, нажмите Enter здесь."
KEY=""
read -r -s -p "Введите тот же тестовый ключ здесь (ввод скрыт): " KEY || KEY=""
echo
KEYFILE="$PROFILE/provider-key.bin"
ok3=1
why3=""
if [[ -z $KEY ]]; then
  ok3=0
  why3="ключ не введён"
elif [[ ! -f $KEYFILE ]]; then
  ok3=0
  why3="нет файла $KEYFILE (ключ не сохранён или системное хранилище недоступно)"
elif grep -qaF -- "$KEY" "$KEYFILE"; then
  ok3=0
  why3="тестовый ключ открытым текстом в provider-key.bin"
elif grep -qaF -- "$KEY" "$LOG"; then
  ok3=0
  why3="тестовый ключ найден в журнале приложения"
elif [[ "$(stat -c %a "$KEYFILE")" != 600 ]]; then
  ok3=0
  why3="права provider-key.bin: $(stat -c %a "$KEYFILE"), нужно 600"
fi
KEY=""
if ((ok3)); then echo "  provider-key.bin есть, открытого текста нет, права 600"; fi
if command -v secret-tool >/dev/null 2>&1; then
  echo "  записей keyring по схеме $SCHEMA: $(secret-tool search --all xdg:schema "$SCHEMA" 2>/dev/null | grep -c '^label = ' || true)"
fi
pause "Теперь закройте приложение целиком (не только окно): щёлкните в окно Second Brain и нажмите Ctrl+Q. Если появился диалог «Закрыть окно», выберите «Выходить». Когда окно исчезнет, нажмите Enter здесь."
wait_until 10 main_gone "$MAIN_A" || true

# Проверка 4: после «Выйти» нет процессов core-host (сравниваем с PID, которые видели).
step 4 "После «Выйти» нет процесса core-host"
HOSTS_A=($(find_procs "node.mojom.NodeService"))
gone=0
for ((i = 0; i < 80; i++)); do
  if ! alive "$MAIN_A"; then
    gone=1
    break
  fi
  sleep 0.25
done
host_alive=""
for h in ${HOSTS_A[@]+"${HOSTS_A[@]}"}; do
  if alive "$h"; then host_alive="$host_alive $h"; fi
done
if ((gone)) && [[ -z $host_alive ]]; then
  res 4 PASS "приложение закрыто, core-host (${#HOSTS_A[@]} шт.) не работает"
else
  res 4 FAIL "главный процесс жив: $([[ $gone == 1 ]] && echo нет || echo да); живой core-host:${host_alive:- нет}"
fi
wait "$MAIN_A" 2>/dev/null || true

# Запуск B: тот же профиль, после перезапуска.
echo
echo "Запуск B: тот же профиль, после перезапуска."
log_from=$(( $(wc -l < "$LOG") + 1 ))
launch
MAIN_B=$LAST
wait_until 40 has_renderer || true
# Приложение пишет строки о ключе при старте и при чтении; ждём строку о чтении из запуска B.
new_log() { tail -n +"$log_from" "$LOG" 2>/dev/null || true; }
key_logged() { grep -aq 'provider key:' <<<"$(new_log)"; }
wait_until 20 key_logged || true
new_keys=$(grep -aE 'key storage:|provider key:' <<<"$(new_log)" || true)
reasons=""
add_reason() { reasons="${reasons:+$reasons; }$1"; }
((ok3)) || add_reason "$why3"
launch_ok=0
if grep -aq 'key storage: system' <<<"$new_keys" && grep -aq 'provider key: loaded' <<<"$new_keys"; then
  launch_ok=1
elif grep -aq 'key storage: memory' <<<"$new_keys"; then
  add_reason "хранилище — только память"
elif grep -aq 'provider key: read failed' <<<"$new_keys"; then
  add_reason "ключ не расшифрован (read failed)"
elif grep -aq 'provider key: none' <<<"$new_keys"; then
  add_reason "файл ключа не найден"
elif [[ -z $new_keys ]]; then
  add_reason "приложение не записало строку о ключе"
else
  add_reason "строки о ключе неполные"
fi
if ((ok3 && launch_ok)); then
  res 3 PASS "ключ прочитан из keyring после перезапуска; файл без открытого текста, права 600"
else
  res 3 FAIL "${reasons:-неизвестная причина}"
fi
echo "Строки ключа после перезапуска:"
if [[ -n $new_keys ]]; then sed 's/^/  /' <<<"$new_keys"; else echo "  нет"; fi

# Проверка 5: kill -9 core-host -> ошибка в интерфейсе, «Перезапустить» поднимает ядро.
step 5 "kill -9 core-host: ошибка и перезапуск ядра"
HOSTS_B=($(find_procs "node.mojom.NodeService"))
HOST=${HOSTS_B[0]:-}
if [[ -z $HOST ]]; then
  res 5 FAIL "core-host не найден"
else
  kill -9 "$HOST" 2>/dev/null || true
  sleep 2
  echo "  core-host $HOST остановлен (SIGKILL); главный процесс жив: $(if alive "$MAIN_B"; then echo да; else echo нет; fi)"
  ui5=0
  if ask "В окне видна ошибка «Ядро остановилось» с кнопкой «Перезапустить»?"; then ui5=1; fi
  pause "Нажмите «Перезапустить» в окне и затем Enter здесь."
  new_host=""
  for ((i = 0; i < 60; i++)); do
    for p in $(find_procs "node.mojom.NodeService"); do
      if [[ $p != "$HOST" ]] && alive "$p"; then new_host=$p; fi
    done
    [[ -n $new_host ]] && break
    sleep 0.25
  done
  if ((ui5)) && [[ -n $new_host ]]; then
    res 5 PASS "ошибка показана, ядро поднято заново (PID $new_host)"
  else
    res 5 FAIL "ошибка в интерфейсе: $([[ $ui5 == 1 ]] && echo да || echo нет); новое ядро: ${new_host:-нет}"
  fi
fi

# Проверка 7: закрытие окна -> фон -> значок в трее -> «Открыть» -> «Выйти» завершает всё.
step 7 "Фоновая работа и трей"
# Выбор closeAction сохраняется: после «Выходить» диалога не будет, поэтому читаем его заранее.
close_action() { grep -o '"closeAction"[[:space:]]*:[[:space:]]*"[a-z]*"' "$PROFILE/shell.json" 2>/dev/null | sed 's/.*"\([a-z]*\)"$/\1/' || true; }
case "$(close_action)" in
  quit) pause "Откройте «Настройки», раздел «Приложение», в настройке «Фоновая работа» выберите «Оставаться в фоне», затем закройте окно кнопкой закрытия окна или сочетанием клавиш оконного менеджера (диалога не будет). Затем нажмите Enter здесь." ;;
  background) pause "Закройте окно кнопкой закрытия окна или сочетанием клавиш оконного менеджера (диалога не будет). Затем нажмите Enter здесь." ;;
  *) pause "Закройте окно кнопкой закрытия окна или сочетанием клавиш оконного менеджера. Появится диалог «Закрыть окно»: выберите «Оставаться в фоне». Затем нажмите Enter здесь." ;;
esac
sleep 2
bg_ok=0
if alive "$MAIN_B" && grep -q '"background"' "$PROFILE/shell.json" 2>/dev/null; then bg_ok=1; fi
echo "  главный процесс жив: $(if alive "$MAIN_B"; then echo да; else echo нет; fi)"
closed_as=$(close_action)
echo "  closeAction в shell.json: ${closed_as:-не задан}"
tray_ok=0
if ask "Значок Second Brain виден в трее?"; then tray_ok=1; fi
open_ok=0
pause "В меню значка в трее выберите «Открыть», затем нажмите Enter здесь."
if ask "Окно вернулось на экран?"; then open_ok=1; fi
pause "В меню значка в трее выберите «Выйти», затем нажмите Enter здесь."
exit_ok=0
if wait_until 20 nothing_left; then exit_ok=1; fi
if ((bg_ok && tray_ok && open_ok && exit_ok)); then
  res 7 PASS "фон, трей, «Открыть» и «Выйти» работают; процессов не осталось"
else
  res 7 FAIL "фон=$bg_ok трей=$tray_ok открыть=$open_ok выход_всех=$exit_ok"
fi

# Итог.
passed=0
for n in 1 2 3 4 5 6 7; do
  if [[ ${RES[$n]:-FAIL} == PASS ]]; then passed=$((passed + 1)); fi
done
echo
echo "Удаление записи keyring:"
keyring_hint
if ((passed < 7)); then
  echo
  echo "Строки журнала приложения (для FAIL):"
  grep -aiE 'fatal|error|sandbox|warn' "$LOG" 2>/dev/null | head -n 15 || true
fi
echo
echo "Строки хранилища ключа:"
grep -aE 'key storage:|provider key:' "$LOG" 2>/dev/null || true
echo
echo "ИТОГ: $passed/7"
((passed == 7))
