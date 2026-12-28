# Desktop redesign: план

> Исполнение: Haiku 5.5 по одной задаче, ревью после каждой. Спецификация: `docs/superpowers/specs/2026-12-27-desktop-redesign-design.md`.

**Goal:** перенести утверждённый макет в `apps/desktop` и `packages/ui` без потери функций.

**Architecture:** меняются только токены, оболочка, маршруты и разметка экранов. Запросы и мутации (`useQuery`/`useMutation`, `qk`, `CoreClient`) остаются прежними.

## Global Constraints

- Не менять `packages/core`, `packages/plugin-sdk`, `apps/core-host`, `packages/ui/src/sl/**`.
- Компоненты только из `@second-brain/ui`; строки UI только в `apps/desktop/src/app/i18n/ru.ts`, на русском.
- Контраст текста ≥ 4.5:1; фокус видим; иконка без текста имеет подпись; смысл не только цветом.
- Каждый экран сохраняет один `h1` с `useRouteFocus` и `ScreenState`.
- Новых зависимостей нет, кроме `@fontsource-variable/golos-text`.
- Не ослаблять тесты: проверка меняется, только если изменилось само утверждённое поведение; удалённая функция недопустима.
- В рабочем дереве чужие незакоммиченные правки. Не запускать `git add/commit/stash/checkout/restore/reset/clean`. Не трогать `.claude/`, `~/.codex`, `~/.claude`, `~/.config/second-brain*`, ключницу и D-Bus.
- Сдача задачи: `npm run typecheck`, `npm run lint`, `npm test` зелёные.

## Tasks

### Task 1. Основа: токены, шрифт, лого, полировка компонентов
Files: `packages/ui/src/styles.css`, `components/{button,card,input,select,switch,checkbox,badge,dialog,alert-dialog,liquid-stepper}.tsx`, новый `components/logo.tsx` + тест, `index.ts`; удалить `components/breath-background*`; `packages/ui/package.json`.
- [x] Токены из спецификации; утилиты `panel`, `panel-read`; `glass` заменить во всём репозитории и удалить.
- [x] `Logo({ size })`: до 24 px `logo-small.svg`, больше `logo.svg`; `aria-hidden`.
- [x] Цвета ступеней.

### Task 2. Оболочка: заголовок, меню, маршруты, окно Electron
Files: `layout/{Shell,Nav,TitleBar,WorkSummary}.tsx`, удалить `layout/StatusBar.tsx`; `routes.tsx`, `PluginPage.tsx`, новый `screens/Settings/Settings.tsx`; `electron/main.ts`; тесты.
Interfaces: `TitleBar({ search?: boolean })`; `WorkSummary()`; `Settings()` читает `:section`.

### Task 3. Поиск: три панели
Files: `screens/Search/*`. Consumes: поиск из `TitleBar` пишет `?q=`, сохраняя фильтры на `/search`.

### Task 4. Обработка
Files: `screens/Status/*`.

### Task 5. Проекты и разделы настроек
Files: `screens/{Projects,Model,Mcp,Plugins,Data,Settings,shared}/*`.

### Task 6. Первый запуск
Files: `screens/Welcome/*`, `routes.tsx`.

### Task 7. Сквозные проверки и документы
Files: `e2e/demo-scenario.spec.ts`, `e2e-electron/*.spec.ts`, `SPEC.md` §экраны, `README.md`, иконка приложения `apps/desktop/electron/assets/` и `electron-builder.json`.
