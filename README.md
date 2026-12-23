# Meds

A private medication log that installs on a phone as a web app.

- Opens on the dose that is due now. Each "Took it" button asks when: now, a quick "15 min ago" style choice, or a picked time.
- When several medicines are due at once, "Took all of these" logs them as one row after the dose of each is chosen or skipped.
- Rolling 24-hour totals, a shared paracetamol limit, minimum gaps and the earliest next time for each medicine.
- A dose that is too soon or over a limit gets a red, flashing stop screen with an alarm. It can still be logged, but only after choosing a reason, ticking that the rule is understood and typing a code: the one shown, or your own from Settings. The reason is written in that dose's note.
- Log with a column per medicine plus bowels, pain and notes. Edit, delete and undo.
- "Copy last 3 days", and backup and restore to a file.
- Optional reminders: a flash, a beep and a buzz shortly before a dose is due or next allowed. They only work while the app is open on the screen; with no server, nothing can sound when it is closed.
- Works offline. Light and dark.

## Privacy

There is no server, no login and no analytics. Medicines and the log are kept in the browser's own storage on the device and are never sent anywhere. This repository holds code only: it ships with a single placeholder medicine.

A medicine list can be loaded once from a setup link of the form `…/#setup=<text>`. Everything after the `#` stays in the browser and is not sent to the web server.

A log kept elsewhere (a paper sheet, say) can be brought in the same way with `…/#log=<text>`. The app lists the rows for checking, then replaces the log or adds to it, and either can be undone.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `app.css`, `app.js` | The screens |
| `logic.js` | Dose timing and totals (no DOM, no storage) |
| `sw.js` | Offline copy of the app files |
| `manifest.webmanifest`, `icons/` | Install name, colours and icon |
| `tests/logic.test.js` | Tests for the timing and totals, using made-up medicines |

## Tests

```
node --test tests/logic.test.js
```

## Releasing a change

Change `CACHE` in `sw.js` and `VERSION` in `app.js`, so installed phones fetch the new files.

## Not medical advice

The app only applies the gaps and limits typed into its settings. A limit left blank is shown as "not set" and is never guessed. Check doses with a doctor or pharmacist.
