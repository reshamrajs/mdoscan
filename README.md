# MDoScan

[![Open MDoScan](https://img.shields.io/badge/%E2%96%B6_Open_MDoScan-2457d6?style=for-the-badge)](https://mdoscan.pages.dev)
[![All tools](https://img.shields.io/badge/All_open_tools-555?style=for-the-badge)](https://reshamrajs.github.io/open-tools/)
[![Tests](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml/badge.svg)](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml)

**Log hard-copy assignments and lab files with your phone camera.** Open **[mdoscan.pages.dev/scan](https://mdoscan.pages.dev/scan)**
and take a photo of the cover page. A vision AI reads the file type, student name, SAP ID, batch, subject and GitHub repo.
You correct anything that's wrong and tap Save. The record is stored online as JSON with the scan date and time, and you can download it as CSV or JSON at any time.
There's nothing to install and no Google or Apps Script setup.

## Phone Scanner (`/scan`)

```
📷 cover photo → /api/extract (Workers AI vision → JSON fields) → editable form → ✓ Save (beep)
                                                                   ↳ /api/records → Cloudflare KV (one JSON record per scan)
                                                                   ↳ ⬇ CSV / ⬇ JSON any time
```

- **Reads:** file type (Assignment / Lab file / Project report), student name, SAP ID, batch, subject, course code, GitHub repo, title, roll number, date on the cover
- **Sideways photos:** a landscape photo is read at both quarter turns, and the more believable reading wins (a valid SAP ID, a known course code, the SAP ID matching the GitHub link)
- **Records:** scan date and time in India time (IST), a duplicate flag (same SAP ID, course and title), search and filter by subject or type, and delete
- **Beeps like a barcode scanner:** one beep when a cover is read, a double beep when it's saved, a low buzz for a duplicate or a failed read. The phone also vibrates. Tap 🔊 to mute.
- **Offline:** scans made without internet are kept on the phone and uploaded automatically later
- **Backup:** ⬇ JSON downloads the full backup, and ⬆ Restore JSON brings it back. ⬇ CSV opens cleanly in Excel, with SAP IDs kept as text.
- **Passcode:** every API call needs the passcode, which is stored as a Cloudflare secret

Models: `@cf/meta/llama-4-scout-17b-16e-instruct`, with `@cf/mistralai/mistral-small-3.1-24b-instruct` as a backup. On five real cover photos (two of them sideways), every SAP ID, name, subject, type and GitHub link came out correct after the automatic rotation. One batch was shortened ("B1" instead of "1 (B.Tech CSE AI & ML B1)"), which is why every scan is shown for a check before saving.

### CSV columns
Scan date · Scan time · Type · Subject · Course code · Student name · SAP ID · Batch · GitHub repo · Title · Roll No · Date on cover · Remarks · Duplicate? · Record ID

### Run your own copy
```bash
npx wrangler pages project create <name> --production-branch main
npx wrangler kv namespace create MDOSCAN_DATA          # put the id in wrangler.toml
npx wrangler pages secret put MDOSCAN_KEY --project-name <name>
npx wrangler pages deploy --branch main
```
For local development, put `MDOSCAN_KEY=…` in `.dev.vars` and run `npx wrangler pages dev`.

## Google Sheets version (optional)

If you'd rather have every scan go into a Google Sheet in your own Google account, use the Apps Script version in [`apps-script/`](apps-script/).
It reads the photo with Google Drive OCR and a regex parser, and adds a Roster tab, a Deadlines tab (late flags), photo links and a JSON backup in Drive.
Setup takes about 10 minutes: **[apps-script/SETUP.md](apps-script/SETUP.md)**.

## Submission Desk

A single HTML file with no build step: [`public/desk.html`](public/desk.html).
Add a course with its roster (paste from Excel), create an assignment, then type or scan SAP IDs as copies arrive.
Each copy gets a receipt number and a late flag. You can enter marks, mark copies as returned, print the class list, and export CSV.

## Repository layout

```
public/             index.html (landing), scan.html (phone scanner), desk.html (Submission Desk)
functions/api/      Pages Function: extract (Workers AI), records (KV), export CSV/JSON, import
wrangler.toml       bindings: AI, DATA (KV)
apps-script/        optional Google Sheets version (paste into script.google.com)
test/               parser tests for the Apps Script reader (npm test)
```

## Development

```bash
npm test                                                     # parser tests (Node 20+)
npx wrangler pages deploy --branch main                       # deploy site + API
```

## License
MIT © 2026 Resham Raj Shivwanshi
