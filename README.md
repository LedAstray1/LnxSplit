# LiveSplit-Linux

Независимый прототип десктопного таймера для Linux. Не является официальной сборкой LiveSplit. Версия 0.1.0 — исходники, а не готовый бинарник.

## Запуск на Linux

Установите Rust (stable, не ниже 1.97 для WASM-runtime), Node.js 20+ и зависимости Tauri 2. На Debian/Ubuntu:

```sh
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libx11-dev libxcb1-dev
npm install
npm run dev
```

Для других дистрибутивов: https://v2.tauri.app/start/prerequisites/
Для сборки пакетов: `npm run build`. Пакеты сохраняются в `src-tauri/target/release/bundle/` при успешной сборке.

## Управление

Правый клик на окне открывает единственное меню управления. Горячие клавиши по умолчанию:

| Действие | Клавиша |
|---|---|
| Старт / сплит | F8 |
| Сброс (с сохранением попытки в истории движка) | F9 |
| Отменить сплит | F10 |
| Пропустить сплит | F11 |
| Пауза / продолжить | F7 |

В Settings можно попробовать включить глобальные клавиши на X11. Wayland пока использует только локальные клавиши; управление глобальными хоткеями через портал или композитор — будущая задача. Режим поверх окон зависит от композитора. Перемещение — левой кнопкой, размер — за края.

Open Splits / Save Splits используют нативные диалоги и parser/saver livesplit-core. Сброс сохраняет попытку в памяти; для записи на диск используйте Save Splits. Перед заменой рана или выходом сохраните файл вручную. Не используйте единственный экземпляр важных сплитов для тестирования этой версии.

Edit Splits открывает отдельный редактор GTK3, использующий Run Editor livesplit-core. Можно создать маршрут с пустого таймера, редактировать названия и времена, добавлять, удалять и перемещать сегменты, назначать иконки и управлять сравнениями. Изменения применяются только по OK; Cancel оставляет исходный ран неизменным. Для записи на диск используйте Save Splits.

**Edit Layout** открывает нативный GTK Layout Editor. Добавляйте компоненты через `+`, удаляйте через `−`, меняйте порядок стрелками либо перетаскиванием. Поддерживаются Title, Splits, Timer, Detailed Timer, Previous Segment, Sum of Best, Separator и Blank Space, включая повторяющиеся компоненты. Меню `+` сгруппировано по категориям. Добавление, удаление, перестановка и настройки компонентов сразу отображаются в главном окне. OK применяет изменения и сохраняет лейаут; Cancel восстанавливает исходное состояние. Вложенный Layout Settings имеет отдельную отмену: Cancel возвращает черновик внешнего редактора. Set Size и Horizontal пока недоступны.

Кнопка Layout открывает нативное окно Layout Settings с вкладкой Layout и отдельной вкладкой каждого компонента в порядке списка. Двойной щелчок по компоненту сразу открывает его вкладку. Не реализованные настройки пока представлены пустыми страницами. Слайдеры, флажки и списки обновляют предпросмотр сразу, а цвет и шрифт — после подтверждения системного диалога выбора. Настройки каждого экземпляра независимы, сохраняются в JSON; доступны фон, метод времени, формат, высота, цвет, градиенты, размеры десятичных цифр, а у Detailed Timer — второй таймер сегмента, сравнения, шрифты, иконка и название сплита. Данные времени сегментов, сравнений и семантического цвета основного таймера вычисляются через livesplit-core. Цвет Ahead/Behind меняется во время текущего сегмента в зависимости от основного сравнения, а не только при завершении сплита. В Detailed Timer используются короткие названия сравнений (PB, Best и др.) и компактно расположенные значения. Поддерживаемые скалярные параметры импортируются из исходного XML, оставшиеся сохраняются в оригинале. Глобальная вкладка Layout и другие компоненты будут реализованы позже.

**Open Layout** принимает собственный JSON (включая старый формат) и файлы LiveSplit `.lsl`. Импортируются состав и порядок поддерживаемых компонентов, исходные XML-настройки сохраняются для дальнейшей реализации; неизвестные компоненты сохраняются в редакторе, но не отображаются таймером. Горизонтальные лейауты пока отображаются вертикально. **Save Layout** сохраняет в собственный JSON; экспорт `.lsl` ещё не реализован.

## Браузерный предпросмотр

```sh
npm run preview
```

