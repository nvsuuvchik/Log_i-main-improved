# 🤝 Правила работы в репозитории (Git-шпаргалка для команды)

Чтобы никто случайно не затёр чужой код, мы работаем по простому правилу: **каждый правит свои файлы в своей ветке, а Тимлид сливает в `main`.**

---

## 1. Первая настройка (делается 1 раз)

```bash
git clone https://github.com/Mo0TTT/Log_i.git
cd Log_i
```

---

## 2. Как внести изменения (каждый раз перед новой задачей)

1. Обновите `main`:
   ```bash
   git checkout main
   git pull origin main
   ```
2. Создайте свою ветку по шаблону `<имя>/<короткое-название>`:
   - Артём: `git checkout -b artem/parser-case-01`
   - Дима: `git checkout -b dima/mobile-ui`
   - Настикс: `git checkout -b nastiks/add-real-cases`
   - Мл. координатор: `git checkout -b coord/poster-texts`
3. Внесите правки в **свои** файлы (см. таблицу зон в главном [`README.md`](README.md)).
4. Проверьте работу в браузере:
   - Откройте [`index.html`](index.html) и убедитесь, что интерфейс и вкладка «Метрики и тесты» работают.
   - Откройте [`tests/test_runner.html`](tests/test_runner.html) — внизу должно быть `"allPassed": true`.
   - Если установлен Node.js, можно запустить: `node tests/run_tests.js`.
5. Закоммитьте и отправьте ветку на GitHub:
   ```bash
   git add .
   git commit -m "Кратко: что сделали"
   git push -u origin <название-вашей-ветки>
   ```
6. Откройте на GitHub **Pull Request** в `main` — автоматически запустятся автотесты (зелёная галочка ✅), после чего Тимлид нажмёт **Merge**.

---

## 3. Кто какие файлы редактирует (чтобы не было merge-конфликтов)

- **Артём:** `js/parser.js`, `js/patterns.js`, `js/analyzer.js`
- **Дима:** `index.html`, `css/styles.css`, `js/graph.js`, `js/app.js`, `poster/`
- **Настикс:** `case_logs/`, `sample_logs/`, `js/samples.js`, `js/benchmark.js`
- **Мл. координатор:** `docs/POSTER_AND_PITCH.md`, `poster/`
- **Тимлид:** `README.md`, `docs/TEAM_PLAN.md`, `docs/ARCHITECTURE_CONTRACT.md`, ревью и merge в `main`

> Если нужно поменять формат ответа движка (поля JSON), сначала согласуйте это в чате команды и обновите [`docs/ARCHITECTURE_CONTRACT.md`](docs/ARCHITECTURE_CONTRACT.md).
