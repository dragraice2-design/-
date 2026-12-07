# Спиральный переход — 3D-симулятор

Интерактивный симулятор подъёма аппарата с электрическим двигателем по спирали: два экрана (ввод параметров → 3D-результат), адаптация под телефон, без внешних библиотек.

## Файлы

| Файл | Назначение |
|---|---|
| `index.html` | разметка обоих экранов |
| `style.css` | оформление и адаптивность |
| `simulation.js` | физическая модель (работает и в Node.js) |
| `app.js` | интерфейс, 3D-сцена на Canvas, анимация, график |
| `.nojekyll` | отключает обработку Jekyll на GitHub Pages |

## Публикация на GitHub Pages

1. Создайте репозиторий на github.com (кнопка **New**), например `spiral-transfer`.
2. Загрузите в него все файлы из этой папки: **Add file → Upload files**, перетащите файлы (включая `.nojekyll`) и нажмите **Commit changes**. Файлы должны лежать в корне репозитория, а не во вложенной папке.
3. Откройте **Settings → Pages**. В разделе **Build and deployment** выберите **Source: Deploy from a branch**, ветку **main** и папку **/ (root)**, нажмите **Save**.
4. Через 1–2 минуты сайт откроется по адресу `https://<ваш-логин>.github.io/spiral-transfer/`.

## Локальный запуск

Достаточно открыть `index.html` в браузере. Либо запустить сервер:

```bash
python3 -m http.server 8000   # затем http://localhost:8000
```

## Проверка физики в Node.js

```js
const { simulateMission } = require("./simulation.js");
const r = simulateMission({ initialAltitude: 300, targetAltitude: 800, dryMass: 450,
  propellant: 50, thrust: 350, isp: 1800, thrustAngle: 0, durationDays: 10, autoStop: true });
console.log(r.success, r.final.meanAltitudeKm);
```

Учебная модель: не предназначена для проектирования реальных миссий.
