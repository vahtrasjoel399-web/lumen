# Lumen Remote API v1

HTTP API для управления Lumen из локальной сети: пульт с телефона, другие программы, скрипты. Работает, пока открыта программа Lumen для компьютера. В веб-версии API нет.

- **Адрес:** `http://<IP компьютера>:47800/api/v1/...`. IP и код показаны в Lumen → вкладка «Вывод» → «Пульт с телефона».
- **Доступ:** 6-значный код в заголовке `X-Lumen-Key: 123456` или в параметре `?key=123456`. Без кода работает только `/ping`.
- **Формат:** ответы в JSON (кроме миниатюр). Тело POST — JSON, или те же параметры в строке запроса.
- **CORS** открыт (`Access-Control-Allow-Origin: *`, `Access-Control-Allow-Private-Network: true`), можно вызывать из веб-страницы.
- **Ошибки:** `{"error": "текст"}` с кодами:
  - `400` — неверный параметр;
  - `401` — неверный код;
  - `404` — нет такого фона или метода;
  - `409` — действие невозможно в текущем состоянии;
  - `413` — тело больше 64 КБ;
  - `503` — окно Lumen закрыто или NDI не запустился;
  - `504` — Lumen не ответил за 8 секунд.
- **Версия API** — `API_VERSION` в `remote-api.js`. Сейчас `1`. Несовместимые изменения только с новой версией.

Настройки сервера хранятся в `<userData>/remote-api.json`: `enabled`, `port`, `key`.

---

## Без кода

### `GET /api/v1/ping`
Проверка, что это Lumen.
```json
{"app":"Lumen","version":"1.1.0","api":1,"auth":true}
```

## Состояние

### `GET /api/v1/status`
Что сейчас на экране.
```json
{"background":"p_word_amen","name":"Аминь","category":"word","palette":"crimson",
 "black":false,"paused":false,"speed":1,"brightness":1,"transition":1.2,
 "output":{"open":false,"display":null,"label":null}}
```
- `fx` (с Lumen 1.2.0) — «кинокартинка» для всех фонов: `bloom` (свечение, 0…1.5), `grain` (плёнка, 0…1), `vig` (виньетка, 0…1).
- `params` (с Lumen 1.2.0) — текущие значения настроек фона, на экране, например слово у «Слова в свете». Какие настройки есть у фона, их границы и варианты — в `/backgrounds`. Для своего фото/видео здесь `{}`.
- `custom` (с Lumen 1.2.0) — цвета своей палитры: `c1` (свет), `c2` (блик), `bg` (фон).
- `transition` (с Lumen 1.2.0) — плавность перехода в секундах, от 0 до 5. Столько длятся смена фона, изменение настроек и цвета, включение чёрного экрана, пауза и изменение скорости и яркости. `0` — резко.
- `background` — id фона, или `media`, если стоит своё фото или видео (тогда `category` и `palette` равны `null`).
- `output` — открыт ли вывод на второй экран.

## Фоны

### `GET /api/v1/backgrounds`
Каталог: разделы, палитры и все фоны с настройками.
```json
{
  "categories":[{"id":"light","name":"Свет"}, ...],
  "palettes":[{"id":"gold","name":"Золото","c1":"#ffa94a","c2":"#fff0c8","bg":"#0d0703"}, ...],
  "backgrounds":[
    {"id":"curtain","name":"Золотой занавес","category":"light","categoryName":"Свет","palette":"gold",
     "params":[{"key":"k","label":"Плотность","type":"range","min":4,"max":20,"step":0.5,"default":9},
               {"key":"folds","label":"Складки","type":"range","min":0,"max":1,"step":0.05,"default":0.5}]},
    {"id":"p_word_amen","name":"Аминь","category":"word", ... ,
     "params":[{"key":"word","label":"Слово","type":"text","default":"АМИНЬ"}, ...]}
  ]
}
```
- Типы параметров: `range` (`min`, `max`, `step`), `select` (`options: [{value,label}]`) и `text`.
- Готовые варианты (id с `p_`) отдают параметры своего базового фона, но со своими значениями по умолчанию.
- **С Lumen 1.2.0** у каждого фона есть ещё два поля:
  - `variant` — `true` у автоматических вариаций (id вида `v_<движок>_<палитра>_<1|2>`, например `v_shards_plum_2`). Их около тысячи, поэтому телефону удобно показывать сначала фоны с `variant: false`, а вариации — по кнопке или поиском.
  - `base` — id движка для `p_` и `v_` фонов, у самих движков `null`.
  ```json
  {"id":"v_starpeak_copper_1","name":"Звезда над горой — Медь","category":"symbol","categoryName":"Символы и формы",
   "palette":"copper","variant":true,"base":"starpeak","params":[...]}
  ```
- Id вариаций постоянные: можно сохранять их на телефоне и показывать через `/show`.

### `GET /api/v1/backgrounds/{id}/thumbnail`
Миниатюра 384×216, JPEG.

### `POST /api/v1/backgrounds/{id}/show`
Показать фон. Все поля необязательны.
```json
{"palette":"navy","params":{"k":12},"speed":1.2,"bright":0.9}
```
- `palette` — id из `palettes` или `custom`.
- `params` — только ключи из `params` этого фона. Числа обрезаются по `min` и `max`, для `select` допустимы только значения из `options`.
- `speed` — от 0 до 2.5, `bright` — от 0.3 до 1.6.
- Снимает чёрный экран.
- Ответ: как у `/status`.

## Свои варианты («★ Мои»)

### `GET /api/v1/presets`
```json
{"presets":[{"id":"k3x9a2b","name":"Пасха — золотой крест","background":"symbol","backgroundName":"Символ в свете","palette":"gold"}]}
```

