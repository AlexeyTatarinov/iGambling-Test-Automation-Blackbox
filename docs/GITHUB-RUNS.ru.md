# Прогоны на серверах GitHub

Временная замена своему серверу: проверки запускаются кнопкой на GitHub, результаты забирает интерфейс бота.

Нужен отдельный **закрытый** репозиторий. В публичном логи и результаты прогонов видны всем.

## Что лежит в закрытом репозитории

- `config/`: рабочие `sites.json`, `games.json`, `checks.json`, `bonus-rules.json`, `settings.json` (копия `data/config`).
- `.github/workflows/run.yml`: кнопка запуска. Код бота берётся из публичного репозитория.

Настройки, изменённые в интерфейсе, сами туда не попадают: файл нужно обновить и в закрытом репозитории.

## Секреты закрытого репозитория

Settings → Secrets and variables → Actions → New repository secret. По одному прокси на страну: `PROXY_CO`, `PROXY_BR` и так далее, в формате `host:port:user:pass`. Без прокси прогон не начнётся.

## Пример workflow

```yaml
name: Прогон

on:
  workflow_dispatch:
    inputs:
      kinds:
        description: public, games, unit (через запятую)
        default: public

permissions:
  contents: read

concurrency: qa-run

jobs:
  run:
    runs-on: ubuntu-24.04
    timeout-minutes: 90
    steps:
      - uses: actions/checkout@v4
        with:
          repository: OWNER/PUBLIC-REPO
          path: bot
          persist-credentials: false
      - uses: actions/checkout@v4
        with:
          path: private
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci --no-audit --no-fund && npx playwright install --with-deps chromium
        working-directory: bot
      - run: npx tsx scripts/ci-run.ts
        working-directory: bot
        env:
          KINDS: ${{ inputs.kinds }}
          CONFIG_DIR: ${{ github.workspace }}/private/config
          RUN_DIR: ${{ runner.temp }}/qa-run
          PROXY_CO: ${{ secrets.PROXY_CO }}
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: qa-run-${{ github.run_id }}-${{ github.run_attempt }}
          path: ${{ runner.temp }}/qa-run
          retention-days: 2
```

Начало имени архива `qa-run-<id>-<попытка>` менять нельзя: по нему интерфейс находит прогоны.

## Прогон по частям

Если сервер остановится посреди прогона, его результаты пропадут. Поэтому большой прогон лучше делить: отдельное задание (`strategy.matrix`) на каждый сайт и вид проверок. Имя архива у каждой части своё: `qa-run-<id>-<попытка>-<часть>`, в интерфейсе это отдельные прогоны.

- `LABEL`: название прогона в интерфейсе.
- `GAMES_SKIP` и `GAMES_ONLY`: игры через запятую. Так тяжёлую игру можно вынести в своё задание, чтобы она не сорвала остальные.
- `MAX_MINUTES`: через сколько минут остановить проверки и сохранить то, что есть.

Раз в 15 секунд в журнал пишется занятая память сервера.

## Как результаты попадают в интерфейс

1. На GitHub создайте fine-grained token: доступ только к закрытому репозиторию, право только **Actions: Read-only**.
2. В интерфейсе: Настройки → «Прокси, аккаунты, интеграции», группа Github. `GITHUB_RUNS_REPO` — `владелец/название`, `GITHUB_RUNS_TOKEN` — токен.
3. На странице «Прогоны» нажмите «Забрать результаты с GitHub». Новые прогоны добавятся в историю, уже загруженные не повторятся.

Архивы хранятся на GitHub 2 дня. Не забранный за это время прогон придётся повторить.

## Ограничения

- Ставки на реальные деньги при таком запуске всегда выключены.
- Бесплатные минуты общие для всех закрытых репозиториев аккаунта.
- Actions предназначены для разработки и тестирования своего проекта. Для постоянного мониторинга нужен свой сервер.
