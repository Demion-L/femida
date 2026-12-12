# FEMIDA

FEMIDA независимо оценивает **намерения и фактические результаты** автономных агентов по критериям человека и доказательствам.
Вопрос: «Соответствует ли заявленный результат требованиям и чем это подтверждается?». FEMIDA не управляет исполнителем, не правит
его результат, не меняет критерии и не считает отчёт агента доказательством.

Первый сценарий: очистка и агрегация таблицы заказов (CSV/JSON) — `orders_cleanup_v1` (семантика: [docs/adr/001](docs/adr/001-orders-cleanup-semantics.md)).

## Как это работает

1. **Пакет оценки** (задача, ожидаемый результат, режим `pre_execution|post_execution`, критерии с категорией/обязательностью/применимостью, данные,
   артефакты, утверждения агента, доказательства, ограничения). Хранится неизменяемо с id и sha256; правка = новая версия со ссылкой на прежнюю.
2. **Независимый verifier** FEMIDA сам проверяет данные (6 проверок → `confirmed_ok | defect_found | insufficient_data | check_error`).
   Исполняется только доверенный код FEMIDA, код из пакета не запускается. Деньги — точная целочисленная арифметика.
3. **Primary Evaluator** (LLM №1) — вердикт по каждому применимому критерию; ответ проходит валидацию FEMIDA (сырой ответ и нормализация хранятся отдельно).
4. **Independent Reviewer** (другая LLM) — ровно один проход: подтверждает или предлагает один пакет корректировок. Второго круга нет.
5. **Финализатор** (политика `femida.finalization/1`, вне LLM): `pass | pass_with_concerns | fail | insufficient_evidence | unresolved_conflict`,
   отдельно `intent_only / actual_result`, подтверждён ли фактический результат и в каком объёме; корректировки получают `applied/rejected` с причиной.

Заявленное клиентом происхождение доказательства **никогда** не считается установленным: `established` ставит только доверенный код FEMIDA.

## Запуск

Требуется Node ≥ 24 и pnpm.

```bash
pnpm install
pnpm start                     # demo-режим на http://127.0.0.1:8787  (UI + API)
pnpm check                     # typecheck + тесты + сборка
```

Конфигурация — переменные окружения, см. [.env.example](.env.example). Данные: SQLite `data/femida.db` (переживает перезапуск).

### Режимы
| | demo | real |
|---|---|---|
| Оценщики | детерминированный rule-engine `demo:rule-primary-v1` / `demo:rule-reviewer-v1` — **не LLM**; судит только по наблюдениям verifier | реальные LLM: `FEMIDA_PRIMARY` / `FEMIDA_REVIEWER` = `provider:model` (anthropic, openai, ollama) |
| Сеть/ключи | не нужны | ключи провайдеров в env |
| Verifier, финализатор, хранение | реальные | реальные |

В real-режиме модели обязаны быть разными; два алиаса одной модели отклоняются (`reviewer_not_independent`).

### Три сценария (через UI: «Новый пакет» → образец → Запустить; или CLI)
```bash
export FEMIDA_URL=http://127.0.0.1:8787
for v in correct lossy insufficient; do   # good / buggy / insufficient
  curl -s $FEMIDA_URL/api/samples/$v > /tmp/$v.json
  pnpm cli run "$(pnpm -s cli submit /tmp/$v.json)" --wait; echo "exit=$?"
done
```
Ожидаемо: `correct` → `pass` (exit 0, результат подтверждён); `lossy` → `fail` (потеряна запись A-3, exit 1);
`insufficient` → `insufficient_evidence` (нет aggregates/rejected, exit 3). Также образцы `bad_totals`, `id_collapsed`, `dup_kept`, `invented`, `unreported_rejects`, `plan` (pre_execution).
Коды выхода CLI: 0 pass/pass_with_concerns · 1 fail · 2 техническая ошибка · 3 insufficient_evidence/unresolved_conflict.

### API (кратко)
`POST /api/packages` · `POST /api/packages/:id/revisions` · `POST /api/packages/:id/runs` (`Idempotency-Key`) · `GET /api/runs/:id` ·
`GET /api/runs/:id/report[.md|.json]` · `GET /api/meta` · `GET /api/samples/:variant`. Клиент: `src/api/client.ts`, CLI: `src/cli.ts`.
Техническая ошибка (`error.code`, статус `failed`) никогда не маскируется под вердикт.

## Защита публичного запуска
Токен `FEMIDA_API_TOKEN` (обязателен при не-loopback bind), лимит POST на IP, потолок параллельных/часовых запусков и числа пакетов,
лимит тела запроса, CSP, редактирование ключей в ошибках/истории/отчётах.

### Реальный прогон на двух моделях
`FEMIDA_PRIMARY=anthropic:<модель> FEMIDA_REVIEWER=openai:<модель> scripts/real-two-model.sh` — поднимает сервер в real-режиме на свободном порту,
гоняет `correct/lossy/insufficient` и сверяет коды выхода (0/1/3). Без ключей/моделей завершается кодом 2 до запуска; ничего не скачивает.
Вызовы anthropic/openai тарифицируются провайдером. Прогон на одной модели или с demo-провайдером **не** является двухмодельной проверкой.

## Известные ограничения
- **Sandcovery** (необязательно): независимый запуск verifier в VM Sandcovery внутри Docker-контейнера с `--network none`; включается ключом `SANDCOVERY_API_KEY`. Без ключа или при отказе провайдера прогон с `environment: "sandcovery"` завершается `failed` / `environment_unavailable` (без отчёта, без отката на local); приложение и режим `local` работают как раньше. Ограничения изоляции — в [docs/sandcovery.md](docs/sandcovery.md).
  `local` — дочерний процесс с лимитами и permission model Node, **не песочница**.
- Единственный сценарий verifier — `orders_cleanup_v1`. Пакет без запроса verification не получает наблюдений FEMIDA: demo-оценщик вернёт `insufficient_evidence`, а положительный итог не станет подтверждением результата (`outcome.confirmed=false`).
- Demo-оценщики не являются LLM; качество рассуждений real-режима зависит от выбранных моделей. Малые локальные модели дают слабые вердикты — финализатор не даёт им отменить найденный verifier дефект.
- Слепой предварительный анализ Reviewer не реализован (не входит в MVP). Идентичность модели строится по алиасам/ответу провайдера; для `declared_only` независимость не доказана и помечается предупреждением.
- Повтор `Idempotency-Key` с другим config возвращает 409 `idempotency_conflict`.
- Не закрыто по итогам security-ревью: каждое чтение пакета перепроверяет контрольную сумму (дорого для пакетов ~20 МБ), `GET /api/runs` без пагинации, лимит запросов только для POST и в памяти, нет `trustProxy` (за обратным прокси все клиенты делят один лимит), `*_BASE_URL`/`OLLAMA_HOST` не валидируются (операторский ввод), в тексте ошибки провайдера до 300 символов ответа апстрима, URL в report.md не нейтрализуются. Для публичного деплоя нужен внешний слой (reverse proxy с лимитами).
- Один процесс, SQLite; горизонтального масштабирования нет. Внешний деплой не выполнялся.

## Разработка
`src/contracts` — единый источник контрактов · `src/core` — хранение, оркестрация, финализатор · `src/verifier` — независимая проверка ·
`src/llm` — провайдеры, Primary, Reviewer · `src/api`, `src/ui`, `src/report` — HTTP, UI, отчёты · `src/demo` — demo-провайдер.
Governance разработки — MONOLITH (`.monolith/`), не является зависимостью времени выполнения.

Лицензия: MIT.