### `GET /api/v1/presets/{id}/thumbnail`
Миниатюра варианта (JPEG).

### `POST /api/v1/presets/{id}/show`
Показать сохранённый вариант. Ответ: как у `/status`.

## Управление показом

Во всех методах ниже ответ как у `/status`.

| Метод | Параметры | Что делает |
|---|---|---|
| `POST /api/v1/black` | `on`: `true` / `false` / без параметра — переключить | Чёрный экран |
| `POST /api/v1/pause` | `on`: как выше | Пауза анимации |
| `POST /api/v1/speed` | `value`: 0…2.5 | Скорость |
| `POST /api/v1/brightness` | `value`: 0.3…1.6 | Яркость |
| `POST /api/v1/transition` | `value`: 0…5 (секунды, шаг 0.1) | Плавность перехода (с Lumen 1.2.0). Неверное значение → `400` |
| `POST /api/v1/fx` | `bloom` 0…1.5, `grain` 0…1, `vig` 0…1 — любые из них | Свечение, плёнка, виньетка (с Lumen 1.2.0). Ни одного поля или не число → `400` |
| `POST /api/v1/params` | `params`: объект `{ключ: значение}` | Настройки фона, на экране, не переключая фон (с Lumen 1.2.0). Меняются плавно. Можно передать только часть ключей. Неизвестные ключи пропускаются; недопустимое значение или ни одного известного ключа → `400`; своё фото/видео → `409` |
| `POST /api/v1/custom` | `c1`, `c2`, `bg`: цвет `#rrggbb` — любые из них | Свои цвета (с Lumen 1.2.0). Включает палитру `custom` у текущего фона. Неверный цвет → `400` |
| `POST /api/v1/palette` | `id`: id палитры или `custom` | Палитра текущего фона (`409` для своего фото/видео) |

Пример: `curl -X POST -H "X-Lumen-Key: 123456" "http://192.168.1.20:47800/api/v1/black?on=1"`

Сменить слово и стиль у «Слова в свете», не переключая фон:
```bash
curl -X POST -H "X-Lumen-Key: 123456" -H "Content-Type: application/json" \
  -d '{"params":{"word":"АМИНЬ","style":"sweep"}}' http://192.168.1.20:47800/api/v1/params
```
```json
{"background":"glowword","name":"Слово в свете","category":"word","palette":"gold",
 "black":false,"paused":false,"speed":1,"brightness":1,"transition":1.2,
 "fx":{"bloom":0.6,"grain":0.35,"vig":0.45},
 "params":{"word":"АМИНЬ","style":"sweep","font":"oswald"},
 "custom":{"c1":"#ffb347","c2":"#fff2d0","bg":"#0b0604"}}
```

Свечение и виньетка: `-d '{"bloom":1.2,"vig":0.2}'` на `/api/v1/fx`. Свой цвет: `-d '{"c1":"#ff8800","bg":"#100500"}'` на `/api/v1/custom`.

**Как сделать пульт на телефоне:** один раз взять `/backgrounds` (там у каждого фона список настроек с типом, границами и вариантами) и нарисовать по нему ползунки, кнопки и поля. Текущие значения брать из `/status`, а при изменении отправлять `/params`, `/speed`, `/brightness`, `/transition`, `/fx`. Каждый ответ — новый `/status`, поэтому экран пульта можно обновлять прямо по ответу.

Плавность 2.5 секунды:
```bash
curl -X POST -H "X-Lumen-Key: 123456" -H "Content-Type: application/json" \
  -d '{"value":2.5}' http://192.168.1.20:47800/api/v1/transition
```
```json
{"background":"glowcross","name":"Светящийся крест","category":"symbol","palette":"gold",
 "black":false,"paused":false,"speed":1,"brightness":1,"transition":2.5}
```

## Экраны

### `GET /api/v1/displays`
```json
{"displays":[{"id":2779098405,"label":"Экран 1","w":1920,"h":1080,"primary":true},
             {"id":2779098406,"label":"Экран 2","w":1920,"h":1080,"primary":false}],
 "output":{"open":true,"display":2779098406,"label":"Экран 2"}}
```

### `POST /api/v1/output/open`
`display` — id экрана. Если не указан, берётся первый неосновной экран. Ответ: `{"output":{...}}`.

### `POST /api/v1/output/close`
Закрыть вывод. Ответ: `{"output":{"open":false,...}}`.

## NDI → ProPresenter

### `GET /api/v1/ndi`
```json
{"available":true,"enabled":true,"running":true,"source":"MEDIA-PC (Lumen)","name":"Lumen","size":"1080p",
 "width":1920,"height":1080,"fps":30,"measuredFps":30,"connections":1,"error":""}
```
- `available` — установлена ли библиотека NDI.
- `source` — имя источника, которое видит ProPresenter.
- `connections` — сколько программ принимают сигнал.

### `POST /api/v1/ndi`
```json
{"on":true,"size":"1080p","fps":30}
```
- `size` — `1080p` или `720p`.
- `fps` — 25, 30, 50 или 60.
- Если NDI не запустился, вернётся `503` с текстом причины.
- Ответ: как у `GET /api/v1/ndi`.

Установка самой библиотеки NDI (кнопка «Установить NDI») через API недоступна: нужно подтверждение пользователя в установщике NDI.

---

## История API

- **v1** (Lumen 1.1.0): первая версия. Пульт, фоны, варианты, экраны, NDI.
- **v1, Lumen 1.2.0:** без несовместимых изменений. В `/backgrounds` добавлены поля `variant` и `base`, фонов стало больше тысячи (id `v_...`), палитр — 17. Новые пути `POST /api/v1/transition`, `/fx`, `/params`, `/custom`; в `/status` новые поля `transition`, `fx`, `params`, `custom`.
