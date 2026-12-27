# LnxSplit

Независимый прототип десктопного таймера для Linux. Не является официальной сборкой LiveSplit. Версия 0.1.0 — исходники, а не готовый бинарник.

Название приложения, исполняемого файла (`lnxsplit`) и пакетов — LnxSplit. Старый технический идентификатор `io.github.livesplitlinux.timer` намеренно сохранён, чтобы продолжали работать накопленные настройки, layouts, последние сплиты и загруженные автосплиттеры. Разрешение на чтение памяти привязано к конкретному бинарнику, поэтому для нового исполняемого файла его может понадобиться включить повторно. Исходник иконки — `src-tauri/icons/icon.svg`.

## Запуск на Linux

Установите Rust (stable, не ниже 1.97 для WASM-runtime), Node.js 20+ и зависимости Tauri 2. На Debian/Ubuntu:

```sh
sudo apt update
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libx11-dev libxcb1-dev
npm install
npm run dev
```

`npm run dev` запускает Tauri без временного HTTP-сервера (`tauri dev --no-dev-server`): интерфейс встраивается в исполняемый файл. Это позволяет безопасно перезапустить приложение после изменения разрешения на чтение памяти, не теряя сервер на 127.0.0.1. Если запускаете напрямую через Cargo Tauri CLI, используйте `cargo tauri dev --no-dev-server`. При переходе со старого HTTP-режима локально сохранённый Layout может не перенестись из-за смены origin WebView; сохраните его в `.lnxl` и откройте после обновления. В случае нестандартного запуска с dev-сервером Restart now заменяется на Close LnxSplit с инструкцией по повторному запуску.

Для других дистрибутивов: https://v2.tauri.app/start/prerequisites/
## Сборка Linux-релиза (AppImage, DEB, RPM)

В корне проекта, после установки зависимостей и Rust:

```sh
npm install
npm run build:linux
```

Отдельные форматы: `npm run build:appimage`, `npm run build:deb`, `npm run build:rpm`.
Результаты Tauri помещает в `src-tauri/target/release/bundle/appimage/`, `deb/` и `rpm/` соответственно (при заданном Cargo target-dir путь может отличаться). Для Ubuntu/Debian на машине сборки дополнительно установите `patchelf rpm libfuse2` (Ubuntu 24.04+ — `libfuse2t64` вместо `libfuse2`, если применимо). На других дистрибутивах смотрите системные зависимости Tauri по ссылке выше.

Для максимально совместимой версии x86_64 используйте Ubuntu 22.04 как базовую машину сборки. Более новая система может повысить минимальную версию glibc. AppImage переносим между многими дистрибутивами, но не гарантированно работает на абсолютно всех Linux/архитектурах; ARM64 требует отдельной сборки.

Также добавлен GitHub Actions workflow **Build Linux packages**, который запускается **только вручную** (Actions → Build Linux packages → Run workflow). Он собирает все три формата на Ubuntu 22.04, проверяет наличие файлов и публикует их в артефактах запуска, без автоматических релизов или сборки при push. GitHub Runner должен иметь доступ к npm, crates.io и GitHub для зависимостей. После успешной сборки можно вручную приложить готовые файлы к GitHub Release.

### Установка и запуск

- AppImage: в файловом менеджере откройте Properties → Permissions и разрешите исполнение файла (или `chmod +x /путь/к/LnxSplit.AppImage`). Затем запускайте двойным кликом. Если системе не хватает FUSE, установите совместимую библиотеку FUSE 2 по инструкции вашего дистрибутива. Не запускайте AppImage от root.
- Debian/Ubuntu: `sudo apt install ./имя-пакета.deb` (APT использует формат DEB; расширения .apt для установщика нет).
- Fedora/RHEL-подобные системы: `sudo dnf install ./имя-пакета.rpm`. После установки запускайте LnxSplit из меню приложений.

Для автосплиттеров, читающих память других процессов, предпочтительны DEB/RPM или обычная сборка из исходников: в AppImage исполняемый файл находится внутри временного образа, поэтому выдача постоянной file capability недоступна. Таймер и автосплиттеры, которым не требуется это разрешение, могут работать в AppImage. В установленных пакетах разрешение выдаётся только по явному запросу через Settings; пакет не активирует его автоматически. Для настройки требуются системные утилиты libcap и PolicyKit (например, `libcap2-bin` на Debian/Ubuntu, `libcap` на Fedora; при необходимости установите `pkexec`/PolicyKit и графический агент авторизации).

