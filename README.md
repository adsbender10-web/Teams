# 7DOT Teams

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

It prints a link where the owner chooses a password. The owner then invites the team and clients from inside the app. The app doesn't send email yet, so each invite is a link to copy and send. Links work once, for seven days. "New link" on the Team and People pages also resets a forgotten password.

## Who sees what

| | Owner | Team member | Client |
|---|---|---|---|
| Clients | All | Only those they were added to | Their own |
| Tasks, documents, details | All | Whatever is switched on for them, per client | Documents, their requirements and the project status |
| Tasks and who is doing them | Yes | If switched on | Never |
| Vault | All | If switched on, and the owner has let them in | What they saved themselves |
| Shifts and attendance | Everyone's, and can change them | Their own, plus the message with everyone's result when a shift ends | Never |

These rules are checked on the server in `src/server/`, not only hidden on the page. `tests/access.test.ts`, `tests/vault.test.ts` and `tests/attendance.test.ts` cover them.

## The vault

Logins, API keys and text such as settings files. Each one is encrypted in the browser of the person saving it, with the browser's own Web Crypto (`src/lib/vault.ts`). The server and database only ever hold the encrypted version, including the names of the items.

- **Vault password.** Everyone who uses the vault chooses one, separate from their sign-in password, because the server sees the sign-in password. It never leaves the browser.
- **The owner goes first.** They get a recovery key once, at setup. If they lose both it and their vault password, **nobody can open the vaults through their account again, and there is no reset.**
- **Letting someone in** takes two steps: switch on Vault for them, then approve them on the client's Vault page once they have chosen a vault password. Compare the security code with them on a call first. It proves the request is really theirs.
- **Someone who forgets their vault password** (not the owner) can start again, and the owner lets them back in.
- **Opening a secret is always recorded.** The server hands over one encrypted secret at a time and notes who asked. The owner sees the list.
- **After removing someone**, anything they opened is marked until it is changed. Changing it at the source is what really protects it.

What it does not protect against: someone who takes over the server and changes the website's code, a device with a virus on it, or a person who was let in keeping a copy. A removed person can no longer get anything from the server, but the vault's key itself is not replaced.

Only the vault is encrypted this way. Don't put secrets in documents, requirements, tasks or comments.

The vault needs `https://`, or `localhost` while developing.

## Shifts and attendance

The owner gives each person a shift on the Attendance page: start and end, working days, and the hours that make a full day. Shifts can run past midnight; the day counts as the one they started on.

- **Clocking in** works from 30 minutes before the shift until it ends. People can clock out for a break and back in. Only clocked-in time counts, by the server's clock. More than 10 minutes after the start is marked late.
- **Results.** Reaching the full-day hours is a full day, half of that is a half day, less is "under half a day", and nothing is absent. The rules are in `src/lib/shifts.ts`.
- **When a shift ends**, whoever is still in is clocked out. The owner and the whole team get one message with everyone whose shift ended at that time, and each person gets their own "Shift complete" message with their hours. Messages go to the inbox and pop up on any open page.
- **The owner can correct any day** or mark leave ahead of time. The person is told.

The server checks for finished shifts every 15 seconds (`src/server/clockwork.ts`), whether or not anyone has the app open. If the server was off, it catches up on the last 7 days when it starts again, and skips messages for shifts that ended more than 12 hours ago. A host that puts the server to sleep would delay the messages.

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

## Not built yet

- Email notifications, activity history and storage limits.

## Put it online

It needs a host that runs Node and has **Postgres** and **a disk that survives updates**. These steps are for Railway (about $5 a month and up; its free plan allows only one disk, and this needs two).

1. Make a project with a PostgreSQL database and an empty service for the app.
2. Give the app's service a volume mounted at `/data`.
3. Set its variables:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `FILES_DIR` = `/data/files`
   - `APP_URL` = its public address, starting with `https://` (Settings, Networking, Generate Domain)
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
