# Правила для работы над Lumen (для Codex и других агентов; то же, что CLAUDE.md)

Эти правила для Claude, Codex и любого, кто меняет код. Прочитай их перед первой правкой.

## Что нельзя ломать

Самое важное в Lumen — **NDI-выход в ProPresenter** и **пульт с телефона (Remote API)**. Ими пользуются на служении вживую. Любая правка должна оставить их рабочими.

Конкретно нельзя без крайней нужды и без проверки:

1. **`ndi-output.js`.** Модуль рисует страницу `site/app/index.html#output` в невидимом окне (`offscreen: true`) и через `koffi` отдаёт кадры в библиотеку NDI (`Processing.NDI.Lib.x64.dll`). Не меняй структуры `NDIlib_send_create_t` и `NDIlib_video_frame_v2_t`, формат кадра BGRA и двойной буфер.
2. **Режим вывода `#output`.** NDI-окно и окно второго экрана открывают одну и ту же страницу с хешем `#output`. Она должна:
   - рисовать фон на всё окно без интерфейса;
   - получать состояние через шину (`bus`: сообщения `state`, `media`, `hello`);
   - работать без видеокарты: если WebGL2 недоступен, обработка `Post` выключается, и слои рисуются обычными элементами.
3. **`remote-api.js`.** HTTP-сервер на порту `47800`, доступ по 6-значному коду в заголовке `X-Lumen-Key`. Все пути `/api/v1/...` описаны в [API.md](API.md). Не меняй и не удаляй существующие пути, поля ответов и коды ошибок: на них завязан телефон.
4. **Обработчик API в интерфейсе.** Блок `NATIVE.onApi` в `site/app/index.html` (раздел «remote API»), операции `status`, `backgrounds`, `thumbnail`, `presets`, `presetThumbnail`, `show`, `preset`, `black`, `pause`, `speed`, `bright`, `palette`. Новый фон автоматически попадает в API через `BGS`. Не обходи этот механизм.
5. **IPC-каналы** в `preload.js` и `main.js`: `ndi-status`, `ndi-config`, `ndi-install`, `remote-info`, `remote-config`, `api`, `api-reply`, `bus`. Переименовывать их нельзя.
6. **Сборка.** В `package.json` должны оставаться:
   - `koffi` (точная версия);
   - `asarUnpack` для `node_modules/koffi/**` и `node_modules/@koromix/**`;
   - файлы `remote-api.js` и `ndi-output.js` в `build.files`.

## Как проверять после правок

- `node --check main.js preload.js remote-api.js ndi-output.js`.
- Проверить синтаксис скрипта в `site/app/index.html`.
- Пробная сборка: `npx electron-builder --linux dir --publish never`. В `dist/linux-unpacked/resources/app.asar.unpacked/node_modules/` должны быть `koffi` и `@koromix`.
- Запустить собранную программу и проверить API:
  ```bash
  KEY=$(python3 -c "import json;print(json.load(open('$HOME/.config/Lumen/remote-api.json'))['key'])")
  curl -s http://127.0.0.1:47800/api/v1/ping
  curl -s -H "X-Lumen-Key: $KEY" http://127.0.0.1:47800/api/v1/status
  curl -s -H "X-Lumen-Key: $KEY" http://127.0.0.1:47800/api/v1/ndi
  ```
- Проверить, что окно `#output` в режиме `offscreen` даёт непустую картинку (так работает NDI).

## Документация — обязательно

- **Любое изменение** записывается в [CHANGELOG.md](CHANGELOG.md): версия, дата, что изменилось, простыми словами.
- **Изменилось устройство программы** (новый модуль, окно, канал IPC, сообщение шины, формат настроек) → обнови [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Новая крупная возможность** или любое изменение Remote API → обнови [API.md](API.md):
  - **Новые пути** добавляй с примерами запроса и ответа.
  - **Существующие пути** не ломай. Если без несовместимого изменения не обойтись, подними `API_VERSION` в `remote-api.js` и опиши переход.
- Что видит пользователь (как установить, как подключить NDI) → [README.md](README.md).

## Выпуск версии

1. Поднять `version` в `package.json`.
2. Запись в `CHANGELOG.md`.
3. Commit и push в `main`.
4. GitHub → Actions → Build installers → Run workflow. Релиз `v<версия>` создастся сам. На Windows программа обновится сама, на Mac появится плашка «Скачать».