## Управление

Правый клик на окне открывает единственное меню управления. Горячие клавиши по умолчанию:

| Действие | Клавиша |
|---|---|
| Старт / сплит | F8 |
| Сброс (с сохранением попытки в истории движка) | F9 |
| Отменить сплит | F10 |
| Пропустить сплит | F11 |
| Пауза / продолжить | F7 |

В **Settings** доступны сочетания клавиш, профили, глобальные хоткеи на X11, защита от двойного нажатия, задержка горячих клавиш, фильтр активных сравнений, Simple Sum of Best Calculation, Warn on Reset if Better Times, Always on Top и частота обновления интерфейса. Сочетание назначается нажатием на поле и вводом клавиш; Clear удаляет назначение. Профиль Default сохраняет прежние F7–F11. Глобальные комбинации X11 резервируются для приложения; поддержка геймпадов пока отсутствует, DPI обрабатывает GTK.

В X11 и XWayland окно таймера непрозрачно: общая настройка Opacity не применяется, но её значение сохраняется для нативного Wayland. Прозрачность отдельных компонентов относительно фона Layout остаётся доступной.

В нативном Wayland глобальные хоткеи и Always on Top недоступны. Блок **Display Backend** доступен только в сессии Wayland; в обычном X11 он не показывается. В верхнем блоке Settings **Display Backend** можно включить **Use XWayland**, сохранить настройки и перезапустить программу. Переключатель сохраняется сразу, без повторного подтверждения. Для X11 и XWayland автоматически отключается DMA-BUF-рендерер WebKitGTK (`WEBKIT_DISABLE_DMABUF_RENDERER=1`), если пользователь не указал собственные параметры рендера. Композитинг не отключается принудительно. Нативный Wayland не затронут. После аварийного завершения принудительного XWayland-запуска следующий запуск возвращается в Wayland. Если окно не отрисовывается, запустите бинарник с `--native-wayland` либо измените `forceXwayland` на `false` в файле настроек. Возможность получать глобальные хоткеи поверх нативных Wayland-приложений и удерживать окно сверху зависит от композитора. Настройка не меняет системную сессию.

Настройки приложения хранятся в `${XDG_CONFIG_HOME:-$HOME/.config}/io.github.livesplitlinux.timer/settings.json`. Always on Top переносится из прежнего Layout при первом запуске обновления; далее импорт Layout не изменяет этот параметр.

Settings → Auto Splitting → **Allow LnxSplit to read memory** выдаёт текущему исполняемому файлу capability CAP_SYS_PTRACE через графическую авторизацию PolicyKit (`pkexec setcap CAP_SYS_PTRACE=+eip <executable>`). Это разрешение даёт доступ к памяти других процессов, поэтому включайте его только при необходимости и только для доверенной сборки. Если PolicyKit недоступен, диалог показывает точную команду `sudo setcap` для терминала. После выдачи или удаления capability диалог предлагает Restart now (перезапуск) или Restart later (продолжить работу и сохранить остальные изменения перед перезапуском); при пересборке или обновлении файла разрешение может потребоваться выдать повторно. Не запускайте сам таймер от root. В Edit Splits при активации автосплиттера без capability предлагается открыть выделенную настройку; активацию можно продолжить без неё, но предупреждение останется.

Последний успешно открытый или сохранённый файл .lss запоминается в `last-splits.json` рядом с settings.json. При следующем запуске восстанавливается его содержимое и ранее активированный автосплиттер. Close Splits очищает запомненный путь; несохранённый новый маршрут не восстанавливается. Если файл недоступен, таймер запускается пустым и сообщает об ошибке.

Перемещение — левой кнопкой, ширина — за левый или правый край; высота блокируется GTK и обновляется автоматически при изменении компонентов Layout.

Open Splits / Save Splits используют нативные диалоги и parser/saver livesplit-core. Сброс сохраняет попытку в памяти; для записи на диск используйте Save Splits. Перед заменой рана или выходом сохраните файл вручную. Не используйте единственный экземпляр важных сплитов для тестирования этой версии.

