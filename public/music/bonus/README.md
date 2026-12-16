# Бонусная музыка (15 секунд)

Сюда кладутся треки, которые играют во время бонуса «НЕОН-БИТ» на поверхности.
В комплекте уже есть шесть существующих композиций под **CC0 1.0 Universal**
(общественное достояние): их можно использовать в игре и коммерческих проектах
без указания авторства и без лицензионных отчислений. Указание авторов ниже
оставлено только как добрая традиция и для проверки источника.

Если `tracks.json` пуст или файл не декодируется, игра включает встроенную
синтезированную тему — фича работает в любом случае.

## Уже добавленные треки

| Файл | Композиция | Автор | Лицензия | Источник |
| --- | --- | --- | --- | --- |
| `neon-sign-circuit.ogg` | Neon Sign Circuit | MintoDog | CC0 1.0 | https://opengameart.org/content/neon-sign-circuit |
| `space-city.ogg` | Space City | MintoDog | CC0 1.0 | https://opengameart.org/content/space-city |
| `midnight-drive.ogg` | Midnight Drive | congusbongus | CC0 1.0 | https://opengameart.org/content/midnight-drive |
| `night-prowler.ogg` | Night Prowler | section31 | CC0 1.0 | https://opengameart.org/content/night-prowler |
| `neon-hyperdrive.mp3` | Neon Hyperdrive | Adiutorium | CC0 1.0 | https://opengameart.org/content/neon-hyperdrive |
| `dark-city.mp3` | Dark City | James Gargette (cinameng) | CC0 1.0 | https://opengameart.org/content/dark-city-0 |

Пояснения:

- **CC0 1.0 Universal** — автор добровольно отказался от прав на произведение
  в пользу общественного достояния. Attribution не требуется.
- «Neon Sign Circuit» — зацикленная техно-тема для гонок; есть версия
  145 BPM и «climax» 160 BPM. В папке лежит версия 145 BPM.
- «Space City» — синтвейв для городской темы, зациклен, 115 BPM.
- «Midnight Drive» — синтвейв, сделанный в milkytracker.
- «Night Prowler» и «Dark City» — тёмная киберпанк-атмосфера.
- «Neon Hyperdrive» — быстрая футуристичная тема.

## Формат `tracks.json`

`tracks.json` — обычный JSON. Можно использовать короткую или полную запись:

```json
{
  "tracks": [
    "neon-sign-circuit.ogg",
    {
      "file": "chrome-rain.ogg",
      "title": "Chrome Rain",
      "artist": "—",
      "license": "CC0 1.0 Universal",
      "source": "https://example.org/track"
    }
  ]
}
```

Поля:

- `file` — имя файла внутри этой папки (`public/music/bonus/`). Вложенные
  папки тоже работают: `"synth/chrome-rain.ogg"`.
- `title`, `artist`, `license`, `source` — необязательные подписи для отладки,
  консоли и документации. Игра гарантированно использует только `file`.

Поддерживаются форматы, которые декодирует браузер: `.mp3`, `.ogg`, `.wav`,
`.m4a`. Короткий файл автоматически зацикливается на время бонуса.

## Как добавить свой трек

1. Скопируйте аудиофайл в `public/music/bonus/`.
2. Добавьте его имя в массив `tracks` в `tracks.json`.
3. Перезапустите `start.bat` (Vite отдаёт папку `public/` как `/music/bonus/`).

Если файл не найден или не декодируется, игра пишет предупреждение в консоль
и переключается на встроенную тему, поэтому бонус не ломается.

## Где брать ещё легальную музыку

- **OpenGameArt.org** — раздел Music; фильтр лицензии **CC0**. У каждой
  страницы видно поле `License(s)` и прямые ссылки на файлы (откуда взяты
  треки выше).
- **Free Music Archive** — фильтруйте по **CC0** (осторожно: у многих треков
  там CC BY / CC BY-SA, то есть требуется атрибуция).
- **ccMixter** — ремиксы под Creative Commons; проверяйте конкретную лицензию.
- **Pixabay Music** — бесплатно по Pixabay Content License, но это **не**
  общественное достояние: автор сохраняет права, хотя использование в игре
  обычно разрешено. Для полного отсутствия копирайта выбирайте CC0.

> Важно: «бесплатно» и «royalty-free» не всегда значит «без копирайта».
> Полностью свободны только **CC0 / Public Domain**. Всегда сохраняйте
> ссылку на страницу трека и текст лицензии рядом с файлом.
