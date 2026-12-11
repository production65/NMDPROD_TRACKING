# NMD Daily Production Report – GitHub + Firebase setup

A static web app (no build step, no login). Everyone opens the same URL and sees the same live report.
Anyone can open **Upload**, drop the daily DPR `.xlsx`, check the preview and press **Publish** – the dashboard
updates for everybody within a second.

```
Browser ──reads/writes──▶ Firebase Firestore  (dpr/current + dpr_history/*)
   ▲
   └── served by Firebase Hosting ◀── GitHub Actions deploys on every push to main
```

Everything below uses the free **Spark** plan.

---

## 0. Try it locally first (2 minutes, no Firebase needed)

```bash
npm install          # only needed for the parser test
npm run serve        # → http://localhost:8080
```

Until Firebase is configured the app runs in **Local mode** (data kept in your browser only), showing the bundled
December sample. Upload works, so you can test with your Excel straight away.

---

## 1. Create the Firebase project

1. <https://console.firebase.google.com> → **Add project** → name it (e.g. `nmd-dpr`). Google Analytics: off.
2. **Build → Firestore Database → Create database**
   - Location: `asia-south1 (Mumbai)` (cannot be changed later)
   - Mode: **Production mode** (our `firestore.rules` file replaces the default rules in step 5).
3. **Project settings (gear icon) → General → Your apps → `</>` Web** → register app `nmd-dpr-web`
   (do **not** tick “Firebase Hosting” here). Copy the `firebaseConfig` values.

## 2. Paste the config into the app

Edit `js/firebase-config.js`: set `enabled: true` and replace every `PASTE_…` value.
(These values are not secrets – they only identify the project. Safe to commit.)

Edit `.firebaserc`: replace `YOUR_FIREBASE_PROJECT_ID` with your project id (e.g. `nmd-dpr`).

## 3. First deploy from your computer (also deploys the security rules)

```bash
npm install -g firebase-tools
firebase login
firebase deploy --only hosting,firestore
```

The CLI prints your live URL: `https://<project-id>.web.app`. Open it → badge top-right shows **● Live (Firebase)**.
Go to **Upload**, drop your Excel, **Publish**. Done.

> If publishing says `permission-denied`, the rules were not deployed – run the command above again.

## 4. Put the code on GitHub

Use a **private** repository: `tests/sample.xlsx` and `data/seed.json` contain your real production numbers.
(Delete both and `npm test` if you do not want them in the repo; the app does not need them – it just shows an empty
state until the first upload.)

```bash
git init -b main
git add .
git commit -m "NMD DPR dashboard"
gh repo create nmd-dpr --private --source=. --push      # or create the repo on github.com and `git remote add origin … && git push -u origin main`
```

## 5. Auto-deploy from GitHub (pick ONE of the two ways)

### 5a. Easiest – let Firebase set it up

```bash
firebase init hosting:github
```
Answer: your repo `owner/nmd-dpr` → *set up the workflow to run a build script?* **No** →
*deploy on merge to `main`* **Yes**. It creates the service-account secret and a workflow file for you.
Then delete the `deploy.yml` from this kit (or keep only one) so two workflows don’t deploy.
This method deploys **Hosting only**; rules rarely change, redeploy them with `firebase deploy --only firestore`.

### 5b. Use the workflow included in this kit (`.github/workflows/deploy.yml`) – deploys Hosting + rules

1. Google Cloud console → **IAM & Admin → Service accounts** (same project) → **Create service account** `github-deploy`.
2. Grant roles: **Firebase Hosting Admin**, **Firebase Rules Admin**, **Service Usage Consumer**.
3. Service account → **Keys → Add key → JSON** → a file downloads.
4. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `FIREBASE_SERVICE_ACCOUNT`
   - Value: paste the **entire contents** of the JSON file. Then delete the file from your computer.
5. Push to `main` (or **Actions → Deploy to Firebase → Run workflow**). Green tick = live.

## 6. Day-to-day use

| Who | What |
|---|---|
| Anyone | Open the URL, browse Dashboard / Catalogue status / Daily plan / Daily trend / Dispatch log / ZV forecast. |
| Whoever prepares the DPR | **Upload** → choose the day’s `NMD - DPR … .xlsx` → check the preview (month, statement date, totals) → **Publish**. |
| Mistake? | **Upload → Upload history → Restore** brings back any of the last 10 versions. |

### What the app reads from the workbook
It finds tables by their headers, so you can keep editing the workbook as you do today. Hidden/old month sheets are ignored.

| Sheet (visible) | Used for |
|---|---|
| `Dec-26` (month sheet with the **CAT No** table) | KPIs, family summary, catalogue status, today/tomorrow plan, show stoppers |
| `Dec-Summery` (**Particular** table) | Daily target / plan / achieved and cumulative charts |
| `Trend Summary` (**Date** table) | Family-wise plan vs actual, reasons for loss |
| `Dec Plan-26` (**Customer Category** table) | Daily plan matrix |
| `ZV-…` (**DB Family / ZV** table) | 3-month demand forecast |
| `Export DBs`, `Dispatched` | Export table, dispatch log for the month |

A new month works the same way: upload the new workbook; the newest visible month sheet is picked automatically.

---

## Security – please read (no login by design)

Because there is no login, **anyone who knows the URL can view the data and publish a new upload.** Mitigations built in:
- Rules allow only the two report paths, a fixed set of fields and < 900 KB; nothing else in the database is reachable.
- The live document can’t be deleted; each upload is also stored in `dpr_history` and can be restored.

Recommended: share the URL only inside the company, and use a non-obvious project id. If you later need real protection,
the smallest change is Firebase Authentication (Google sign-in restricted to your company domain) plus
`allow write: if request.auth != null && request.auth.token.email.matches('.*@yourcompany.com')` in `firestore.rules`.

## Costs / limits
Spark plan limits are far above this app’s use (one ~35 KB document per upload; 50k reads and 20k writes per day free).
`dpr_history` grows by one small document per upload – delete old ones from the console whenever you like.

## Troubleshooting
| Symptom | Fix |
|---|---|
| Badge says **Local mode** on the live site | `enabled: true` not set / config not pasted in `js/firebase-config.js`, or push not deployed yet. |
| `permission-denied` on Publish | `firebase deploy --only firestore` (rules not deployed), or you changed the field names in `store.js` without updating the rules. |
| Upload says “Could not find the ‘CAT No’ catalogue table” | The file isn’t the DPR workbook, or the month sheet header text changed. |
| Numbers look stale | Hard refresh (Ctrl+Shift+R); Hosting sends `no-cache` for js/css/json so this should be rare. |
| Actions run fails at “Check project id” | Replace `YOUR_FIREBASE_PROJECT_ID` in `.firebaserc`. |

## Project layout
```
index.html               page shell
css/styles.css           styling (light + dark)
js/app.js                views, charts, upload flow
js/parser.js             Excel → JSON (header-based; also used by tests)
js/store.js              Firestore (cloud) / localStorage (local) storage
js/firebase-config.js    ← paste your Firebase web config here
data/seed.json           bundled sample shown until the first upload
firebase.json            Hosting + Firestore config
firestore.rules          security rules
.firebaserc              ← your project id
.github/workflows/deploy.yml   CI deploy
tests/                   parser test + seed generator (npm test / npm run seed -- file.xlsx)
```
