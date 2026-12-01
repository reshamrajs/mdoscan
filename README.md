# MDoScan

[![Open MDoScan](https://img.shields.io/badge/%E2%96%B6_Open_MDoScan-2457d6?style=for-the-badge)](https://mdoscan.pages.dev)
[![All tools](https://img.shields.io/badge/All_open_tools-555?style=for-the-badge)](https://reshamrajs.github.io/open-tools/)
[![Tests](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml/badge.svg)](https://github.com/reshamrajs/mdoscan/actions/workflows/test.yml)

**Log hard-copy assignments and lab files with your phone camera.** Open **[mdoscan.pages.dev/scan](https://mdoscan.pages.dev/scan)**,
sign in with Google, and take a photo of the cover page. The phone reads the cover itself first; when it isn't sure, a free vision AI reads the file type, student name, SAP ID, batch, subject and GitHub repo.
You correct anything that's wrong and tap Save. The record is stored online as JSON with the scan date and time, and you can download it as CSV or JSON at any time.
There's nothing to install. Each Google account has its own private records: you only ever see and download your own.

## Phone Scanner (`/scan`)

```
📷 cover photo → on-phone OCR (Tesseract.js, free, unlimited)
                   ├─ sure of the SAP ID and name → form
                   └─ not sure → /api/extract (Workers AI vision, daily budget) → form
form → ✓ Save (beep) → /api/records → one SQLite Durable Object (users, records, usage)
                                      ↳ ⬇ CSV / ⬇ JSON any time
```

### Free for 1000 scans a day
Everything runs on GitHub plus Cloudflare's free plan:

| Part | Free limit (per day) | 1000 scans/day uses |
|---|---|---|
| Pages + Functions | 100,000 requests | about 5,000 |
| Durable Object (SQLite) | 100,000 rows written, 5 M read | about 3,000 written |
| Workers AI | 10,000 neurons | only hard photos; capped by `AI_DAILY_BUDGET` |
| On-phone OCR | runs on the phone | unlimited |

The phone reads each cover with Tesseract.js and checks how sure it is of every SAP ID and name word. Only when it is sure (word confidence ≥ 90 for the SAP ID, ≥ 85 for the name) is the reading used directly. Anything doubtful goes to the AI, and if today's AI budget is used up, the doubtful fields are highlighted for the teacher to check. A wrong SAP ID is never accepted silently. On the five test photos (720–1280 px, three of them sideways) the phone was sure of none, so all went to the AI, which read them correctly. Sharp, upright, well-lit photos are read on the phone more often.

`AI_DAILY_BUDGET` (default 80) caps AI reads for everyone per day and `AI_USER_DAILY` (default 20) per user, so the free AI allowance is never exceeded. A failed AI read doesn't count. Admins (`ADMIN_EMAILS`) have no AI limit, and their reads don't use up the shared budget.

**Hundreds of scans a day for the admin, still free:** Workers AI's free allowance (10,000 neurons a day) covers only about 100 photo reads for the whole account. Add a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) as the `GEMINI_API_KEY` secret and admin scans that the phone can't read go to Gemini first (model `GEMINI_MODEL`, default `gemini-flash-lite-latest`), within Google's free daily request limit for your project; Workers AI is the fallback. Set `GEMINI_FOR=all` to let every user read with Gemini first. Note: on Google's free tier, Google may use the submitted content to improve its products, so photos of covers (student names and SAP IDs) are shared with Google. When the AI is busy, the server retries, then tries the second model, then the phone retries once with a smaller copy.

### Your own Mac as the reader (offline AI, no daily limit)
[`mac/`](mac) turns an Apple-silicon Mac into a private reader: **Apple Vision OCR** (built into macOS) reads the photo, then a local **Qwen2.5-7B-Instruct** (4-bit, MLX) turns the text into the fields. A Cloudflare quick tunnel lets the site reach the Mac from any phone; the Mac tells the site its address every 4 minutes, with a shared secret.

```
phone → /api/extract → admin? → your Mac (OCR + Qwen 7B, ~12 s) → form
                              ↘ Mac off, asleep or silent for 10 min → Gemini / Workers AI
```

1. `pip install mlx-lm` in a Python 3.11+ environment and download a model, e.g. `mlx-community/Qwen2.5-7B-Instruct-4bit` (about 4.3 GB); `brew install cloudflared`.
2. Make a key: `echo "MAC_KEY=$(openssl rand -hex 24)" > mac/.env`, and give the site the same value: `npx wrangler pages secret put MAC_KEY --project-name <name>`, then deploy.
3. `PY=/path/to/python MODEL=/path/to/model mac/start.sh` (keeps the Mac awake while it runs; Ctrl+C stops it).

Admin scans then go to the Mac first; set `MAC_FOR=all` to send everyone's scans there. Student names and SAP IDs never leave your Mac.
On made-up covers (tilted, blurred, 900 px, upright, sideways and upside down) it read every field of a three-student group cover correctly. The 3B model was faster (5 s) but dropped a group member, so 7B is the default. `ADAPTER=` loads a LoRA fine-tuned on your own corrected scans.

- **Reads:** file type (Assignment / Lab file / Project report), student name, SAP ID, all group members with their SAP IDs, project and group number, batch, subject, course code, GitHub repo, title, roll number, date on the cover
- **Sideways photos:** a landscape photo is read at both quarter turns, and the more believable reading wins (a valid SAP ID, a known course code, the SAP ID matching the GitHub link)
- **Records:** scan date and time in India time (IST), a duplicate flag (same SAP ID, course and title), search and filter by subject or type, and delete
- **Beeps like a barcode scanner:** one beep when a cover is read, a double beep when it's saved, a low buzz for a duplicate or a failed read. The phone also vibrates. Tap 🔊 to mute.
- **Offline:** scans made without internet are kept on the phone and uploaded automatically later
- **Backup:** ⬇ JSON downloads the full backup, and ⬆ Restore JSON brings it back. ⬇ CSV opens cleanly in Excel, with SAP IDs kept as text.
- **Google sign-in:** the Google ID token is checked on the server (signature, app ID, expiry), then a signed HttpOnly session cookie lasts 30 days. Records are stored under each account's Google ID, so one user can never read or change another's. Signing out clears that account's cached records from the phone.
- **Admin approval:** new users wait until an admin approves them. Admins are set in the `ADMIN_EMAILS` secret, and their **👥 Users** tab lists everyone with Approve, Reject/Block and Remove buttons. Admins manage access but can't see other users' records. Blocking someone stops them at once, and their records are kept if you approve them again.
- **Many users:** `AUTO_APPROVE=@yourcollege.edu` approves that domain on first sign-in, and **Approve all** clears the waiting list in one tap
- **Limits:** optional `ALLOWED_EMAILS` (for example `@upes.ac.in, someone@gmail.com`) keeps everyone else out; `AI_DAILY_BUDGET` and `AI_USER_DAILY` cap AI reads

Models: `@cf/meta/llama-4-scout-17b-16e-instruct`, with `@cf/mistralai/mistral-small-3.1-24b-instruct` as a backup. Every scan is shown for a check before saving, and each record keeps where its reading came from (phone, AI or typed) in the CSV's "Read by" column.

### Group project reports
A project cover often lists several students in a table (S. No · Name · SAP ID) with a project number and group number.
MDoScan reads every student into a **Group members** list (add, remove or correct rows before saving), plus **Project no** and **Group no**.
Choosing *Project report* as the type opens the group list by hand. A student who is already in a saved group for the same course and title is flagged as a duplicate.
The phone reader only accepts a group cover when it is sure of every member; otherwise the AI reads the table.

### CSV columns
One row per student, so a group of 5 gives 5 rows with the same Record ID:
Scan date · Scan time · Type · Subject · Course code · Student name · SAP ID · Batch · Project No · Group No · Student no. in group · Group size · GitHub repo · Title · Roll No · Date on cover · Remarks · Duplicate? · Read by · Record ID

### Run your own copy
1. Create a Google OAuth client: [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) → **Create credentials → OAuth client ID → Web application**.
   Add your site (for example `https://<name>.pages.dev`) and `http://localhost:8788` under **Authorized JavaScript origins**.
2. Then:
```bash
npx wrangler pages project create <name> --production-branch main
(cd store && npx wrangler deploy)                                   # the SQLite Durable Object worker
npx wrangler pages secret put GOOGLE_CLIENT_ID --project-name <name>
npx wrangler pages secret put SESSION_SECRET --project-name <name>   # any long random string
npx wrangler pages secret put ADMIN_EMAILS --project-name <name>     # who approves users; empty = everyone approved
npx wrangler pages secret put ALLOWED_EMAILS --project-name <name>   # optional
npx wrangler pages secret put AUTO_APPROVE --project-name <name>     # optional, e.g. @yourcollege.edu
npx wrangler pages deploy --branch main
```
For local development, create `.dev.vars` with `SESSION_SECRET=…`, `GOOGLE_CLIENT_ID=…`, `ADMIN_EMAILS=admin@example.com` and, optionally, `DEV_LOGIN=1`.
`DEV_LOGIN` lets you sign in as any email without Google. It only works on localhost. Run `(cd store && npx wrangler dev --port 8789)` and `npx wrangler pages dev` side by side.
The `DATA` KV binding in `wrangler.toml` is only used to move records from the first version; a new copy can drop it.

## Submission Desk

A single HTML file with no build step: [`public/desk.html`](public/desk.html).
Add a course with its roster (paste from Excel), create an assignment, then type or scan SAP IDs as copies arrive.
Each copy gets a receipt number and a late flag. You can enter marks, mark copies as returned, print the class list, and export CSV.

## Repository layout

```
public/             index.html (landing), scan.html (phone scanner), desk.html (Submission Desk), fields.js (cover parser, shared)
functions/api/      Pages Function: extract (Workers AI), records, users, export CSV/JSON, import
store/              mdoscan-store worker: one SQLite Durable Object for users, records and AI usage
wrangler.toml       bindings: AI, STORE (Durable Object), DATA (old KV, migration only)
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
