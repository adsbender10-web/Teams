# Skylvo

A workspace for each client, with tasks, documents and requirements, and switches for who on the team can see what.

## Run it

```
npm install
npm run dev
```

Open http://localhost:3000. Nothing else needs installing: the database and uploaded files live in `.data/` on this computer.

Only one program can open that database at a time, so **stop the app before running `npm run demo` or `npm run setup`**.

## Look around with example data

```
npm run demo
```

This fills an empty database with a made-up agency. The accounts are `atul@demo.example` (owner), `ekansh@demo.example`, `ashutosh@demo.example` and `meera@demo.example` (team), and `ralvon@demo.example` (client). They share one password, `DEMO_PASSWORD` in `scripts/demo.ts`. For Atul, Ekansh and Ralvon it also opens Ralvon's vault.

To start again, stop the app and delete the `.data` folder. That deletes everything in it.

## Start for real

With an empty database:

```
npm run setup -- --agency "Agency name" --name "Owner name" --email owner@agency.com
```

The first agency made here runs the website (see "Letting other agencies join"). It prints a link where the owner chooses a password. The owner then invites the team and clients from inside the app. Each invite is a link that works once, for seven days. It's emailed once email is set up (see "Email"); until then, copy and send it yourself. "New link" on the Team and People pages also resets a forgotten password.

## Letting other agencies join

Anyone can run their own agency here, once the owner of the first agency switches on "Anyone can create an agency" in Settings. It's off to begin with, and needs email.

1. They choose "Create your agency" on the sign-in page and enter their email.
2. The emailed link works once, for 24 hours. There they name the agency, add its logo if they like, and choose a password. Nothing exists before that, so nobody can sign up with someone else's address.
3. They start with an empty agency of their own, and add clients and invite people like any other owner.

Agencies never see each other. The first agency runs the website: its owner sees the others' names, owners' emails and how much they use, but nothing of their clients or work. They can pause an agency, which shuts everyone in it out and deletes nothing. Only they see backups and errors (`src/server/site.ts`).

What keeps strangers from using up what everyone shares:

- 3 links an hour for one address, 10 for one internet connection, and 100 a day for everyone together (`src/server/sign-up.ts`).
- 100 MB of files for each new agency, across all its clients (`NEW_AGENCY_MB` in `src/lib/labels.ts`).
- 30 emailed invites a day for each new agency. After that the owner still gets the links to send themselves.

One email address has one account, so someone who is in one agency needs another address for a second. Invoices follow Indian GST for agencies that have a GSTIN, work without one too, and carry the agency's logo once it has uploaded one. `tests/sign-up.test.ts` covers all of this.

## Names and logos

Skylvo shows its own name until the app knows which agency someone belongs to. From then on they see that agency's name and logo in the app, on invites, on the browser tab, in emails and on invoices. An agency without a logo goes by its name. The owner changes both in Settings.

- **Before signing in**, a device shows the agency it last belonged to. Each agency also has a link of its own to share, `/at/<agency>`, for devices that are new to it. Both only change how the page looks: anyone can still sign in there.
- **Any picture will do.** The browser cuts off empty edges and makes a small PNG of it, and the server accepts nothing else (`src/components/logo-field.tsx`, `src/server/input.ts`). Logos are in the database, so they're in every backup.
- **Still Skylvo's own**: signing up, the name under the icon when someone adds the app to their phone's home screen, and the sender's name on emails, which is `MAIL_FROM`.

`tests/brand.test.ts` covers this. The platform's name is in one place, `src/lib/brand.ts`.

## Who sees what

| | Owner | Team member | Client |
|---|---|---|---|
| Adding clients and people, and deciding who sees what | Yes | Never | Never |
| Clients | All | Only those they were added to | Their own |
| Tasks, documents, details | All | Whatever is switched on for them, per client | Documents, their requirements and the project status |
| Tasks and who is doing them | Yes | If switched on | Never |
| Vault | All | If switched on, and the owner has let them in | What they saved themselves |
| Activity history | All of it | The sections switched on for them, and never who was given access | Never |
| Quotations, invoices and payments | All | Never | Their own, once sent |
| Shifts and attendance | Everyone's, and can change them | Their own, plus the message with everyone's result when a shift ends. Changes and leave have to be asked for | Never |
| Daily reports | Everyone's | Their own | Never |

These rules are checked on the server in `src/server/`, not only hidden on the page. `tests/access.test.ts`, `tests/vault.test.ts`, `tests/attendance.test.ts`, `tests/reports.test.ts` and `tests/billing.test.ts` cover them.

## Accounts

