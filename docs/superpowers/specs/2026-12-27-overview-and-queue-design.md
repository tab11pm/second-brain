# «Обзор» и независимые очереди

Утверждено 27.12.2026: макет «6. Обзор» на холсте (`docs/reviews/desktop-redesign/mockup/Overview.dc.html`, пояснение `docs/reviews/overview/index.html`) и разделение чтения сессий и карточек.

## Зачем
«Обзор» отвечает на вопрос «на чём я остановился», а не повторяет счётчики «Обработки». Чтение сессий не должно ждать ни модель, ни окно.

## Очередь
- У заданий `import` и `card` свои независимые дорожки. `Core.tick(type?)`: без аргумента обе, как раньше, и ждёт обе; хост запускает два своих цикла. Долгая карточка не задерживает следующий импорт.
- Пауза, отмена, резервная копия и остановка действуют на обе дорожки; `quiesce` ждёт обе. В одной дорожке по-прежнему не больше одного задания.
- Окно объединяет события ядра: всплеск из N событий вызывает не больше одного запроса на ключ раз в секунду плюс один завершающий. Измерено до правки: 24 394 события дают 24 394 запроса списка заданий (7,8 МБ каждый).

## Контракт SDK (добавления, HOST_API_VERSION 1.1.0)
```ts
type AtomType = AtomDto["type"];
interface RecentQuery { since?: string; types?: AtomType[]; cursor?: string; limit?: number } // limit 1..50, по умолчанию 20
interface RecentCardDto {
  id: string; title: string; projectId: string; sourceId: string; eventAt: string | null; superseded: boolean;
  atoms: { id: string; type: AtomType; text: string }[];
}
interface RecentPage {
  items: RecentCardDto[]; // новые сверху по eventAt, затем по id
  total: number;
  counts: Record<AtomType, number>; // атомы карточек за период since, без учёта types
  cursor: string | null; hasMore: boolean;
}
interface ReplacementDto {
  atomId: string; cardId: string; projectId: string;
  before: { text: string; eventAt: string | null }; after: { text: string; eventAt: string | null };
}
// CoreClient
listRecentCards(q: RecentQuery): Promise<RecentPage>;
listReplacements(): Promise<ReplacementDto[]>; // только confirmationStatus "suggested", новые сверху, не больше 20
// UiPageProps
open(target: { record: string } | { screen: "search" | "projects" | "status" | "model" }): void;
heading: ReactNode; // h1 страницы с фокусом маршрута; его ставит плагин с layout "panes"
// UiPageCapability
layout?: "page" | "panes"; // "page" по умолчанию: h1 и панель рисует приложение
```
Старые плагины работают без изменений.

## Экран
- Две панели как в макете: лента и сводка 300 px; уже 860 px сводка уходит вниз.
- Блок «Решение изменилось?» показывает одну замену, остальные числом «ещё N». «Подтвердить замену» вызывает `confirmSupersedes`. Текст не обещает того, чего ядро не делает.
- Лента: период (3 месяца, всё время), фильтр «Все / Решения / Проблемы», не больше двух строк на карточку, «Показать ещё».
- Пустое состояние зависит от причины: нет модели, карточки ещё составляются, за период ничего нет.
- Обновляется по событиям ядра не чаще раза в секунду и не сбрасывает прокрутку.
- Сводка: проекты (выбранные, последняя активность), размер базы, источники, очередь одной строкой со ссылкой.
- «Обзор» остаётся отключаемым плагином без своей логики ядра (UIX-04).

## Приёмка
- 25 000 карточек и 100 000 атомов в SQLite: `listRecentCards` и `listReplacements` не дольше 200 мс каждый.
- Во время карточки длиной 3 с проходит несколько импортов.
- typecheck, lint, модульные, e2e и e2e:electron.
