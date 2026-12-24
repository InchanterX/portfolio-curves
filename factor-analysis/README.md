# Факторный анализ внутри Portfolio Curves

После входа выберите «Факторный анализ» под пунктом «Отчёт» или откройте
`/irrbb/factor-analysis`. Страница использует общую навигацию React и отдельный
iframe с ограниченными правами. Для проверки откройте «Сравнение дат»,
поменяйте даты местами и проверьте смену знака изменения PV и остаток.

В сборку включён интерактивный отчёт на двух синтетических срезах из
`integration/factor-analysis` (1fbf82e). Сценарии, сделки и сравнение работают
в браузере. Входные данные примера доступны как статические ресурсы сайта.
В этой версии импорт CSV команды 2 и её история расчётов не передаются в отчёт.
Доступ к PostgreSQL и сервис ответов модели для примера не требуются.

## Обновление примера

Из корня репозитория в отдельном окружении Python 3.11 или 3.12 выполните

```sh
python -m pip install numpy==2.2.6 pandas==2.3.3 scikit-learn==1.7.2
export PYTHONPATH=factor-analysis/portfolio-dashboard/src
python factor-analysis/build_tab.py
python -m unittest discover -s factor-analysis/portfolio-dashboard/tests -p test_shared_integration.py
```

Скрипт регенерирует только пример из встроенного генератора. В Git нужны оба
файла из `metabase/resources/frontend_client/app/assets/factor-analysis/`.
Не помещайте в эту папку выгрузки пользователей или данные банка.
Для запуска сайта соберите образ Metabase по инструкции в корневом README.
