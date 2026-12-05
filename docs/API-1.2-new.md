# Lumen Remote API — что нового в Lumen 1.2.0

Короткая шпаргалка для пульта (ProChurch Control). Полное описание — в `API.md` репозитория Lumen.

## Основы (как раньше)

- Адрес: `http://<ip-компьютера>:47800`
- Заголовок с кодом: `X-Lumen-Key: 123456` (6 цифр, видны в Lumen → вкладка «Вывод»)
- Тело POST — JSON, заголовок `Content-Type: application/json`
- Ошибки: `{"error":"текст"}` с кодом `400` (неверное значение), `401` (код), `404`, `409`
- **Каждый POST ниже отвечает полным `/status`**, поэтому экран пульта можно обновлять прямо по ответу

## Как понять, что новые функции есть

`GET /api/v1/ping` → `{"app":"Lumen","version":"1.2.0","api":1}`.
Если `version` ≥ `1.2.0` или в `/status` есть поле `transition`, новые пути работают. На старом Lumen они вернут `404`, тогда пульт просто прячет эти ползунки.

## Новые поля в `GET /api/v1/status`

```json
{
  "background": "glowword", "name": "Слово в свете", "category": "word", "palette": "gold",
  "black": false, "paused": false, "speed": 1, "brightness": 1,
  "transition": 1.2,
  "fx": {"bloom": 0.6, "grain": 0.35, "vig": 0.45},
  "params": {"word": "ИИСУС", "style": "glow", "font": "oswald"},
  "custom": {"c1": "#ffb347", "c2": "#fff2d0", "bg": "#0b0604"},
  "output": {"open": false, "display": null, "label": null}
}
```

| Поле | Что это |
|---|---|
| `transition` | Плавность перехода, секунды (0 = резко) |
| `fx.bloom` | Свечение, 0…1.5 |
| `fx.grain` | Плёнка (зерно), 0…1 |
| `fx.vig` | Виньетка, 0…1 |
| `params` | Текущие настройки фона на экране (для своего фото/видео — `{}`) |
| `custom` | Свои цвета: `c1` свет, `c2` блик, `bg` фон |

## Новые пути

### 1. Плавность — `POST /api/v1/transition`
```json
{"value": 2.5}
```
От 0 до 5 секунд, шаг 0.1. Действует на всё: смену фона, настройки, цвет, скорость, яркость, чёрный экран, паузу.
UI: ползунок 0…5, подпись «Резко» при 0, иначе «2.5 с».

### 2. Свечение, плёнка, виньетка — `POST /api/v1/fx`
```json
{"bloom": 1.2, "grain": 0.2, "vig": 0.3}
```
Можно передать любое одно или несколько полей. Общие для всех фонов.
UI: три ползунка, показывать в процентах (`Math.round(v*100)+'%'`).

### 3. Настройки текущего фона — `POST /api/v1/params`
```json
{"params": {"word": "АМИНЬ", "style": "sweep"}}
```
Меняет настройки фона, который сейчас на экране, без переключения. Числа меняются плавно. Можно передать только часть ключей.
- Недопустимое значение или ни одного известного ключа → `400`
- Своё фото/видео на экране → `409`

**Откуда брать список настроек:** `GET /api/v1/backgrounds` → у фона массив `params`:
```json
{"key":"word","label":"Слово","type":"text","default":"ИИСУС"}
{"key":"style","label":"Стиль","type":"select","options":[{"value":"glow","label":"Свечение"},{"value":"outline","label":"Контур"}],"default":"glow"}
{"key":"glow","label":"Свечение","type":"range","min":0.3,"max":1.5,"step":0.05,"default":1}
```
- `range` → ползунок (`min`, `max`, `step`)
- `select` → кнопки (`options`: `value` + `label`)
- `text` → поле ввода (слово, имена и т. п.)

Текущие значения — из `status.params`. Так один экран пульта подходит ко всем 1102 фонам.

### 4. Свои цвета — `POST /api/v1/custom`
```json
{"c1": "#ff8800", "c2": "#fff2d0", "bg": "#100500"}
```
Любые из трёх, формат строго `#rrggbb`. Включает палитру `custom` у текущего фона.
UI: три выбора цвета «Свет», «Блик», «Фон».

## Также новое в `/backgrounds`

У каждого фона появились поля:
- `variant: true` — одна из 980 автоматических вариаций (id `v_...`). Удобно показывать сначала фоны с `variant: false`, а вариации — по кнопке или через поиск.
- `base` — id исходного фона для `p_…` и `v_…` (у самих исходных `null`).

Фонов стало 1102, палитр — 17 (новые: `amber`, `teal`, `plum`, `copper`, `pearl`, `ocean`, `wine`).

## Пример (JavaScript)

```js
const LUMEN = 'http://192.168.1.20:47800/api/v1', KEY = '123456';
async function lumen(path, body) {
  const r = await fetch(LUMEN + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Lumen-Key': KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.status);
  return j; // всегда свежий status
}

await lumen('/transition', { value: 2 });
await lumen('/fx', { bloom: 1.1 });
await lumen('/params', { params: { word: 'АМИНЬ' } });
await lumen('/custom', { c1: '#ff8800' });
```

Совет: ползунки отправлять не чаще ~10 раз в секунду (throttle ~100 мс), а на отпускание — финальное значение.
