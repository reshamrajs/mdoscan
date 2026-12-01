# MDoScan

[![Open MDoScan](https://img.shields.io/badge/%E2%96%B6_Open_MDoScan-2457d6?style=for-the-badge)](https://mdoscan.pages.dev)
[![All tools](https://img.shields.io/badge/All_open_tools-555?style=for-the-badge)](https://reshamrajs.github.io/open-tools/)
[![Tests](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml/badge.svg)](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml)

**Log hard-copy assignments and lab files with your phone camera.** Open **[mdoscan.pages.dev/scan](https://mdoscan.pages.dev/scan)**,
sign in with Google, and take a photo of the cover page. A vision AI reads the file type, student name, SAP ID, batch, subject and GitHub repo.
You correct anything that's wrong and tap Save. The record is stored online as JSON with the scan date and time, and you can download it as CSV or JSON at any time.
There's nothing to install. Each Google account has its own private records: you only ever see and download your own.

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
- **Google sign-in:** the Google ID token is checked on the server (signature, app ID, expiry), then a signed HttpOnly session cookie lasts 30 days. Records are stored under each account's Google ID, so one user can never read or change another's. Signing out clears that account's cached records from the phone.
- **Admin approval:** new users wait until an admin approves them. Admins are set in the `ADMIN_EMAILS` secret, and their **👥 Users** tab lists everyone with Approve, Reject/Block and Remove buttons. Admins manage access but can't see other users' records. Blocking someone stops them at once, and their records are kept if you approve them again.
- **Limits:** optional `ALLOWED_EMAILS` (for example `@upes.ac.in, someone@gmail.com`) and `DAILY_SCAN_LIMIT` (default 300 AI reads per user per day) keep AI usage in check

Models: `@cf/meta/llama-4-scout-17b-16e-instruct`, with `@cf/mistralai/mistral-small-3.1-24b-instruct` as a backup. On five real cover photos (two of them sideways), every SAP ID, name, subject, type and GitHub link came out correct after the automatic rotation. One batch was shortened ("B1" instead of "1 (B.Tech CSE AI & ML B1)"), which is why every scan is shown for a check before saving.

### CSV columns
Scan date · Scan time · Type · Subject · Course code · Student name · SAP ID · Batch · GitHub repo · Title · Roll No · Date on cover · Remarks · Duplicate? · Record ID

### Run your own copy
1. Create a Google OAuth client: [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) → **Create credentials → OAuth client ID → Web application**.
   Add your site (for example `https://<name>.pages.dev`) and `http://localhost:8788` under **Authorized JavaScript origins**.
2. Then:
```bash
npx wrangler pages project create <name> --production-branch main
npx wrangler kv namespace create MDOSCAN_DATA                      # put the id in wrangler.toml
npx wrangler pages secret put GOOGLE_CLIENT_ID --project-name <name>
npx wrangler pages secret put SESSION_SECRET --project-name <name>   # any long random string
npx wrangler pages secret put ADMIN_EMAILS --project-name <name>     # who approves users; empty = everyone approved
npx wrangler pages secret put ALLOWED_EMAILS --project-name <name>   # optional
npx wrangler pages deploy --branch main
```
For local development, create `.dev.vars` with `SESSION_SECRET=…`, `GOOGLE_CLIENT_ID=…`, `ADMIN_EMAILS=admin@example.com` and, optionally, `DEV_LOGIN=1`.
`DEV_LOGIN` lets you sign in as any email without Google. It only works on localhost. Then run `npx wrangler pages dev`.

## Submission Desk

A single HTML file with no build step: [`public/desk.html`](public/desk.html).
Add a course with its roster (paste from Excel), create an assignment, then type or scan SAP IDs as copies arrive.
Each copy gets a receipt number and a late flag. You can enter marks, mark copies as returned, print the class list, and export CSV.

## Repository layout

```
public/             index.html (landing), scan.html (phone scanner), desk.html (Submission Desk)
functions/api/      Pages Function: extract (Workers AI), records (KV), export CSV/JSON, import
wrangler.toml       bindings: AI, DATA (KV)
functions/_auth.js  Google ID-token check, signed sessions, allow-list
test/               sign-in tests (npm test)
```

## Development

```bash
npm test                                                     # sign-in tests (Node 20+)
npx wrangler pages deploy --branch main                       # deploy site + API
```

## License
MIT © 2026 Resham Raj Shivwanshi
