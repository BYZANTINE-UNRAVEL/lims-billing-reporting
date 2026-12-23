# LIMS computer lock and database encryption: specification

Status: agreed with the owner, not built. Written 19 December 2026.

## 1. Goal

A copied installer, program folder, licence or database must not run on another PC without a licence issued by the vendor. Everything works offline. This stops ordinary copying; no offline lock stops a skilled cracker.

App login and this lock are separate: login identifies staff, the licence identifies the computer.

## 2. Agreed rules

| Topic | Decision |
|---|---|
| Licence length | Expiry date or no expiry, chosen per licence |
| Before expiry | Warn from 30 days before |
| After expiry | 7 more days of full use, then view, print and back up only |
| Existing customers | Enter a licence straight after updating; no free period |
| Several PCs | One licence can list several machine IDs. Each PC keeps its own database |
| New PC | Vendor issues a new licence. An old PC cannot be switched off remotely |
| Customer data | Never deleted. An expired licence never blocks viewing |
| Recovery | The vendor can recover a lab's database; the lab also holds a recovery code |

## 3. Computer lock requirements

1. **Machine ID**: a short code derived from stable Windows and motherboard/BIOS identifiers. It must survive a new disk, RAM or network card. Do not use MAC address or drive letter.
2. **Licence**: lab name, machine IDs, issue date, optional expiry and edition, digitally signed by the vendor. The app holds only the public key. Any edit makes it invalid.
3. **Vendor tool**: a separate program, kept outside this repository, that creates the keys and issues licences. The private key must never be committed or packaged.
4. **Activation screen**: shows the machine ID with a Copy button and accepts a pasted or loaded licence. Nothing else is available until the licence is valid.
5. **Enforcement**: checked in the Electron main process, not only on screen.
6. **Clock changes**: turning the PC clock back must not extend a licence. The app's own "manual date/time" setting must not affect licence dates.
7. **Packaged app**: protect the main code, detect changed app files, and turn off developer tools and debugging options. Development builds stay usable.

## 4. Where it connects to the current code

- `electron-main/main.ts`: `registerIpc()` sends every data request through `safeIpcHandle`, which calls `loginGuard.run`. The licence check belongs before the login check.
- `app.whenReady()` opens the database, then starts backups, the analyzer connection and the window. An unlicensed app should show activation without starting the analyzer connection.
- `electron-main/services/analyzer-api.service.ts` is a local HTTP server and does **not** pass through `safeIpcHandle`. It needs its own check, including after expiry.
- Closing the app must work without a licence. See `PUBLIC_CHANNELS` in `electron-main/services/auth-permissions.ts`.
- `src/app/features/auth/app-root.component.ts` decides between sign-in and the app. Activation comes before sign-in.
- Printing and exporting also record a delivery in the database (`markReportDelivery`). These must keep working in view-only mode.
- Restoring a backup or changing the data folder must not bypass view-only mode. Creating a backup stays allowed.
- `package.json`, `build` section: packaging options and the installer. Check that PDF fonts, `better-sqlite3` and `@napi-rs/canvas` still load afterwards.

## 5. Database encryption (after the lock)

1. Encrypt the database and all new backups with a random key for each lab, protected by Windows on that PC.
2. Migration: make a backup, encrypt a copy, compare every table, then switch. On any failure, keep using the original.
3. Show the lab a recovery code and have them confirm it is saved before encryption is turned on.
4. Save a small recovery file with each backup. It holds no patient data, and the vendor tool can use it to unlock the data for one named machine ID.
5. Use a separate, password-protected vendor key for recovery, not the licence key.
6. Point out old unencrypted backups, but never delete them.
7. Other Windows users on the same PC must be considered, as Windows key protection can be per user.

Known limits: saved PDFs and Excel files stay readable, and a skilled person signed in on the lab's PC could still reach the data.

## 6. Acceptance tests

Use throwaway data only.

- No licence: activation only; data requests and the analyzer connection are refused; the app can be closed.
- Valid licence: opens and still opens after a restart.
- Refused: licence for another PC, edited licence, damaged text, licence signed by another key.
- Licence listing several PCs works on each listed PC and no other.
- 30 days before expiry: warning shown, full use.
- Days 1 to 7 after expiry: full use with a warning.
- Day 8: old bills and reports can be viewed, printed and backed up; adding or editing is refused, including from the analyzer.
- Clock set back: the licence is not extended. Correcting the clock restores normal use.
- App login on and off: both work with every case above.
- Update from the current version with existing data: all records are kept.
- Encryption: record counts match before and after; a failed migration leaves the original usable.
- Recovery: both the lab code and the vendor route restore a backup on a second PC.
- Installer: install, activate, create a bill, print a report, back up, update and uninstall on a clean PC. The package contains no private key or vendor tool.

## 7. Owner's checklist

- Keep two offline USB copies of the private keys in different places, with passwords stored separately.
- Keep a list of customers, machine IDs, licence dates and expiry dates.
- Tell customers in writing that the vendor can recover their data.
- Check a caller's identity before issuing a new-PC licence or recovery file.
- Update one friendly lab first, after taking a backup.

## 8. Questions for a licensing product

- Does it work fully offline, including first activation?
- Does it support Electron, and checks in the main process?
- Can one licence cover several PCs, with an optional expiry date?
- Can the app stay in view-only mode after expiry?
- What is the cost per year and per customer, and what happens if the supplier closes?
