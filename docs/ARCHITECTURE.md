# Как устроен Lumen

## Файлы

| Файл | Что делает |
|---|---|
| `main.js` | Главный процесс Electron: окна, вывод на экран, сохранение файлов, автообновление, NDI, запуск Remote API |
| `preload.js` | Мост `window.lumenNative` между страницей и главным процессом |
| `ndi-output.js` | NDI-выход: невидимое окно `#output` → кадры BGRA → библиотека NDI через `koffi` |
| `remote-api.js` | HTTP-сервер пульта на порту 47800 (описан в [API.md](../API.md)) |
| `site/app/index.html` | Всё приложение: фоны, интерфейс, экспорт, обработчик API. Работает и в программе, и в браузере |
| `site/app/vendor/` | `mp4-muxer`, `webm-muxer` для сохранения видео |
| `site/app/fonts/` | Вшитые шрифты (кириллица и латиница) |
| `site/index.html`, `site/assets/` | Сайт со скачиванием (Vercel, Root Directory = `site`) |
| `build/` | Иконка, картинки установщиков, `adhoc.js` (ad-hoc подпись для Mac) |
| `.github/workflows/release.yml` | Сборка `.exe` и `.dmg` и публикация релиза |

## Окна

Все окна открывают одну страницу `site/app/index.html`:

- **Окно оператора** (без хеша): каталог фонов, настройки, экспорт, вывод. Хранит текущее состояние `S` и рассылает его.
- **Вывод на экран** (`#output`): полноэкранное окно на выбранном мониторе, без рамки, экран не засыпает.
- **NDI** (`#output`, `offscreen: true`): невидимое окно нужного размера (1080p или 720p). Каждый кадр (`paint`) уходит в NDI. CSS прячет подсказку и курсор.

## Шина (`bus`)

Сообщения между окнами. В программе их пересылает главный процесс (IPC-канал `bus` всем окнам, кроме отправителя), в браузере — `BroadcastChannel('lumen')`.

| Сообщение | От кого | Зачем |
|---|---|---|
| `{type:'state', state}` | оператор | Полное состояние: фон, палитры, параметры, скорость, яркость, кинообработка, чёрный экран, пауза |
| `{type:'media', buf, mime, credit}` | оператор | Своё фото или видео (или видео Pexels) как ArrayBuffer |
| `{type:'hello'}` | окно вывода | «Я открылось»: оператор отвечает `media` (если есть) и `state` |
| `{type:'out-closed'}`, `{type:'out-opened'}` | main | Обновить список экранов |
| `{type:'ndi-state'}` | main | Перерисовать блок NDI |
| `{type:'upd', state, version, percent, url}` | main | Плашка обновления (`downloading` / `ready` / `manual`) |

## IPC (`window.lumenNative`)

| Метод | Канал | Описание |
|---|---|---|
| `send`, `onMessage` | `bus` | Шина |
| `displays()` | `displays` | Список экранов |
| `openOutput(id)`, `closeOutput()` | `open-output`, `close-output` | Вывод на экран |
| `saveFile(name, buf)` | `save-file` | Диалог сохранения, запись файла |
| `netJson(url, headers)`, `netBuf(url)` | `net-json`, `net-buf` | Сеть для Pexels (только домены `*.pexels.com`, `player.vimeo.com`) |
| `installUpdate()`, `openRelease(url)`, `version()` | `upd-install`, `open-release`, `app-version` | Обновления |
| `ndiStatus()`, `ndiConfig(patch)`, `ndiInstall()` | `ndi-status`, `ndi-config`, `ndi-install` | NDI |
| `remoteInfo()`, `remoteConfig(patch)` | `remote-info`, `remote-config` | Пульт: адреса, код, вкл/выкл, новый код |
| `onApi(fn)`, `apiReply(id, ok, result)` | `api`, `api-reply` | Запросы Remote API к окну оператора и ответы |

## Remote API изнутри

`remote-api.js` принимает HTTP-запрос и проверяет код. Запросы про фоны он не обрабатывает сам: отправляет в окно оператора (`api`: `{id, op, args}`) и ждёт ответ (`api-reply`) до 8 секунд. Так состояние живёт в одном месте. Экраны и NDI обрабатываются прямо в main.

## Фоны

