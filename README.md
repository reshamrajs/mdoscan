# MDoScan

[![Open MDoScan](https://img.shields.io/badge/%E2%96%B6_Open_MDoScan-2457d6?style=for-the-badge)](https://mdoscan.pages.dev)
[![All tools](https://img.shields.io/badge/All_open_tools-555?style=for-the-badge)](https://reshamrajs.github.io/open-tools/)
[![Tests](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml/badge.svg)](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml)

**Log hard-copy assignments and lab files with your phone camera.** Take a photo of the cover page.
MDoScan reads the file type, student name, SAP ID, batch, subject and GitHub repo, lets you correct anything,
and adds a row to your own Google Sheet with the scan date and time.

It has two parts:

| | Phone Scanner | Submission Desk |
|---|---|---|
| Where it runs | Your Google account (Apps Script web app) | Any browser, at [mdoscan.pages.dev/desk.html](https://mdoscan.pages.dev/desk.html) |
| Input | Phone photo of the cover | Typed or barcode-scanned SAP ID |
| Storage | Google Sheet + JSON backup in Drive | Browser storage + JSON/CSV backup |
| Best for | Logging a stack of submitted files | A collection desk with receipts, marks and returns |

## Phone Scanner

```
📷 cover photo → Google Drive OCR → parser → editable form → ✓ Save → Google Sheet
                                                              ↳ Drive: photo + hardcopy-backup.json
```

- **Reads:** file type (Assignment / Lab file / Project report), student name, SAP ID, batch, subject, course code, GitHub repo, title, roll number, date on the cover
- **Records:** scan date, scan time and a link to the photo
- **Beeps like a barcode scanner:** one beep when a cover is read, a double beep when it is saved, and a low buzz for a duplicate, a late copy or an unreadable photo. The phone also vibrates. Tap 🔊 to mute.
- **Flags:** duplicates (same SAP ID, course and title), late submissions (from a *Deadlines* tab)
- **Roster tab (optional):** when the SAP ID matches your class list, the name and batch come from the list, so OCR spelling slips don't matter
- **Exports:** a JSON backup in Drive that is rewritten after every save, and a one-tap CSV that opens cleanly in Excel

Setup takes about 10 minutes and needs no API keys, server or payment: **[apps-script/SETUP.md](apps-script/SETUP.md)**.
It runs as *Execute as: Me / Only myself*, so the photos and data stay in your own Drive and Sheet and never pass through this site.

### Sheet columns
Scan date · Scan time · Type · Subject · Course code · Student name · SAP ID · Batch · GitHub repo · Title · Roll No · Date on cover · Late? · Remarks · Photo · Duplicate? · In roster?

### How fields are found
| Field | Rule |
|---|---|
| SAP ID | 9 digits starting with 5 |
| Roll no | `R` + 10 digits (the `R` may be missing in OCR) |
| Course code | 4 capital letters + 4 digits, for example `CSEG2060` |
| Subject | known course list in `Parser.gs`, else the text after the code or after "Course:" |
| Type | "Laboratory / Lab record / Practical file" → Lab file, "Assignment" → Assignment |
| Name | `Name:` / `Submitted by` on the same line, else the nearest name-like line above the SAP ID |
| Batch | `Batch:` / `Batch / Cohort`, else the short line just after the SAP ID |
| GitHub | any `github.com/…` link, re-joined if OCR split it across lines |

Add your own courses to `KNOWN_COURSES` at the top of [`apps-script/Parser.gs`](apps-script/Parser.gs).

## Submission Desk

A single HTML file with no build step: [`public/desk.html`](public/desk.html).
Add a course with its roster (paste from Excel), create an assignment, then type or scan SAP IDs as copies arrive.
Each copy gets a receipt number and a late flag. You can enter marks, mark copies as returned, print the class list, and export CSV.

## Repository layout

```
apps-script/   Code.gs, Parser.gs, Index.html, appsscript.json, SETUP.md  (paste into script.google.com)
public/        index.html (landing), desk.html (Submission Desk)           (deployed to Cloudflare Pages)
test/          parser tests on synthetic cover text                          (npm test)
```

## Development

```bash
npm test                                                     # parser tests (Node 20+)
npx wrangler pages deploy public --project-name mdoscan      # deploy the site
```

## License
MIT © 2026 Resham Raj Shivwanshi