Everyone has a Settings page, under their name in the menu. There they change their name and password, and see where they're signed in. Changing a password signs out every other device and is always confirmed by email.

The owner corrects anyone's name or email with "Edit" on the Team page, or "Change email" on a client's People page. A new email ends the links sent to the old one. Only the owner can change their own email, with their password.

Closing a client deletes nothing. The owner brings them back from Settings, with everything as it was.

Sign-in stops after 8 wrong tries for one email, or 40 from one internet connection, for 15 minutes (`src/server/accounts.ts`).

## Changing the owner

There is always exactly one owner. To pass it on, the owner opens Team, then "Hand over ownership", and picks someone on the team who has already joined.

1. The person accepts. If the vault is in use, they choose their own vault password and save their own recovery key.
2. The owner calls them, compares the security code, and confirms with both their passwords. The owner's browser seals every vault's key for the new owner. The server can't do that, because it can't open the keys.

Then everything changes at once. The old owner becomes a team member on every current client, without the vault. Whatever they opened in a vault is marked there until it is changed. Until the last step either of them can stop it, and nothing has changed (`src/server/handover.ts`).

## The vault

Logins, API keys and text such as settings files. Each one is encrypted in the browser of the person saving it, with the browser's own Web Crypto (`src/lib/vault.ts`). The server and database only ever hold the encrypted version, including the names of the items.

- **Vault password.** Everyone who uses the vault chooses one, separate from their sign-in password, because the server sees the sign-in password. It never leaves the browser.
- **The owner goes first.** They get a recovery key once, at setup. If they lose both it and their vault password, **nobody can open the vaults through their account again, and there is no reset.**
- **Letting someone in** takes two steps: switch on Vault for them, then approve them on the client's Vault page once they have chosen a vault password. Compare the security code with them on a call first. It proves the request is really theirs. The browser only shows someone's own code after checking it against their unlocked private key.
- **Someone who forgets their vault password** (not the owner) can start again, and the owner lets them back in.
- **Opening a secret is always recorded.** The server hands over one encrypted secret at a time and notes who asked. The owner sees the list.
- **After removing someone**, anything they opened, saved or changed is marked until the secret itself is changed. Changing it at the source is what really protects it.

- **Replacing a vault password or recovery key** always tells the person, in the app and by email, in case someone else is using their account.

What it does not protect against:

- Someone who takes over the server and changes the website's code, or who can write to the database. Reading a copy of the database gives them nothing readable, but with write access they could delete items, or swap a vault's key so that secrets added later are sealed for them.
- Someone signed in as another person. They can't read anything without the vault password, but they could delete items or replace that person's vault password.
- A device with a virus on it, or a person who was let in keeping a copy. A removed person can no longer get anything from the server, but the vault's key itself is not replaced.

Only the vault is encrypted this way. Don't put secrets in documents, requirements, tasks or comments.

The vault needs `https://`, or `localhost` while developing.

## Quotations and invoices

The owner finds these under Billing. Clients have a Billing tab with their own. Team members never see any of it, and there is no switch for it.

1. **Billing details** hold the business name, address, country, GSTIN or other tax number, bank account, UPI ID, and the number the next invoice should have, to carry on from invoices made elsewhere. None of it is required, and the same goes for the client’s details, the SAC code, the last day to pay and the client’s email. Whatever is empty is left out, and only what is filled in is checked. Sending needs a price and nothing else.
2. **A quotation** goes to a client, or to a *lead*: someone who isn't a client yet. A lead gets a login that shows their quotations and invoices and nothing else. One button turns them into a client with a workspace.
3. **Accepting it** makes the invoice and sends it straight away. Invoices can also be made by hand.
4. **Payments** are noted by hand, in full or in part. Nothing is paid through this app. The invoice shows the bank details and a UPI code with the amount filled in.
5. **Reminders** go to the client two days before the last day to pay, the day after it, and after one and two weeks. They stop once it's paid, and can be switched off.

How it's kept right:

- Numbers are given out when something is sent, without gaps, and start again each April (`INV/26-27/0001`).
- What was sent can't be changed, and it keeps the addresses and bank details of that day. An invoice is cancelled, not deleted.
- Tax is one GST line. New lines start at 18%, or without GST for a client abroad, and each can be changed. Bills sent before this change keep the CGST with SGST, or IGST, they went out with. An agency outside India types its own tax rates. It’s only called a “Tax invoice” with a GSTIN on it. Money is counted in whole paise, and the total is rounded to the nearest rupee. The sums are in `src/lib/billing.ts`.

