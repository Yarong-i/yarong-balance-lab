# Contributing to Yarong Balance Lab

Thank you for your interest. Bug reports, questions, ideas and pull requests are all welcome. Issues and pull requests can be written in English or Korean.

> The project's own license has not been chosen yet (see the README). Please keep this in mind before sending a large contribution; the license will be added before contributions are merged.

## Reporting a bug

Use the **Bug report** issue template. The most useful reports include:

- what you did, what you expected and what happened
- the browser and operating system
- the project as an exported JSON file (*My projects → Export JSON*), if the problem is about results or auto-balancing. Remove anything you do not want to share first.

If a calculation looks wrong, say which numbers you expected and how you got them (by hand, a spreadsheet, another tool). The simulation rules are in [docs/ENGINE_SPEC.md](docs/ENGINE_SPEC.md) and the auto-balancing rules in [docs/OPTIMIZER_SPEC.md](docs/OPTIMIZER_SPEC.md) (both in Korean).

## Suggesting a feature

Use the **Feature request** issue template and describe the game situation you want to model. Many economy elements are not supported yet; the list is in the README under *What it supports, and its limits*. Knowing which real design problem a feature solves helps decide what to build first.

## Setting up

Requirements: Node.js 22 or later, and Google Chrome for the browser checks.

```bash
npm ci
npm run dev
```

## Before opening a pull request

Run these and make sure they pass:

```bash
npm run typecheck
npm test
npm run build
```

If you changed the user interface, also run the browser checks that cover it (see *Tests* in the README), for example `node e2e/verify.mjs` with `npm run dev` running.

## Guidelines

- **Keep the engine pure.** `src/engine/` and `src/optimizer/` must not use the DOM, React or Node APIs. `npm run typecheck` checks this.
- **Do not change calculation results silently.** A change to the engine or the optimizer that changes any number needs a test that shows the new value and a short explanation of why it is right. Independent checks (by hand or another method) are preferred over re-recording the current output.
- **Both languages.** All user-facing text lives in `src/workspace/i18n.ts` with an English and a Korean entry. Tests fail if a key is missing in one language, if placeholders differ, or if Korean text appears outside the allowed files.
- **No invented data.** Screens and documents show only values the app actually calculates.
- **Small, focused pull requests** with a clear description are easier to review.
- **Third-party code and assets:** only add dependencies, icons, images or fonts whose license is known and compatible, and update [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) when something new is bundled.

## Use of AI tools

AI tools were used to build this project (see the README). You may use them for contributions too. You are responsible for what you submit: please make sure you understand the change, that it is tested, and that it does not include code you are not allowed to share.

## Contact

For anything that does not fit an issue: yarong0821@gmail.com