Edit Splits открывает отдельный редактор GTK3, использующий Run Editor livesplit-core. Можно создать маршрут с пустого таймера, редактировать названия и времена, добавлять, удалять и перемещать сегменты, назначать иконки и управлять сравнениями. Изменения применяются только по OK; Cancel оставляет исходный ран неизменным. Для записи на диск используйте Save Splits. После создания маршрута компактный таймер автоматически разворачивается в настроенный Layout. Close Splits закрывает текущий маршрут и возвращает компактный таймер, сохраняя настройки Layout; при несохранённых изменениях предлагается сохранить их, а активную попытку нужно сначала сбросить.

**Edit Layout** открывает нативный GTK Layout Editor. Новые компоненты добавляются в конец списка через `+`, удаляйте через `−`, меняйте порядок стрелками либо перетаскиванием. Поддерживаются Title, Splits, Subsplits, Timer, Detailed Timer, Comparison Time, Current Comparison, Delta, Possible Time Save, Previous Segment, Run Prediction, Sum of Best, Text, Total Playtime, World Record, Graph, Separator и Blank Space, включая повторяющиеся компоненты. Меню `+` сгруппировано по категориям. Добавление, удаление, перестановка и настройки компонентов сразу отображаются в главном окне. OK применяет изменения и сохраняет лейаут; Cancel восстанавливает исходное состояние. Вложенный Layout Settings имеет отдельную отмену: Cancel возвращает черновик внешнего редактора. Set Size открывает нативный диалог ширины и высоты в пикселях с опцией Keep Aspect Ratio. Высота пропорционально масштабирует реальные размеры шрифтов и элементов Layout без растягивания отрисованного изображения, не меняя настройки высот отдельных компонентов и число отображаемых сплитов. Дальнейшие изменения компонентов автоматически меняют высоту окна. Размер сохраняется вместе с Layout; Cancel во вложенном или внешнем редакторе откатывает соответствующий черновик. Пустой компактный таймер не масштабируется. Horizontal пока недоступен.

Кнопка Layout открывает нативное окно Layout Settings с вкладкой Layout и отдельной вкладкой каждого компонента в порядке списка. Двойной щелчок по компоненту сразу открывает его вкладку. Не реализованные настройки пока представлены пустыми страницами. Слайдеры, флажки и списки обновляют предпросмотр сразу, а цвет и шрифт — после подтверждения системного диалога выбора. Настройки каждого экземпляра независимы, сохраняются в JSON; доступны фон, метод времени, формат, высота, цвет, градиенты, размеры десятичных цифр, а у Detailed Timer — второй таймер сегмента, сравнения, шрифты, иконка и название сплита. Данные времени сегментов, сравнений и семантического цвета основного таймера вычисляются через livesplit-core. Цвет Ahead/Behind меняется во время текущего сегмента в зависимости от основного сравнения, а не только при завершении сплита. В Detailed Timer используются короткие названия сравнений (PB, Best и др.) и компактно расположенные значения. Поддерживаемые скалярные параметры импортируются из исходного XML, оставшиеся сохраняются в оригинале. Глобальная вкладка Layout и другие компоненты будут реализованы позже.

**Open Layout** принимает собственные файлы LnxSplit `.lnxl` (версионированный JSON), прежние `.json` и файлы LiveSplit `.lsl`. Импортируются состав и порядок поддерживаемых компонентов, исходные XML-настройки сохраняются для дальнейшей реализации; неизвестные компоненты сохраняются в редакторе, но не отображаются таймером. Горизонтальные лейауты пока отображаются вертикально. **Save Layout** сохраняет в формат `.lnxl`; экспорт `.lsl` ещё не реализован.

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

- Таблица выделяет конкретную ячейку одним щелчком, используя цвета выделения системной GTK-темы. Ctrl/Shift выделяют несколько ячеек в одном столбце для групповых операций над сегментами, стрелки перемещают выделение. Редактирование ячейки и выбор иконки сегмента начинаются только двойным щелчком. Ctrl+C копирует выделенные ячейки в системный буфер обмена сверху вниз, Ctrl+V вставляет значения без входа в редактирование. Одно значение заполняет все выделенные ячейки; несколько строк вставляются в выделенные ячейки того же столбца или вниз от одной начальной ячейки. Иконки также поддерживают копирование и вставку. Delete очищает выбранные ячейки в любом столбце (иконка, имя, времена, сравнения); сегменты не удаляются. Времена очищаются для активного Timing Method, а связанные времена пересчитывает livesplit-core. Ядро может восстановить Best Segment из Personal Best; при наличии истории перед её потенциальным изменением показывается подтверждение. Убрана отдельная GTK-обводка фокуса вокруг строки. Вертикальная и горизонтальная сетка получает контрастный цвет из GTK-темы.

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

