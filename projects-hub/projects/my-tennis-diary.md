<!-- Generated from projects.json; edit JSON, then run node generate.mjs. -->

# My Tennis Diary

- Статус: Активен
- Версия (код/документация): 1.5.4
- Проверка: 2026-12-05
- main SHA при проверката: `3b5c6d3d1587ddc4133a6a931cfa8980fcb55f8d` (2026-11-19)
- [Код](https://github.com/nedkoradev/tennis-training-analysis)
- [Сайт](https://mytennisdiary.eu/)
- [Документация / източник](https://github.com/nedkoradev/tennis-training-analysis/blob/main/AGENTS.md)

## Цел
Дневник на тенис мачове, статистика и Garmin анализ.

## Архитектура
PWA, HTML/CSS/JS, GitHub Pages, Firebase Auth и Firestore.

### Кой какво прави
- **HTML / CSS / JS + PWA:** Дневник, статистика и инсталиране като уеб приложение.
- **GitHub Pages:** Предоставя статичния сайт.
- **Firebase Authentication:** Удостоверява акаунта.
- **Firestore:** Синхронизира дневника между устройствата.
- **FIT анализатор:** Извлича и анализира Garmin данни в браузъра.

**Поток:** GitHub Pages → браузър / PWA → Firebase Auth и Firestore. Garmin FIT файловете се обработват локално.

## Реализирано
- PR #14: компактна заглавна лента.
- Локален Garmin FIT анализатор и синхронизация.

## Следващи задачи
- Уточни полезните Garmin показатели и подобри анализа на тренировките.

## Уточнения
Версия от main; живото публикуване не е проверено.

## Продължаване в нов чат
Продължи My Tennis Diary. Прочети актуалната проектна документация и провери main, PR, тестовете и действително публикуваната версия. Следваща задача: Уточни полезните Garmin показатели и подобри анализа на тренировките. Не променяй production данни, IAM или платени услуги без одобрение.
