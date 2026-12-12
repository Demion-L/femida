# Sandcovery: статус интеграции (по публичной документации, 2026-12-12)

Статус: **адаптер не реализован, живая проверка не выполнялась.** Запрос `environment: "sandcovery"` даёт `environment_unavailable`
без отката на `local` (проверено тестами). Ниже — что известно из публичных источников и чего не хватает.

## Что известно (публично)
- Сервис: https://www.sandcovery.com — единый API к множеству провайдеров песочниц (E2B, Daytona, Vercel Sandbox, Modal, Cloudflare и др.),
  работает **на ваших собственных аккаунтах провайдеров**; наценки нет, расходы идут провайдеру.
- SDK: `@sandcovery/sdk` (npm, Node ≥ 24.14), `sandcovery` (PyPI), CLI, MCP; REST `https://www.sandcovery.com/api/v1`, OpenAPI 3.1 `/openapi.json`.
- Auth: `Authorization: Bearer <ak_…>`, переменная `SANDCOVERY_API_KEY`. Ключ принадлежит организации и видит только созданные им песочницы;
  у ключа есть `spend_limit`, `allowed_providers`, `max_concurrent_sandboxes`, `max_ttl_seconds`.
- Жизненный цикл: `POST /sandboxes` (`slug`, `ttl_seconds` 60..86400) → `PUT /sandboxes/{id}/files/content` (загрузка) →
  `POST /sandboxes/{id}/exec` (`command`, `cwd`, `env`, `timeout_seconds` → `stdout`, `stderr`, `exit_code`) → `DELETE /sandboxes/{id}`.
  Песочница уничтожается по TTL даже при падении клиента.
- В `exec` нет поля stdin: данные нужно загрузить файлом и запускать `node bundle.js < input.json` в команде.

## Чего не хватает (разделение по пунктам)
| Нужно | Статус |
|---|---|
| Публичное API/SDK | **Есть**, исследовано. Не хватает только сверки точных параметров (имя query-параметра path у upload, имена методов TS SDK) с OpenAPI при реализации. |
| Credentials | **Нет у меня**: нужен ключ `ak_…` организации Sandcovery **и** учётные данные хотя бы одного провайдера песочниц, добавленные в Sandcovery. Только владелец. |
| Провайдер/образ | Нужно выбрать `slug` (напр. из прайс-листа) с Node ≥ 24, иначе bundle придётся грузить с рантаймом. Выбор провайдера — решение владельца вместе с расходами. |
| Разрешение на расходы | **Нет.** Песочницы тарифицируются провайдером; нужен лимит (`spend_limit` на ключе рекомендуется). |

## Изоляция
Документация Sandcovery не называет технологию изоляции — она зависит от выбранного провайдера. Поэтому в отчёте уже записано
`isolation: "provider-managed; not independently verified by FEMIDA"`. Заявлять «песочница» сверх этого нельзя; `local` остаётся
дочерним процессом с лимитами и **не** песочницей. Ослаблять это ради запуска не будем.

## План реализации (когда будут доступы), ~1 адаптер `SandboxProvider`
1. `available()`: `GET /api/v1/sandboxes` (или `/pricing`) с ключом; нет ключа → `environment_unavailable`.
2. `run()`: create (`ttl_seconds` ≈ timeout+60) → upload bundle + `input.json` → exec с `timeout_seconds` → parse stdout через `parseObservations`.
3. `cleanup()`: `DELETE`, результат в `cleanup.succeeded`; сбой очистки виден в отчёте (`cleanup_failed`).
4. Тесты на mock-fetch (контракт) + одна живая проверка с лимитом расходов, помеченная отдельно как live.
Переменные в `.env.example` (`FEMIDA_SANDCOVERY_*`) — заглушки; при реализации перейти на `SANDCOVERY_API_KEY`.
