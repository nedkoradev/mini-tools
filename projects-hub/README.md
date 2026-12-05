# My Projects Hub

Централен регистър на уеб проектите, без ново хранилище или сървър.

- [Табло](https://nedkoradev.github.io/mini-tools/projects-hub/)
- [Общ преглед](PROJECTS_OVERVIEW.md)
- [Архитектура — кой какво прави](https://nedkoradev.github.io/mini-tools/projects-hub/architecture.html)
- [Архитектурни стандарти](ARCHITECTURE_STANDARDS.md)
- [Стандарт за разработка](DEVELOPMENT_STANDARDS.md)
- [Разходи](COSTS.md)

## Актуализация

`projects.json` е единственият източник за таблото и генерираните Markdown брифинги.
Полета `architectureRoles` и `architectureFlow` описват ролите и връзките за всеки проект; маркирай целевите компоненти като планирани. Промени само него и изпълни с Node.js 20+:

```sh
node projects-hub/generate.mjs
node projects-hub/generate.mjs --check
node --test projects-hub/test.mjs
```

Проверявай източника в актуалния main, PR/CI и отделно действителната публикация.
Не копирай данни от частни хранилища в публичния Hub. За лични проекти пази само общо описание. Версия в main не означава публикувана версия.
При смяна на задача използвай бутона за копиране на брифинг или Markdown файла.
