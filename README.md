# Portfolio Curves

**Кривые доходности, процентные шоки и аналитика портфелей**

[Открыть dev-стенд](https://curves-dev.faberge-eggs.ru/) · [Локальный запуск](#локальный-запуск) · [Структура проекта](#структура-проекта)

Portfolio Curves собирает исторические кривые бескупонной доходности Банка России и показывает, как меняется их форма при стандартных процентных шоках. В Metabase можно сравнивать сценарии, строить графики по своим данным и делиться результатами.

## Что можно делать

| Возможность | Как это работает |
| --- | --- |
| **Сравнивать рыночные кривые** | Выберите период и сопоставьте базовую кривую со стресс-сценариями. |
| **Работать со своими данными** | Загрузите CSV, TSV или XLSX, постройте график и выгрузите результат в CSV или XLSX. |
| **Делиться дашбордами** | Владелец выдаёт доступ по email. Получатель может сохранить копию в личную коллекцию. Права на отдельные вопросы и данные действуют отдельно. |
| **Переключать язык** | Русский и английский доступны в меню профиля. Выбор сохраняется для аккаунта. |

> **Импорт Excel.** Поддерживается XLSX до 5 МБ с одним листом, заголовками и значениями без формул. Для импорта администратор настраивает базу и схему в Metabase. Загруженные сценарии доступны для графиков и таблиц. Расчётчик стресс-кривых использует предустановленный набор сценариев.

## Структура проекта

```text
Банк России → сборщик и стресс-расчёты → PostgreSQL → Metabase → дашборды
```

| Каталог | Назначение |
| --- | --- |
| [collector_job](collector_job/) | Получает кривые Банка России, сохраняет их и рассчитывает стандартные процентные шоки. |
| [migrations](migrations/) | Управляет аналитической схемой PostgreSQL через Alembic. Готовит витрины кривых и сводных результатов. |
| [metabase](metabase/) | Версия Metabase с интерфейсом Portfolio Curves, дашбордами, импортом, экспортом и управлением доступом. |
| [metabase_provision](metabase_provision/) | Настраивает группы и права, назначает редакторов и при заданном ID выбирает главный дашборд. |
| [kustomization](kustomization/) и [gitops](gitops/) | Описывают ресурсы Kubernetes и приложения Argo CD для dev и prod. |
| [.github/workflows](.github/workflows/) | Выбирает изменённые компоненты, выполняет проверки, собирает образы и управляет их продвижением. |

## Локальный запуск

Для проверки меню и интерфейса достаточно запустить **Metabase**. Чтобы увидеть рыночные кривые в дашбордах, дополнительно запустите **PostgreSQL и сборщик**.

### Интерфейс Metabase

Нужны Git и запущенный Docker. Из корня репозитория соберите образ и запустите контейнер с отдельной локальной базой настроек Metabase.

```bash
docker build \
  --platform linux/amd64 \
  --build-arg MB_EDITION=oss \
  --build-arg "VERSION=v0.65.0-curves.$(git rev-parse HEAD)" \
  -t portfolio-curves:local ./metabase &&
docker run --rm \
  --platform linux/amd64 \
  --name portfolio-curves-local \
  -p 127.0.0.1:3000:3000 \
  -v portfolio-curves-local-data:/metabase-data \
  -e MB_DB_TYPE=h2 \
  -e MB_DB_FILE=/metabase-data/metabase \
  portfolio-curves:local
```

Откройте [localhost:3000](http://localhost:3000) и создайте локального администратора. H2 хранит настройки, пользователей и дашборды в именованном томе. Для рыночных данных выполните следующий шаг и добавьте подключение PostgreSQL в админке Metabase.

### Рыночные данные и расчёты

Нужны Docker и [uv](https://docs.astral.sh/uv/). Команды ниже поднимают отдельную локальную PostgreSQL, применяют миграции и загружают данные за примерный период. Пароль в примере предназначен для локального контейнера.

```bash
docker run -d --name portfolio-curves-postgres \
  -p 127.0.0.1:5432:5432 \
  -e POSTGRES_DB=curves_db \
  -e POSTGRES_PASSWORD=curves-local \
  -v portfolio-curves-local-postgres:/var/lib/postgresql \
  postgres:18.6

until docker exec portfolio-curves-postgres pg_isready -U postgres -d curves_db; do
  sleep 1
done

export DATABASE_DSN='postgresql://postgres:curves-local@127.0.0.1:5432/curves_db'
uv run --project migrations --locked curves-migrate upgrade
uv run --project collector_job --locked curves-collector \
  --from-date 2026-11-02 --to-date 2026-11-06
```

В Metabase добавьте PostgreSQL с хостом `host.docker.internal` (Docker Desktop), портом `5432` и базой `curves_db`. Витрина `mart.v_irrbb_curve` содержит детальные данные по кривым, а `mart.v_irrbb_summary` — сводные показатели. Для пересчёта уже сохранённых кривых запустите сборщик с `--calculate-only`.

### Настройка прав

При необходимости запустите [провижионер](metabase_provision/src/metabase_provision/config.py) с переменными `METABASE_URL`, `MB_ADMIN_EMAIL` и `MB_ADMIN_PASSWORD`. Параметр `METABASE_HOMEPAGE_DASHBOARD_ID` принимает числовой ID основного дашборда. Пользователям можно выдавать доступ к корзине через группу **Trash access**.

```bash
uv run --project metabase_provision --locked curves-metabase-provision
```

## Факторный анализ портфеля

Модуль команды факторного анализа собран в [factor-analysis](factor-analysis/README.md).
Он использует базовые кривые из общей витрины PostgreSQL и сравнивает два среза
сделок и их будущих денежных потоков. [Запуск, формат входа и проверка Metabot](factor-analysis/INTEGRATION.md).

## Проверки

```bash
uv run --project collector_job --locked pytest collector_job/tests -m 'not integration' -q
uv run --project migrations --locked pytest migrations/tests -m 'not integration' -q
uv run --project metabase_provision --locked pytest metabase_provision/tests -q
```

Интеграционные тесты сборщика требуют отдельной тестовой PostgreSQL. Пример подготовки базы и запуска есть в [CI](.github/workflows/cicd.yml). Образы для dev публикуются из `main`, продвижение в prod выполняет [отдельный workflow](.github/workflows/promote-prod.yml).