Not covered: GST shown as CGST with SGST or as IGST, which the GST rules ask for on a registered business’s tax invoice, e-invoicing with an IRN, which is compulsory above a certain yearly turnover, clients in a Special Economic Zone, the export wording GST wants for clients abroad (add it under Terms), credit notes, and currencies other than rupees. Have an accountant look at the first invoice.

## Shifts and attendance

The owner gives each person a shift on the Attendance page: start and end, working days, and the hours that make a full day. Shifts can run past midnight; the day counts as the one they started on.

- **Clocking in** works from 30 minutes before the shift until it ends. People can clock out for a break and back in. Only clocked-in time counts, by the server's clock. More than 10 minutes after the start is marked late.
- **Results.** Reaching the full-day hours is a full day, half of that is a half day, less is "under half a day", and nothing is absent. The rules are in `src/lib/shifts.ts`.
- **When a shift ends**, whoever is still in is clocked out. The owner and the whole team get one message with everyone whose shift ended at that time, and each person gets their own "Shift complete" message with their hours. Messages go to the inbox and pop up on any open page.
- **The owner can correct any day**: what it counts as, or the clocked times themselves. Leave can be marked ahead of time. The person is told.
- **People ask** for leave, or for the right times on a day in the last month. Nothing changes until the owner approves it (`src/server/requests.ts`).
- **Holidays** are for the whole agency. Nobody has a shift that day. One added afterwards takes the absences back.
- **Someone who hasn't clocked in** 10 minutes after the start gets a reminder, and the owner hears who it is. Once for each shift.
- **The month** adds up everyone's days, hours and times late, and downloads as a file for Excel.

The server checks for finished shifts every 15 seconds (`src/server/clockwork.ts`), whether or not anyone has the app open. If the server was off, it catches up on the last 7 days when it starts again, and skips messages for shifts that ended more than 12 hours ago. A host that puts the server to sleep would delay the messages.

## Daily report

Each person's day, collected by the app and finished in their own words (`src/server/reports.ts`).

1. **It fills itself in** with the tasks someone finished, what is in progress, and the files, comments and changes they made. Nothing about the vault, people or billing is ever in it.
2. **They add** how it went, what they're stuck on and what's next. A reminder comes 15 minutes before their shift ends, or half an hour before the summary, whichever is first. Reports can be written for today and yesterday.
3. **The owner gets everyone's day** at 20:00, or the time chosen on the Daily report page: in the inbox, as a notification, and as an email with everything in it. It can also be copied as text for a chat. Whoever writes one later gets the owner a message of its own.

Nothing is sent on a day nobody worked. Team members only see their own, because a report names clients others may not work for.

## Notifications

Everything that reaches someone's inbox can also go to their phone or computer, while the app is closed. Each person switches it on in Settings, on each device. It's free and needs no account anywhere: browsers pass the messages on through their own services, encrypted for that one device (`src/server/push.ts`, `public/sw.js`).

- **iPhone and iPad** only allow it for an app on the Home Screen: Safari, Share, Add to Home Screen. The Android app in `android/` can't show them, so use Chrome there.
- **Signing out** ends them on that device.
- News is sent once, within a minute, and not if it was read by then. More than three things at once become one notification.
- The website makes its own signing key the first time and keeps it in the database. It isn't in backups, so after a restore people switch notifications on again.

`tests/reports.test.ts` covers this and the daily report.

## Search and filters

The search box in the menu finds clients, tasks, files (by the name of any version) and what clients asked for. Every word has to match, in any order, and a client's name narrows it down: "ralvon login". People only find what they can already open, so turning a switch off also takes it out of their search (`src/server/search.ts`). Clients have the search on their Documents page instead. Vault items are never searched, because the server can't read them.

On a computer, the search button in the menu, or Ctrl K (⌘K on a Mac), opens a window that finds clients, pages, tasks and files while you type. It follows the same rules.

Tasks can be filtered by client, person, status, priority and due date. The filters are part of the page's address, so a filtered page can be bookmarked.

## The look

Everyone starts in light. The moon and sun button switches to dark and back, and each device remembers its own choice (`src/components/theme-switch.tsx`). Colours are in `src/app/globals.css`, each with a light and a dark side. Yellow only ever means today, or something that needs you today. Invoices are always dark ink on white paper, also in dark mode.

## Activity history

Each client has an Activity tab that lists who did what and when: tasks, files, status and details, vault changes, and who was given access. It can be filtered by kind and person.

It keeps names of things, so a deleted task or file still shows by name. It never keeps the text of a comment or note, or anything about what is inside the vault. Openings of secrets have their own log on the Vault page. When a section is switched off for someone, its past disappears for them too (`src/server/activity.ts`).