The default layout contains Title (without attempt count), Subsplits (8 displayed rows), Timer, and Previous Segment, with system fonts enabled and a width of 322 px. Restore default layout using the undo button at the bottom of the Edit Layout toolbar; confirm Yes, then OK to save, or Cancel to restore the previous layout. The same layout is available as `default-layout.lnxl`. Splits defaults to 10. Both list components use a transparent background by default. Scroll the list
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

### Comparison Time (Information)

Add **Comparison Time** from the Information submenu. It displays the selected
comparison's final time, cumulative time at the current split, or single-segment
time. The current comparison and timing method can be followed or overridden
per instance. Missing values appear as an em dash rather than zero. Accuracy,
one-/two-row arrangement, background fill and independent text/time colors are
editable live in Layout Settings, with Cancel restoring the previous layout.
Legacy Comparison Time DLL entries are recognized and common scalar settings
are imported; original XML is preserved.

### Current Comparison (Information)

Add **Current Comparison** under Information in the Layout Editor. It shows
the full name of the active comparison and automatically follows changes made
through Compare Against. Both label and value inherit the Layout Text font;
their colors can be overridden independently. Background fill and two-row
mode are editable live. Legacy Current Comparison DLL entries are recognized
on import, retaining the original XML alongside the translated common settings.

### Delta (Information)

Add **Delta** under Information in the Layout Editor. It displays the
cumulative difference against the selected comparison using the current
timing method. The last measured delta is retained until the current segment
loses time against the comparison, when the delta updates live. Missing
measurements are not interpreted as zero. Semantic ahead/behind colors and
the Layout Text/Times fonts are used, with an optional label color override.
The background, two-row mode, precision (including dropping decimals at a
minute), comparison and custom labels (including a separate ahead label) can
be previewed live and cancelled. Legacy Delta DLL entries are recognized on
import and their common settings translated.

### Possible Time Save (Information)

Add **Possible Time Save** under Information in the Layout Editor. It shows
the difference between the selected comparison's current segment time and
the best segment time, clamped at zero. **Show Total Possible Time Save** sums
available savings for the remaining segments. When a measured current segment
exceeds its gold, the remaining potential savings decrease live. Missing
segment times are excluded rather than guessed. The current timing method is
always used. Background, comparison, two rows, independent label/value colors,
and accuracy (hundredths by default) can be adjusted with live preview.
Legacy Possible Time Save DLL entries and common settings are imported.

### Previous Segment (Information)

Previous Segment supports its own background, selected comparison, one-/two-row
layout and label color. It displays the gain or loss across the previous
measured interval and switches to Live Segment if the current interval is
losing time. Optionally append the possible time save with independent accuracy.
Its delta uses the global semantic colors and defaults to tenths with decimals
dropped at a minute. Legacy Previous Segment settings are imported.

When no attempt has started or after reset, the numeric values of Delta,
Previous Segment, and Possible Time Save are blank. Detailed Timer hides its comparison labels, comparison times and optional
split name until the attempt begins. The split name is displayed beside the
main clock, using the same visible name as Subsplits (without its leading
marker and section prefix). Each Timer Format row contains the separate
whole-time format and fractional precision selectors.

### Run Prediction (Information)

Add Run Prediction under Information. Its displayed name follows its selected
comparison: Current Pace against Personal Best, Best Possible Time against Best
Segments, Predicted Time against Average Segments, Worst Possible Time against
Worst Segments, and Current Pace (comparison name) for other comparisons.
Current Comparison follows the active comparison. The projected finish uses
the comparison's final time plus the latest measured delta and updates if the
current split loses more time. Before starting it shows the comparison's final
time, and after finishing it shows the actual final time. Missing times are
not fabricated. Background, two-row display, independent label/time colors
and accuracy are configurable. Legacy Run Prediction settings are imported.

### Sum of Best (Information)

Sum of Best displays the sum of best segment times for the active timing
method, including before an attempt starts. It uses the full label
Sum of Best Segments when the available width allows it, and Sum of Best
otherwise. The label adapts to the configured fonts, time precision and window
width. Background, two-row display, independent text/time color overrides
and accuracy are configurable; the default accuracy is seconds. Legacy
Sum of Best settings are imported, and old layouts without settings receive
the default configuration.