- **Каталог** `BGS`. Есть два вида записей:
  - **движок:** `F[id]` — GLSL-шейдер, или `cls` — класс для Canvas 2D;
  - **готовый вариант:** `base` — id движка, плюс `preset` (параметры) и `pal`;
  - **автоматическая вариация** (`variant: true`, id `v_<движок>_<палитра>_<1|2>`): создаётся при старте страницы после сортировки каталога. Палитры берутся из `VAR_POOLS` (`warm`, `cool`, `deep` или `all`, по спискам `VAR_WARM`, `VAR_COOL`, `VAR_DEEP`), значения — в пределах 22% диапазона от значения по умолчанию, генератор `mulberry` с сидом от id движка. Поэтому id и вид одинаковы во всех окнах (пульт, `#output`, NDI). Если поменять код генератора, id останутся, но вид вариаций может немного сдвинуться.
- **Подборки** `COLS` (Рождество, Пасха): списки id движков; подходят и их `p_`/`v_` записи. В Remote API это не разделы.
- **Плавность** (`S.trans`, секунды, по умолчанию `TRANS_DEFAULT` = 1.2) приходит в окна вывода вместе с состоянием по шине (`state`).
  - Смена фона: перекрёстное наложение в `Post` (или CSS-прозрачность без WebGL2), длительность `stage.dur`.
  - Те же фоны с другими числами и цветом: `Stage.retune` задаёт цель `layer.tgt`, `Stage.ease` каждый кадр приближает `layer.cur` к цели. GL-слои получают новые uniform каждый кадр, Canvas-слои — `setParams` не чаще раза в 70 мс.
  - Переключатели (`select`, текст) и «тяжёлые» Canvas-классы (`static heavy=true`: слова, имена, ноты) уходят в наложение со снимка текущего кадра.
  - Скорость, пауза, яркость и FX плавно сглаживаются в `Stage.tick`. У чёрного экрана `transition-duration` равна `stage.dur`.
- **Миниатюры** рисуются лениво: `IntersectionObserver` → очередь `thumbQ` → `renderThumb`. API-операция `thumbnail` рисует по запросу, как раньше.
- **Отладка:** `index.html?debug` выставляет `window.__lumen` (`BGS`, `BGMAP`, `renderThumb`, `defaults`, `palFor`) для проверочных скриптов.
- **`resolve(S)`** возвращает `{entry, def, pid, pal, params}`. `entry` — запись каталога, `def` — движок.
- **Слои:**
  - `GLLayer` — WebGL1, униформы `R, T, C1, C2, BG, P`;
  - `CanvasLayer` — Canvas 2D с сидированным `rnd()`, чтобы петля в экспорте была бесшовной.
- **`Post`** (WebGL2) — общая кинообработка поверх слоя: свечение по мип-уровням, мягкая ACES-кривая, хроматическая аберрация, виньетка, зерно, дизеринг. Плавно смешивает старый и новый фон при смене. Без WebGL2 слои показываются обычными элементами, без обработки.
- **Экспорт:** два экземпляра слоя (A с времени 0, B с времени L), кроссфейд первых `FADE` секунд даёт бесшовную петлю. Кадры через `Post` → `VideoEncoder` (H.264, иначе VP9) → `mp4-muxer` / `webm-muxer`.

## Настройки и данные

| Где | Что |
|---|---|
| `localStorage` `lumen_bg_state` | Состояние оператора |
| `localStorage` `lumen_presets` | Варианты «★ Мои» (с миниатюрой) |
| `localStorage` `lumen_pexels_key` | Ключ Pexels |
| `<userData>/remote-api.json` | `enabled`, `port`, `key` пульта |
| `<userData>/ndi.json` | `enabled`, `size`, `fps`, `name` NDI |

## Обновления

- **Windows:** `electron-updater` по `latest.yml` из релиза GitHub. Тихая загрузка → плашка «Перезапустить».
- **Mac:** без подписи Apple — сравнение версии с `releases/latest` и плашка со ссылкой на нужный `.dmg` (arm64 или x64).
- **NDI на Mac:** нужна библиотека NDI (`libndi.dylib`); автоустановки нет. `koffi` для Intel-Mac в сборке с runner на Apple Silicon может отсутствовать.