## Email

Without any settings, the app works as before and sends nothing. To turn email on, make a file called `.env` next to this README and restart the app. **Never put real passwords or keys in `.env.example` or any other file that goes to GitHub.** `.env` is ignored by git.

**With Gmail** (good for trying it out). In the Google account, turn on 2-Step Verification, then create an app password. Your normal password won't work.

```
MAIL_FROM="Skylvo <you@gmail.com>"
SMTP_HOST=smtp.gmail.com
SMTP_USER=you@gmail.com
SMTP_PASSWORD=the 16 letters, without spaces
```

Any other mailbox works the same way. Add `SMTP_PORT` if it isn't 465.

**With [Resend](https://resend.com)** (better for the real website). Add your own domain there first, then:

```
MAIL_FROM="Skylvo <teams@yourdomain.com>"
RESEND_API_KEY=re_...
```

**While testing**, add `MAIL_TEST_TO=you@gmail.com`. Every email then goes to you, whoever it was meant for. Remove it before going live. Without it, the demo accounts get nothing, because `demo.example` isn't a real address.

The owner can send a test and see failed emails under their name in the menu.

**Forgotten passwords.** Once email is on, the sign-in page has a "Forgot your password?" link. It emails a link that works once, for one hour, at most three times an hour for each address. The page never says whether an address has an account. The vault has its own password, which this doesn't change.

What gets sent:

- **Invites and new-password links**, straight away. The link is never stored.
- **The team:** what reaches their inbox in the app, including shift results. The owner’s daily report is an email of its own. It waits two minutes, skips what was read meanwhile, and combines the rest, with at least ten minutes between emails to one person.
- **Clients:** status changes, files and comments from the agency, planned calls, what the owner is waiting for, quotations, invoices and payment reminders. Never tasks or team members' names.

Everyone chooses what they get, on their settings page. A failed email is tried six times over about nine hours. Vault contents are never in an email, but titles and the start of comments are, so keep secrets in the vault. The rules are in `src/server/emails.ts`, covered by `tests/emails.test.ts`.

## File storage

Each client's files can take up to 250 MB, counting every version and uploads still on their way. The owner changes that on the client's Documents page. When it's full, nothing is deleted, but nobody can add files there. The owner gets a message once a client passes 90%.

There is also a limit for all files together, because Vercel's free plan keeps 1 GB and **shuts away every file for 30 days** when that is passed. So with Vercel's Blob storage, uploads stop at 900 MB. After moving to a paid plan, raise it with `FILES_LIMIT_MB`, for example `20480` for 20 GB. `0` means no limit. On a server with its own disk there is no such limit until you set one.

Space is set aside before a file is stored, so files arriving together can't both take the last of it. Uploads nobody finished are cleared after an hour (`src/server/room.ts`, covered by `tests/storage.test.ts`). Vault items are small and kept in the database, so they don't count.

## Backups

Once a day the whole database is copied and compressed, and kept for 14 days where the files are kept: Vercel's Blob storage, or `FILES_DIR`. Supabase's free plan makes no backups of its own. The owner of the first agency sees the last one under Settings, "How the app is doing", and it turns red when there hasn't been one for two days.

Vault items stay sealed in it. It does hold names, emails and password hashes, so treat a copy like the database itself. **Uploaded files aren't in it.** Neither are sign-ins and invite links, so everyone signs in again after a restore.

To restore, make a new empty Postgres database and get the latest `backup-<day>.json.gz` from the Blob store in Vercel's dashboard. Then, with the version of the app it was made with or a newer one:

```
npm install
npm run restore -- backup-2027-01-31.json.gz
```

Set `DATABASE_URL` to the new database first; without it, the backup goes into the local one in `.data/`, which is a good way to try it. It refuses a database that already has an agency in it. Then point the website at the new database and deploy (`src/server/backup.ts`).

## Moving the database

To move the live website to another Postgres, for example a Supabase project in another region:

1. Make the new, empty project. Copy its **Transaction pooler** address, with the password filled in.
2. In Vercel, add it as `MOVE_TO_DATABASE_URL`, for Production only. Leave `DATABASE_URL` as it is.
3. Deploy. The build prepares the new database, builds the website, and then copies everything across. While it copies, and until the new version is live, people can read but not save. The build log ends with "Moved everything from … to …".

If anything fails, the website goes on with the old database. Everyone signs in again afterwards. The old database can only be read from then on (`src/db/move.ts`).

**To take it back**, delete `MOVE_TO_DATABASE_URL` and deploy again. What was saved since the move stays behind in the new database.

**To finish**, after a week or so: put the new address in `DATABASE_URL`, delete `MOVE_TO_DATABASE_URL`, deploy, check that the website still has everything, and only then delete the old project.

## When something goes wrong

Errors are counted per kind and kept for 30 days, under Settings, "How the app is doing". They say which kind of page failed and why, without addresses or anything people typed (`src/server/problems.ts`). Vercel's free plan keeps its own log for only an hour.

`/api/health` answers 200 when the website can reach its database, and 503 when it can't. A free uptime service can watch it.

## On phones

**Android.** The app in `android/` opens the hosted website full screen, and handles choosing files, saving downloads, opening Google Meet and having no internet. Changes to the website reach phones by themselves; a new APK is only needed when `android/` or the address changes. It needs Android 10 or newer.

Once the website is hosted, with Android Studio installed:

```
npm run apk -- --url https://teams.example.com
```

This makes `android/7DOT-Teams.apk`. The first build also makes a signing key in `android/signing/`. **Keep a private copy of that folder and never share it.** Phones refuse updates signed with a different key. For an update, raise `version` in `package.json` first.

To test before hosting, connect a phone by USB with USB debugging on, keep `npm run dev` running, and use the `adb` that comes with Android Studio (in `platform-tools`):

```
npm run apk -- --url http://localhost:3000
adb reverse tcp:3000 tcp:3000
adb install -r android/7DOT-Teams-test.apk
```

The test app only works while the cable is connected.

**iPhone.** Open the hosted website in Safari, then Share, then Add to Home Screen.

## Put it online

### On Vercel

1. Link the folder: `npx vercel link`.
2. Make a free Supabase project in Mumbai (`ap-south-1`), next to where `vercel.json` runs the app (`bom1`). Every page asks the database several things one after another, so a database on another continent makes pages take seconds. Copy its **Transaction pooler** address (Connect, at the top) into a Vercel variable called `DATABASE_URL`, for Production. Neon works too. Each deploy shuts Supabase's public web API out of every table (`src/db/lockdown.ts`).
3. Add a **private** Blob store for files: `npx vercel blob create-store 7dot-files --access private`. It sets `BLOB_READ_WRITE_TOKEN`.
4. Optional: `MAIL_FROM` and `RESEND_API_KEY` for email, and `APP_URL` if you use your own domain.
5. Deploy with `npx vercel --prod`. The database is brought up to date first (`scripts/migrate.ts`).
6. For the owner's account, set `SETUP_OWNER_EMAIL` (and `SETUP_OWNER`, `SETUP_AGENCY`) before the first deploy. The build log then shows a link where the owner chooses a password. It happens only while the database has no agency.

`.vercelignore` keeps private data, `.env` files and the Android signing key from being uploaded.

**Timed work.** Vercel runs nothing between visits, and its free plan has a schedule of once a day. So with Supabase, each deploy sets the database to call `/api/tick` every minute (`src/db/every-minute.ts`), which closes shifts and sends reminders, daily reports, notifications and emails on time. The build log says "Supabase calls the website every minute." With another database it happens whenever someone has the app open, and once a day at about 8:30 pm India time; on the Pro plan, change the schedule in `vercel.json` to `* * * * *` instead. Hours are always recorded up to the real end of the shift, however late it's closed.

### On a server with a disk

It needs a host that runs Node and has **Postgres** and **a disk that survives updates**. These steps are for Railway (about $5 a month and up; its free plan allows only one disk, and this needs two).

1. Make a project with a PostgreSQL database and an empty service for the app.
2. Give the app's service a volume mounted at `/data`.
3. Set its variables:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `FILES_DIR` = `/data/files`
   - `APP_URL` = its public address, starting with `https://` (Settings, Networking, Generate Domain)
   - `MAIL_FROM` and `RESEND_API_KEY` for email. Railway blocks SMTP, including Gmail, below its Pro plan.
4. Set the health check to `/api/health`. It only passes when the database, the disk and the settings all work.
5. Deploy with `railway up`, then make the owner's account from inside the service: `railway ssh`, then `npm run setup` as above.
6. Turn on daily backups for **both** volumes. They are off by default on the Hobby plan.
7. Build the Android app with that address (see "On phones").

Without those settings the website refuses to start, because a host wipes its own disk at every update.

## Checks

```
npm run typecheck
npm test
npm run build
```

GitHub runs these for every push to `main` and every pull request, and the tests once more against a real Postgres (`.github/workflows/checks.yml`). A push to `main` also deploys, whether or not the checks pass, so for anything risky open a pull request first.