### Text (Information)

Text displays a single centered label by default. With both labels filled,
it displays left and right text, either on one line or two rows. Each side
inherits the Layout text font/color unless explicitly overridden. The
component supports its own background and real-time preview.
Custom Variable replaces the right text with the current value of the
specified key in livesplit-core run metadata (including WASM auto splitter
variables); the value remains empty until available. Legacy Text components
are imported with their supported text, background, color and variable fields;
original XML, including WinForms-serialized font information, is preserved.

### Title (Information)

Title has its own background, font and color overrides, game/category toggles,
game icon, finished-run and attempt counts, single-line display and alignment.
Automatic alignment is left with an icon and centered without it. The native
category uses livesplit-core's extended category formatting with the selected
region, platform and variables. The default hides both counters; older layouts
with the global attempt-count preference keep it. When both counters are enabled,
the format is finished/attempts. Counters occupy only the first title row,
leaving the category alignment unchanged. New Title components default to a
vertical gradient; saved background choices are preserved. The current completed attempt is included before
reset. The game icon is retrieved lazily, and title height follows line count,
font and icon. Legacy title settings are imported where representable.

### Global Layout settings

Open Edit Layout → Layout, or the Layout tab of any component's settings.
Custom font family/style selection and point size are separate controls in the
Fonts section, as are the system font style and size. Older custom sizes are
migrated from their font descriptions; switching font modes preserves both sets.
Global Background (solid and gradients),
window opacity, Timer / Times / Text fonts, semantic colors, separators,
shadows and outlines are shared by components. Component color overrides
remain independent. Comparison Time adapts its height to the global text/time
font sizes. The timer's component height still controls the clock scale.
Previously stored plain component backgrounds matching the old global base
are migrated to transparent so the global background can show through;
custom and imported fills are kept.

Layout and component settings preview together and are committed only by
the outer OK. The minimum opacity is 10% to keep the timer accessible.
On native Wayland, Opacity uses the same alpha-composited timer surface for preview and saved layouts. On X11 and XWayland, the native window and WebView are created opaque, and overall opacity is disabled without changing the saved layout value. Desktop transparency, always-on-top and mouse passthrough still depend on the window manager/compositor; anti-aliasing is requested from WebKit and may
not override system font rasterization. Common legacy global colors and
flags are imported while original XML is retained.

Use System Fonts reads the GTK system font family and offers only a style and
point size for Timer, Times and Text. The separately saved custom font
descriptions are restored when unchecked. Global clock font sizing scales the
clock within its component and increases the required component height for
larger sizes; the width still constrains the clock. Browser preview falls back
to system-ui. The state color defaults match the sampled reference colors;
only unchanged old defaults are migrated. Text outlines are generated outside
the painted glyph and combined with a stronger offset shadow so neither effect
overpaints the gradient fill.

### Total Playtime (Information)

Total Playtime displays the real elapsed playtime from the attempt history,
including interrupted runs and the current attempt, using livesplit-core.
Pause time is excluded. Show Total Hours displays elapsed hours instead of
breaking durations of at least 24 hours into days. The background, single/two
row layout and independent text/time color overrides are editable live.
Legacy LiveSplit.TotalPlaytime.dll layouts are supported on import.

### World Record (Information)

Displays the first-place verified leaderboard time for the current game and
full-game category from the public Speedrun.com API. Filters use the region,
platform and Speedrun.com variables stored in the splits metadata; the
Subcategories filter is enabled by default. Unspecified metadata is not
filtered. Timing Method can follow the leaderboard or explicitly select RTA,
RTA without loads or IGT; precision can follow the leaderboard or use seconds
or milliseconds. The record time is followed by by and the record holder(s), including guests and
co-op partners. Text is centered by default and shortens from World Record
is to WR is to WR: based on the available width. Missing records are shown
as a dash. Requests run off the timer thread and cache results for five
minutes; failed requests are retried after one minute.

### Graph (Media)

Graph shows cumulative differences against the selected comparison, with
horizontal positions proportional to elapsed split time. The desktop uses
livesplit-core's graph state (including live delta and best segments); the
browser preview uses the local timer state. Height, comparison, backgrounds,
grid, shadows, line, zero separator, separate completed/live fill colors
for ahead and behind, and optional best segment color update live. Flip Graph
reverses the vertical direction. An imported LiveSplit.Graph.dll component is
recognized and its supported settings are migrated.
