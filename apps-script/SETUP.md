# MDoScan phone scanner: setup (about 10 minutes, one time)

You take a phone photo of a report cover. The app reads the text in it (Google Drive OCR, free) and fills in:
**file type (Assignment / Lab file), student name, SAP ID, batch, subject, course code, GitHub repo, and the scan date and time**.
You check the details, tap **Save**, and a new row appears in a Google Sheet in your Google account.

Everything runs inside your own Google account. You don't need an API key, a server, or any payment.

## 1. Create the script
1. Sign in to Google as the account you want to use, then open **https://script.google.com** and click **New project**. Rename it to `MDoScan`.
2. **Code.gs**: delete the sample code in the editor and paste in the whole of `Code.gs` from this folder.
3. Click **＋ → Script** and name the file `Parser`. Paste in `Parser.gs`.
4. Click **＋ → HTML** and name the file `Index`. Paste in `Index.html`.
5. Open **Project Settings (⚙)**, tick **Show "appsscript.json" manifest file in editor**, go back to the editor, and replace that file's contents with `appsscript.json`.
6. Click **Save (💾)**.

## 2. First run (grants permissions and creates the Sheet)
1. In the function dropdown at the top, choose **`setup`** and click **Run**.
2. Click **Review permissions**, choose your account, then **Advanced → Go to MDoScan (unsafe) → Allow**.
   The warning appears only because this is your own unpublished script.
3. Open **Execution log**. It prints the link to a new Google Sheet called **Hard Copy Submissions**, which has three tabs:
   - **Submissions**: one row per scanned file
   - **Roster** (optional): paste your class list here as SAP ID | Name | Roll No | Batch | Course code. When a scanned SAP ID matches, the name and batch come from the roster, so OCR spelling mistakes don't matter.
   - **Deadlines** (optional): Course code | Title contains | Due date & time (for example `CSEG2060 | Unit VI | 28/11/2026 23:59`). Scans made after that time are marked **Late? = Yes**.
   It also creates a Drive folder called **Hard Copy Scans** for the photos, the JSON backup and CSV exports.

## 3. Deploy to your phone
1. Click **Deploy → New deployment**, then click the gear and choose **Web app**.
2. Set **Execute as: Me** and **Who has access: Only myself**.
3. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).
4. Optional: paste the URL into the box on **https://mdoscan.pages.dev** so you can open your scanner from there.
5. On your phone, open the URL in Chrome or Safari while signed in to the same Google account, then use **Add to Home Screen** to get an app icon.

## Using it
- Tap **📷 Scan cover page**. Hold the phone over the cover so the page fills the frame and the text is upright.
- The fields fill in after about 5–10 seconds. Fix anything that's wrong, then tap **✓ Save to Sheet**.
  - If a cover was photographed sideways and nothing was read, tap **⟳ Rotate**, then **↻ Read again**.
  - When you have a stack of the same assignment, tick **Keep type, subject & title for the next scans**.
  - If the same SAP ID is scanned twice for the same subject and title, you get a warning. A duplicate row is highlighted orange.
- Each row records the **scan date** and **scan time**, plus a link to the photo.

## Backup and CSV
- After every save, `hardcopy-backup.json` in **Drive › Hard Copy Scans** is rewritten with all records, so it's always current.
- In the app, **⬇ CSV** creates a dated CSV (UTF-8 and Excel-friendly, with SAP IDs kept as text) and downloads it. **⬇ JSON backup** downloads the backup file.
- In the Sheet you can also use **File → Download → CSV**.

## Sheet columns
Scan date · Scan time · Type · Subject · Course code · Student name · SAP ID · Batch · GitHub repo · Title · Roll No · Date on cover · Late? · Remarks · Photo · Duplicate? · In roster?

## Updating the code later
After pasting new code, go to **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. The URL stays the same.
