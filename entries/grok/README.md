# Grok Meds

Competing static PWA for the medication-log trial. No build step.

- Open `index.html` from this folder, or GitHub Pages at `/entries/grok/`.
- Storage key: `meds.grok.v1` (separate from the root app).
- All paths are relative (`./sw.js`, `./manifest.webmanifest`, `./icons/...`).

## Tests

```
node --test entries/grok/tests/logic.test.js
```

## Not medical advice

The app only applies gaps and limits typed into Settings. A blank limit is shown as "not set" and is never guessed.
