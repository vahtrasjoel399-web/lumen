# Lumen — живые фоны для служения

В папке три части:

- `site/index.html`: сайт со скачиванием (лендинг).
- `site/app/`: само приложение. Работает и в браузере, и внутри программы.
- `main.js`, `preload.js`, `package.json`, `build/`: программа для компьютера (Electron) и установщики.

## 1. Залить на GitHub

1. Создай на GitHub репозиторий с названием **`lumen`** в аккаунте `vahtrasjoel399-web`. Если название будет другим, поменяй `repo` в `package.json` и ссылки в `site/index.html`.
2. Залей туда всё содержимое этой папки:

```bash
cd lumen
git init
git add .
git commit -m "Lumen 1.0.0"
git branch -M main
git remote add origin https://github.com/vahtrasjoel399-web/lumen.git
git push -u origin main
```

## 2. Собрать установщики (.exe и .dmg)

Установщики собирает сам GitHub: Windows-версию на Windows, Mac-версию на Mac. Чтобы запустить сборку, поставь тег версии:

```bash
git tag v1.0.0
git push origin v1.0.0
```

Через 10–15 минут во вкладке **Releases** появятся `Lumen-Setup.exe`, `Lumen-mac-arm64.dmg` (Mac M1–M4) и `Lumen-mac-x64.dmg` (Mac на Intel). Кнопки на сайте всегда ведут на последнюю версию.

Новая версия: поменяй `version` в `package.json` (например, на 1.0.1), сделай commit и поставь тег `v1.0.1`.

## 3. Сайт на Vercel

Vercel → Add New Project → импортируй репозиторий `lumen` → в **Root Directory** укажи `site` → Deploy.

- `https://твой-проект.vercel.app/`: лендинг со скачиванием.
- `https://твой-проект.vercel.app/app/`: веб-версия (сохранение видео работает в Chrome и Edge).

## NDI → ProPresenter (живой фон без файлов, Windows)

1. Lumen → вкладка «Вывод» → **«Установить NDI»**. Это нужно один раз: скачается официальный NDI Runtime (около 11 МБ), подтверди установщик.
2. После установки NDI включится сам. Источник называется «ИМЯ-ПК (Lumen)».
3. ProPresenter → Settings → Inputs → «+» → Device → выбери «ИМЯ-ПК (Lumen)».
4. При первом запуске Windows спросит про доступ к сети — разреши для частных сетей.

NDI® — зарегистрированный товарный знак Vizrt NDI AB.

## Пульт с телефона

Lumen → «Вывод» → «Пульт с телефона». Там показаны адрес и 6-значный код. Телефон и компьютер должны быть в одной сети. Для разработчиков: [API.md](API.md).

## Документация

- [CLAUDE.md](CLAUDE.md) / [AGENTS.md](AGENTS.md) — правила для тех, кто меняет код (что нельзя ломать, как проверять).
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — как устроена программа.
- [API.md](API.md) — Remote API v1.
- [CHANGELOG.md](CHANGELOG.md) — что менялось в версиях.

## Запустить у себя без сборки

```bash
npm install
npm start
```

## Подпись

Программа не подписана платными сертификатами Microsoft ($200–400 в год) и Apple ($99 в год). Поэтому при первом запуске Windows покажет «Windows защитила ваш компьютер», а Mac попросит подтвердить запуск в «Конфиденциальность и безопасность». Инструкция есть на сайте. Если купить сертификаты, их можно добавить в GitHub Secrets, и предупреждения пропадут.
