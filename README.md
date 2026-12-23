# Meds

A private medication log that installs on a phone as a web app.

- Opens on the dose that is due now. Each "Took it" button asks when: now, a quick "15 min ago" style choice, or a picked time.
- When several medicines are due at once, "Took all of these" logs them as one row after the dose of each is chosen or skipped.
- Rolling 24-hour totals, a shared paracetamol limit, minimum gaps and the earliest next time for each medicine. A set time is shown as the timetable; when the gaps and limits allow a dose before it, the card says so first.
- Products that hold paracetamol are separate cards, because the tablets differ in strength and in their own limits, and are counted together: one total in milligrams against the shared limit, and a gap that runs from the last dose of any of them, using the gap set for the product that was taken. Each card names the other product's last dose.
- A dose that is too soon or over a limit gets a red, flashing stop screen with an alarm. It can still be logged, but only after choosing a reason, ticking that the rule is understood and typing a code: the one shown, or your own from Settings. The reason is written in that dose's note.
- Log with a column per medicine plus bowels, pain and notes. Edit, delete and undo.
- "Copy last 3 days", and backup and restore to a file.
- Optional: read a photo of a handwritten sheet. The rows come back for checking, and only ticked rows are added. Rows that are unclear, already in the log or dated in the future are held back with the reason.
- A photo taken with no connection is kept on the device and read when there is one, while the app is open. Its rows then wait to be checked.
- A row changed during the check is kept as a correction (what was misread and what it should have been, with no dates or notes) and sent with later photos as a hint about the handwriting. Corrections are listed in Settings and can be forgotten.
- Optional reminders: a flash, a beep and a buzz shortly before a dose is due or next allowed. They only work while the app is open on the screen; with no server, nothing can sound when it is closed.
- Works offline. Light and dark.

## Privacy

There is no server of its own, no login and no analytics. Medicines and the log are kept in the browser's own storage on the device. This repository holds code only: it ships with a single placeholder medicine.

One feature sends data off the device, and only when it is used: reading a photo of a handwritten sheet. It is off until the person saves their own Anthropic API key in Settings. A read sends the photo, the medicine names, strengths and dose sizes, the person's handwriting notes and their saved corrections straight from the browser to `api.anthropic.com`. The log is not sent. A photo is kept on the device, in the browser's own database, only until it has been read; the rows read from it are kept until the person has checked or deleted them. The key stays on the device, outside backups and setup links. The page's content security policy allows that one outside address and no other.

A key held in the browser suits a personal app. An app for other people should send the photo through its own server, which holds the key.

A medicine list can be loaded once from a setup link of the form `…/#setup=<text>`. Everything after the `#` stays in the browser and is not sent to the web server.

A log kept elsewhere (a paper sheet, say) can be brought in the same way with `…/#log=<text>`. The app lists the rows for checking, then replaces the log or adds to it, and either can be undone.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `app.css`, `app.js` | The screens |
| `logic.js` | Dose timing and totals (no DOM, no storage) |
| `ai/reader.src.js`, `ai/reader.js` | The one call to the AI service, on the official Anthropic SDK. `reader.js` is the bundled copy the app loads when a photo is read; the build command is at the top of the source file |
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

The app only applies the gaps and limits typed into its settings. A limit left blank is shown as "not set" and is never guessed. A photo reading is a transcription to be checked against the sheet, not a record in itself. Check doses with a doctor or pharmacist.
