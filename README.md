# Padel club app (store version)

Match scheduling, live scores and stats for a padel group. One admin app (`index.html`), one player app (`player.html`) and printouts (`print.html`), run by `server.js`.

## Run it

- Locally: `node server.js`, then open http://localhost:4173 (local admin PIN 2468).
- On Render: Build Command `npm install`, Start Command `node server.js`.

## Settings on the server (environment variables)

| Name | What it does |
|---|---|
| `PADEL_ADMIN_PIN` | Admin PIN. Required in production. |
| `DATA_DIR` | Folder for the data file. Point it at a Render disk so data survives restarts. |
| `PUBLIC_HOST` | The app's web address, e.g. `padel-for-store.onrender.com` (used in the Ask guide). |
| `PUSH_CONTACT` | Contact for match alerts, e.g. `mailto:you@example.com`. |
| `REPORT_KEY` | Key for the daily set-up report. |
| `ANTHROPIC_API_KEY` | Optional: lets Ask answer with Claude. |

## First start

A new install starts with an empty roster. In the admin app, open **Roster → 🏟 Club settings** and enter the club name, organizer, phone and (optionally) the courts' location for the weather. Every page, printout, email and alert then uses those details.
