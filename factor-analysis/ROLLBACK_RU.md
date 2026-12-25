# Откат первого выпуска факторного анализа

Перед слиянием сохраните ревизию main, версии и digest образов всех компонентов dev.
Сверьте тег Metabase с манифестом и проверьте наличие образа в Harbor. Изменения
общих файлов CI могут запустить сборку всех компонентов.

```bash
git rev-parse origin/main
kubectl -n argocd get application curves-metabase-dev -o jsonpath='{.status.sync.revision}'
kubectl -n curves-metabase-dev get pods -o jsonpath='{range .items[*].status.containerStatuses[*]}{.image}{" "}{.imageID}{"\n"}{end}'
kubectl -n curves-metabase-dev get deployment metabase -o yaml > ../metabase-before-release.yaml
```

В актуальной чистой копии main выполните команду с сохранённой ревизией.

```bash
bash scripts/rollback-factor-analysis.sh <ревизия-до-слияния>
```

Скрипт проверяет оба варианта манифеста, восстанавливает прежний dev overlay
и добавляет `rollback.pin`. Проверьте diff и отправьте оба файла одним коммитом
в main. Argo CD вернёт старый образ и удалит ресурсы расчётного приложения,
включая его SealedSecret. Роль БД сохраняется. Проверьте синхронизацию,
готовность Metabase и доступность существующих отчётов.

Пока действует `rollback.pin`, автоматическая сборка Metabase пропускается.
Для возврата к выпуску исправьте причину сбоя, восстановите в overlay ссылки
на `portfolio-gateway.yaml` и `factor-analysis-db.yaml`, удалите pin и запустите
сборку Metabase из main. Для полного отката отмените коммиты слияния и выпуска
через git revert с учётом последующих изменений. Сверьте версии остальных
компонентов и отдельно оцените состояние миграций.
