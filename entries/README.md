# Competition entries

This folder holds competing builds of the medication log. The baseline app stays at the repository root and is not changed by files in this folder.

## Baseline

- Live app: [repository root](../) (`v1.7.1`)
- GitHub Pages: `https://yoshimoto69.github.io/meds-trial-app/`

## Entries

| Folder | What it is |
| --- | --- |
| [`grok/`](./grok/) | Grok competing static PWA. Entry point: [`grok/index.html`](./grok/index.html) |
| *(future)* | Later competitors add a new folder here, for example `entries/<name>/`, with their own `index.html` |

GitHub Pages for the Grok entry: `https://yoshimoto69.github.io/meds-trial-app/entries/grok/`

Each entry must keep its own storage key, service worker cache and relative paths so it does not collide with the root app or with other entries on the same phone.

## Tests for the Grok entry

```
node --test entries/grok/tests/logic.test.js
```