Откройте http://localhost:4173. Здесь используется отдельный демонстрационный JS-движок, а не livesplit-core. Он предназначен только для проверки внешнего вида и взаимодействия. Импорт .lss в демо ограничен основными полями, чтобы не рисковать историей, экспорт .lss отключён. Нативное приложение использует Rust-движок, а не демонстрационный движок.

## Проверка

```sh
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

JS-тесты проверяют формат времени, старт/сплит/пропуск/отмену/паузу/сброс, сохранение результатов при переименовании. Rust-тесты проверяют базовый цикл таймера и round-trip LSS. Rust и системный WebKit отсутствовали в среде разработки, а браузерный бинарник оказался недоступен. Поэтому нативная сборка, интеграционные тесты и визуальный браузерный тест ещё не выполнены.

## Архитектура

- Rust + Tauri 2 — нативное окно и команды.
- livesplit-core 0.13.0 — основной таймер, парсер/сохранение, сравнения.
- HTML/CSS/ES modules — компактный UI без внешних JS-зависимостей. В первой итерации выбран простой frontend вместо React, чтобы избежать лишней сборки и сохранить возможность автономного preview.
- Отдельный JS-движок только для изолированной демонстрации.

## Следующие этапы

1. Собрать приложение на реальном Linux и проверить реальные файлы .lss, хоткеи, управление окном.
2. Проверить нативный Run Editor на реальных LSS, добавить подтверждение несохранённых изменений и восстановление последнего файла.
3. Расширить импорт .lsl до настроек компонентов, добавить компоненты графика, детальный таймер, split grouping/subsplits и иконки.
4. Реализовать Wayland hotkeys, настраиваемые горячие клавиши и проверить compositor-specific особенности.
5. Реализовать autosplitter runtime, внешний протокол таймера, Game Time и load removal, проверить совместимость с Portal 2 Linux.
6. Проверить лицензии зависимостей и наименование перед распространением.

Upstream: https://github.com/LiveSplit/livesplit-core

### Обновление основного окна

- При запуске без сплитов — горизонтальное окно 256×56, только таймер.
- После открытия или создания рана окно расширяется до 320×420; последний сплит закреплён отдельно от прокручиваемой части. Полоса прокрутки скрыта.
- На десктопе контекстное меню реализовано непосредственно через GTK3 с нативными подменю Control, Compare Against и Timing Method. В браузере предусмотрен отдельный hover-submenu.
- Внешний вид нативного меню зависит от системной GTK-темы.
- Редакторы и настройки открываются отдельными нативными GTK-диалогами и не изменяют размер пустого окна таймера.
- JS-тесты покрывают компактный режим, десятичную точку и закреплённый сплит. Поведение нативного popup на Wayland/X11 требует проверки на реальном Linux.

### Исправления меню и системная тема

- Контекстное меню создаётся непосредственно из события GDK правой кнопки на WebKitGTK. Оно не использует прежний Tauri/Muda popup, который мог оставлять захват ввода после переключения окон.
- GTK самостоятельно закрывает меню; на деактивации/скрытии ссылка очищается, при повторном открытии старый popup снимается. Не закрываем меню из-за focus-out родительского окна: нормальное открытие popup тоже может временно увести фокус. Обрабатываем реальную потерю внешнего захвата, игнорируя внутренние переходы в подменю.
- Левый клик в таймере не запускает выделение текста, а WebKit-специфичные свойства отключают выделение даже на старых версиях GTK.
- Edit Splits, Edit Layout и Settings теперь отдельные GTK3 диалоги с системными виджетами. Браузерный preview сохраняет HTML-редакторы как независимый режим.
- Нативный код не собран в этой среде (нет Cargo). Для проверки на реальном Linux: открыть меню, Alt+Tab в другое приложение, вернуться; открыть снова, переместить окно левой кнопкой, повторить с открытым подменю. Проверить также Escape и создание/отмену каждого диалога.


### Исправление закрытия меню и разделителей

- Удалён прежний parent focus-out watchdog (закрывал popup при его собственной смене фокуса).
- До popup отображаются только пункты, а не сам GTK Menu. Принудительное закрытие вызывает deactivation/popdown; cleanup реагирует на внешний разрыв захвата, игнорируя обычный захват кнопки и переходы в подменю.
- Разделители получают контрастную одно-пиксельную линию на основе цвета текста текущей GTK-темы, с прозрачностью 40%. Остальные виджеты не переоформляются.
- На реальном Linux проверить короткий ПКМ, удержание ПКМ/отпускание, наведение в подменю, Escape, Alt+Tab и повторное открытие; проверить визуальную контрастность на светлой и тёмной схемах. Rust-тест классификации захвата добавлен, но не запускался в среде без Cargo.


### Нативный Splits Editor

- Нативные вкладки Real Time и Game Time с редактированием ячеек двойным щелчком: накопленное время, время сегмента, лучший сегмент и пользовательские сравнения.
- Вставка выше/ниже, удаление, перемещение выбранных строк. Иконка игры выбирается нажатием на изображение, иконка сегмента — двойным щелчком в столбце Icon. Форматы BMP, JPG, GIF, JPEG, PNG. Кнопки управления расположены слева.
- Добавление, импорт PB из другого LSS, переименование и удаление пользовательских сравнений.
- Additional Info: платформа, регион, Speedrun.com Run ID, эмулятор.
- Other…: Clear History, Clear Times, Clean Sum of Best. Используются функции Run Editor из livesplit-core 0.13.0; очистка требует подтверждения.
- Внешний вид определяется системной GTK-темой. Расширенные метаданные speedrun.com и привязка layout ещё не подключены. Браузерный предпросмотр сохраняет упрощённый редактор.
- Проверка на Linux: открыть копию LSS, изменить время в обеих вкладках, вставить/переместить сплиты, добавить и удалить сравнение, отменить и повторно открыть редактор; проверить подтверждение очистки истории и сохранение через Save Splits. Нативная сборка и Rust-тесты не запускались в среде без Cargo.

- Таблица выделяет конкретную ячейку одним щелчком, используя цвета выделения системной GTK-темы. Ctrl/Shift выделяют несколько ячеек в одном столбце для групповых операций над сегментами, стрелки перемещают выделение. Редактирование ячейки и выбор иконки сегмента начинаются только двойным щелчком. Delete очищает выбранные ячейки в любом столбце (иконка, имя, времена, сравнения); сегменты не удаляются. Времена очищаются для активного Timing Method, а связанные времена пересчитывает livesplit-core. Ядро может восстановить Best Segment из Personal Best; при наличии истории перед её потенциальным изменением показывается подтверждение. Убрана отдельная GTK-обводка фокуса вокруг строки. Вертикальная и горизонтальная сетка получает контрастный цвет из GTK-темы.

### Поиск игр, категорий и автосплиттеров
- Game Name: ввод текста запускает поиск игр в публичном API speedrun.com (до 50 совпадений). Стрелка справа открывает выпадающий список; пустой запрос показывает первую страницу. Ручной ввод остаётся доступен.
- Run Category: после выбора игры загружаются её категории забегов (per-game); их можно фильтровать или выбирать из списка. Имена в импортированном LSS автоматически сопоставляются по точному совпадению.
- Запросы HTTPS выполняются в фоне с задержкой 400 мс для ввода, тайм-аутами и защитой от устаревших результатов. Передаётся только поисковый текст/идентификатор игры, без истории забегов. Требуется интернет; при недоступности сервиса сохраняется ручной ввод.
- Реестр Auto Splitters загружается из официального LiveSplit.AutoSplitters.xml на GitHub. Сопоставление по названию или алиасу, приоритет WASM/AutoSplittingRuntime при нескольких совпадениях. Выводится описание из реестра; загрузка и запуск выполняются только по Activate (либо при восстановлении уже разрешённого локального скрипта).
- Правый клик по иконке игры или ячейке Icon показывает Set Icon / Remove Icon; удаление недоступно для пустой иконки. Двойной клик по Icon остаётся прямым выбором файла.
- Новые зависимости: ureq (HTTPS/TLS), roxmltree (разбор XML). Rust-тест сопоставления записей добавлен. Проверка нативного интерфейса и live-запросов потребуется на Linux после сборки.

### Активация Auto Splitter
- Activate скачивает модуль по HTTPS из реестра в `~/.local/share/io.github.livesplitlinux.timer/autosplitters/<game>/script-<hash>.wasm` (или XDG_DATA_HOME); при наличии WASM ему отдаётся приоритет. Файлы других форматов сохраняются, но ASL/DLL не выполняются на Linux.
- Модуль загружается посредством актуального livesplit-auto-splitting из официального Git-репозитория, зафиксированного на ревизии `77f3a1d668c2a96a914a5bf392dd4de60df2853f`. Фоновый рантайм связан с тем же livesplit-core Timer; старт, сплит, сброс, Game Time, пауза и переменные не имитируются отдельным таймером. Неподдерживаемый или повреждённый модуль показывает ошибку, а не статус Active.
- Activate меняется на Deactivate при успешной инициализации модуля. Настройки выбираются из зарегистрированных скриптом булевых параметров (другие типы в GTK-интерфейсе пока не отображаются). Изменение настроек перезагружает модуль с новыми значениями. Состояние активации и настройки сохраняются в settings.json на игру после OK. Cancel оставляет прежний рантайм; загруженный файл остаётся в папке данных.
- При открытии сплитов восстановление включённого ранее локального WASM выполняется без загрузки нового файла. Таймер не принимает команды во время открытого редактора, а скрипт не управляет другой игрой.
- Website открывает официальный Website из XML или корень репозитория GitHub, полученный из URL загрузки.
- Проверка на Linux: Activate → дождаться Deactivate → Settings → OK; запустить игру и проверить старт/сплиты/Game Time. Проверить Cancel, Deactivate, повторное открытие LSS и невалидный WASM. Portal 2 может требовать SAR, а также подходящий runtime/права чтения памяти процесса. Не нужно запускать таймер с root.
- Исправление совместимости WASM: опубликованный ASR 0.1.0 заменён на закреплённую Git-ревизию с поддержкой `process_get_memory_range_count`, адресов, размеров и флагов диапазонов памяти. Обновлены адаптер таймера, инициализация, тик и чтение настроек. Для первой сборки нужен интернет и актуальный Rust (не ниже 1.97); при необходимости выполните `rustup update stable`. Добавлен регрессионный WASM-тест импорта четырёх функций. Нативный тест и проверка конкретной игры ещё не выполнены (в среде нет Cargo). 

### Splits component settings
Open **Edit Layout**, double-click Splits or use **Layout** and choose its tab.
Each Splits component has its own background, visible row count, upcoming
splits, separators, final split pinning, empty rows, row height and two-row mode;
split name colors, icon visibility and size, delta/time formatting, and editable
columns. Columns can be added, renamed, reordered and removed, with independent
comparison and timing method. Changes preview live and are only saved after the
outer editor is confirmed. The timer window remains neutral by default.
The timer window automatically changes height to fit Total Splits (including
empty slots), the row height, and other layout components. Manual resizing
remains available. Legacy LSL Splits settings and supported column types are
imported where recognized, with original XML retained for unsupported fields.

### Subsplits component
Add **List → Subsplits** in the Layout Editor. The underlying LSS is unchanged.
Consecutive dash-prefixed split names form a section ending at the next
ordinary split (or a split with an explicit section name). For example:

```
-Doors
-Buttons
{Team Building} Laser
-Bridge
{Mass and Velocity} Exit
Finish
```

The section can be collapsed, expanded in context, or always expanded. Its
header can show the section's comparison duration and a live section timer,
with independent colors, accuracy and timing method. The same editable
columns and layout settings as Splits remain available, including fixed
Total Splits, padding and a pinned final split. The native editor updates the
window height directly on GTK's main thread during numeric entry or slider
changes; cancelling the outer editor restores the original window size.
Legacy Subsplits DLL entries are imported as a distinct component, retaining
their original XML for settings that are not yet recognized.

The default layout contains Title (without attempt count), Subsplits (8 displayed rows), and Timer. Previous Segment and Sum of Best can be added manually. To reset an existing layout, use Open Layout and select `examples/default-layout.json`. Splits defaults to 10. Both list components use a transparent background by default. Scroll the list
with the wheel or touchpad to inspect earlier or later entries. The final
split stays pinned and the next split returns to the current-run viewport.
Numeric columns share content-sized widths, leaving space for names.

Subsplits starts without thin separators. The list uses native pixel scrolling
with the scrollbar hidden. Contextual Subsplits expands only the browsed section during manual scrolling,
keeping the other groups collapsed. The browse cursor moves with fractional
wheel deltas and follows the current split again on the next split/reset.
The section header shows its timer first and the comparison duration second;
a positive overrun replaces the duration once the whole section is slower.
Always Hide Subsplits remains collapsed during scrolling.

Split and section comparison times include minutes even below one minute (0:35); clocks and deltas retain their own formatting. Fill controls group color swatches and the fill mode in one row, hiding unnecessary colors without discarding their values.
