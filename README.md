# Addison Reserve Padel · 28.3

**New in 28.3:** **➕ Guest fill-ins** (Roster tab): add an outside player who fills a spot without replacing anyone. Give him a **Rank** (Strong / Average / Developing, or “plays like” a group player) so the app builds even courts. Fill-ins join today’s players for Generate, appear in every court’s player list, are never scorekeepers, and are not ranked; their matches are listed under Guest players. The existing guest who replaces a player is now called **Guest sub**.




**New in 28.2:** **✉ Email courts** button (and an offer to email right after 💾 Save courts) opens your email with the line-up, scorekeepers, subs and any saved scores. Saved files use the date of play — stats CSVs are named like “Addison Reserve Padel · Nov 6 · Player Stats.csv”, and the printed court sheet saves as “Addison Reserve Padel · Nov 6”. Sub dropdown: choosing a sub no longer adds that player to other matches, the 5-second refresh no longer redraws the page while a dropdown is open or a save is in progress.

**New in 28.1:** a **🔍 Are there duplicates?** button on Courts & match scores (checks for anyone listed twice in a match, partners repeated today, subs used twice, and duplicate roster names). Subs: any roster player can now be picked as a sub (picking one ticks them Here), every match has **+ Add sub** even with nobody on the bench, and a player ticked Here after the schedule is made gets a sub row automatically.
**New in 28:** every saved court shows its winner (🏆 Winner: …) in Today's Match Results, with the ★ Golden Point – 50% weighted notice kept on Golden Point matches. Player rankings now include an **Attendance weight**: players with fewer games than the group average are weighted down in proportion (half the average games = 50%).
Builds balanced padel matches for up to three courts, collects each court's score, totals the day on **Today's Match Results**, and adds each finished day to running **Player** and **Team Cumulative Stats**.

## Install (once per new version)

1. Right-click the downloaded ZIP → **Properties** → tick **Unblock** → **OK**. Then extract it.
2. Double-click **Install.cmd**. If Windows shows "Windows protected your PC", click **More info → Run anyway** (only this once).
3. An **Addison Reserve Padel** icon appears on your Desktop (and in the Start menu). The app opens on the admin PIN page.

From then on, just double-click the Desktop icon: no prompts, straight to the PIN page (PIN `2468`).
The installer copies the app to `%LOCALAPPDATA%\AddisonReservePadel\app`. Your saved results stay in
`%LOCALAPPDATA%\Courtwise-v13`, so installing a new version never touches your stats.

Players' page: Start menu → **Addison Reserve Padel - Players**.
Without installing, `Admin.bat` / `Player.bat` still work, or run `node server.js` and open http://localhost:4173/?view=admin.

## A day of play

1. **Roster**: tick "Here" for everyone playing.
2. Top bar: **Matches** (rounds), **Sets per match** (the score total), **Courts**, **Date played** (no future dates without the admin PIN).
3. **Generate schedule.** Adjust starters with the name dropdowns; confirm subs in each match's **Substitutes** list (tick **Use**, or pick a different sub / player).
4. Press **Publish line-up to players** so players can see it. If you change anything later, the button turns orange — press **Republish**.
5. Enter each court's score and press its **Save** button — players see each score as soon as it's saved.
6. When every court is saved, the **Save Today's Match Results to Cumulative Stats** button blinks green — press it. It turns solid green and the day resets to 0.
7. **Player / Team Cumulative Stats**: running totals, learned levels, best partnerships; save to your hard drive as CSV.

## Player app (view only)

Players open **/player.html** — on this computer via Start menu → *Addison Reserve Padel - Players*, or on their phones over the club Wi-Fi at the address shown on the admin's publish bar (e.g. `http://192.168.1.20:4173/player.html`). On iPhone, Share → *Add to Home Screen* makes it an app icon.
It shows the published **Line-up** (with subs), live **Results**, and **Standings** / best partnerships. Players pick their name to highlight their own matches. Nothing can be changed from the player app.
If phones can't connect, Windows Firewall may be blocking Node.js — allow it on *Private* networks when Windows asks.

## Remote players

For players connecting from anywhere, deploy with the included `render.yaml` and set a private `PADEL_ADMIN_PIN`.

## Version 18.2 — the three apps

| Address | What it is |
|---|---|
| `/player.html` | **Player app** (live): My Court (pick your name + match, drawn on a padel court), Today's Results, Stats (rank card, ▲▼ movement, sortable tables), Rules (search, open/close sections). Scorekeepers enter scores here. |
| `/tour/` | **AR Padel Tour** (offline): 4-minute voice + animation tour with Spanish guitar, plus a practice mode (`/tour/court.html` …) with sample names. Never talks to the scores server; installs to the home screen and works offline. |
| `/get.html` (or `/get`) | **Get the app** page: QR codes and links for the tour, the player app and the quick guide. |
| `/print.html?p=lineup` · `?p=stats` · `?p=guide` | **Print pages**: line-up & courtside score sheet (published line-up), stats sheet, one-page player quick guide. In the admin app: **🖨 Print ▾**. In the player app: Rules → Help & printouts, and Stats → Print. |

## Version 18.4 — first-time opening and Ask a question

- **First open (once per phone):** padel photo with a recorded welcome (voice + Latin pop) → *Take the tour* (QR + button) → tour with recorded voice → *Got it* → *Let's practice* → *I'm comfortable* → live app. Files: `opening.jpg`, `opening.mp3`, `tour/tour-voice.mp3`.
- **Ask a question** (Rules tab and practice Rules): answers come from Claude when the Render service has an `ANTHROPIC_API_KEY` environment variable; without it, answers come from the built-in club guide. Optional `ASK_MODEL` overrides the model. Limited to 30 questions per hour per device.

## 18.4.1
- Opening welcome and tour voice slowed down (about 14% slower); captions and tour screens re-timed.
- Scorekeeper sheet: picking a 3–3 (level) score now asks "Who won the Golden Point?" — in the live app and in practice.
- Tour: if a phone won't play the sound, the screens and captions keep moving and a "No sound? Tap here" button appears.
- Rules tab: "🔊 Listen to the club rules" — a recorded voice reads the AR Court Rules and each rule lights up as she reads it (new file rules-voice.mp3).
- Practice round uses all 22 members; tour now voices the "Ask a question" line.

## 18.5 — Line-up alerts
- Players can turn on **🔔 line-up alerts** in the player app (a bar under the tabs, and under Rules). iPhone: add the app to the Home Screen first.
- When the admin publishes a new day's line-up, every phone with alerts on gets a notification; tapping it opens the player app. Re-publishing changes for the same day does not alert again.
- Admin: **🔔 Test alert** button next to Publish.
- Built in (no new packages). Keys and sign-ups are kept in DATA_DIR/push.json on the Render disk.

## 18.6 — How it works
- New page **/how.html**: a narrated walkthrough of the admin app (on a laptop or phone), with "What players see" beside each step. Audio: how-intro.mp3, how-voice.mp3.
- Linked from the player app (Rules and My Court buttons: ⚙ How it works), the end of practice (tour/done.html) and the get-the-app page.

## 18.7
- Welcome fills the whole screen on computers; the paddle always flies in (even if sound is slow to start); no fireworks; the tour starts right after the last word.
- First visit is now: welcome → tour → How it works → practice → live app. The tour's end screen has "▶ How it works" and "Skip How it works, go to practice ›"; How it works also has a skip button and goes on to practice by itself at the end.

## 23.0
- **Guest fill-ins:** on the Matches tab, tap **＋ Guest** under a player who drops out and type the guest's name (e.g. Robby Banks for Jeff Cole). The guest shows everywhere as "Robby Banks (for Jeff Cole)"; the scores count for the player who dropped out. Tick "Also in … later matches today" to cover the rest of the day.
- **Stats → 👤 Guest players:** a record of every guest match (who they played for, partner, opponents, games, won/lost). Record only — guests are not ranked.
- **Court sheet:** landscape, one page; each match boxed, each court a shaded band; Team 1 · score │ Team 2 · score │ Golden Point · scorekeeper; colours print even when "Background graphics" is off.

## 23.1
- Guest fill-ins moved to the **Roster** tab (tick · guest · replaces → Save roster → Republish). Score sheets show the replaced player greyed and struck through, the guest in bold.
- **Winning team dropdown** on every court: Save is blocked until a winner is picked, and it must agree with the score (on a level score the winner takes the Golden Point). The Save button blinks until the court is saved.
- Saving a score on a line-up that was never published now warns that players can't see it.
- When a day is saved to Cumulative Stats, an old published line-up from a different day is taken down, so players never see the wrong courts.

## 23.2
- **Admin: winning team decides the result.** Type the two game counts in either box; the team picked in 🏆 Winning team gets the higher number (a level score = Golden Point to that team). If a save is blocked, the reason shows in red under that court's Save button.
- **Admin: ↺ Reset score** on every saved court (Matches tab) and every match on the Results tab — including the day that was just saved to Cumulative Stats (it comes back to Match Day until every court is saved again).
- **Admin: ✎ Edit any match on Today's Results** — change the games and the winning team right there; works on the day just saved too (it is re-saved to Cumulative Stats).
- **Player app moves on by itself:** when your match's score is saved it goes to your next match; after your last match it shows My Court, then Today's Results.

## 23.3
- **Player app: every published game.** A **Game** dropdown (My Court and Today's Results) lists each published play date — e.g. "Wed, Oct 28 · today" and "Fri, Oct 30 · upcoming 🔒". Today's game opens first.
- **Upcoming games are view-only:** players can see their court, partner and opponents; scoring opens on the day of the match (the server refuses earlier).
- The server keeps one published line-up per play date (the last 8, up to 2 weeks back). Publishing a new line-up for the same date replaces that date's.
- Admin still works on one Match Day at a time: finish and save today, then generate and publish the next day — both stay visible to players.

## 23.4
- Guest fill-ins are **by day**: each guest row on the Roster has a **Day**. The guest only plays the replaced player's spots on that play date; on any other day the player himself shows.
- The player dropdown stays on every court spot (also when a guest is in it), so the admin can always change who plays there.
- **💾 Save courts** button on the Matches tab: saves the courts as they are so you can come back later and finish (changes also save as you go). Players only see them after Publish.

## 23.5
- A court that isn't in use explains why (e.g. only 4 players ticked "Here") and has **＋ Use Court N** to add it and pick its 4 players by hand. The player lists include the whole roster; picking someone not ticked "Here" ticks them Here.
- After Generate, a clear warning if fewer courts could be filled than chosen.
- **Same partners twice in a day:** changing a player asks "Is that OK?" — OK keeps them together, Cancel undoes the change. Publishing asks the same if any repeats remain.

## 23.6
- A replacement shows **in the player's spot**, with "replacing Jeff Cole" just below it — on the admin Matches tab, the player app's court and the court sheet.
- **Leaving the admin app** (Sign out, closing the tab or window): it asks if any court score is typed but not saved, saves the courts, and offers to publish a line-up players haven't seen yet. Closing the browser shows the browser's own "Leave site?" question.

## 23.7
- **Players today** counts the people actually playing; when a guest replaces someone, a **Sub** box under it shows "Robby Banks · replacing ~~Jeff Cole~~".

## 23.8
- **🧹 Start this day over** (Matches tab, was "Start fresh") clears only the day you're working on: its courts and scores, and that day's line-up on the player app. Saved days, stats, other days' line-ups and the roster are kept.
- **↶ Undo last reset** (Stats tab, next to Reset all stats): puts back everything from just before the last reset or start-over — saved days, stats, the courts you were working on and published line-ups.
- **🗑 Remove this day** (Results tab, when a saved day is picked): takes one day out of the stats (its matches and attendance) and off the player app.
- "Reset all stats to 0" on the Stats tab still wipes everything (a copy is kept so it can be undone).

## 25.0
- Everything in 23.8.
- **One-time repair when it first starts:** puts back the most recent saved copy that still had the Oct 30, 2026 courts (from before the accidental "Start fresh"), removes all Oct 28 play from the stats and the player app, and keeps the current roster. It runs once (marker file `repair-25.done` on the data disk) and only if Match Day is still empty, so it never overwrites courts made since.

## 25.1
- Admin Matches tab: a replacement shows **only the replacement's name** in the spot (the spot's dropdown reads "👤 Robby Banks"), with a short note "replacing Jeff Cole" under it — no second line with the original player.
- The one-time Oct 30 repair from 25.0 is still included; it won't run again if it already ran.

## 26 (was 25.2)
- The bench now follows the Roster: unticking Here removes a player from every match's bench (fixes Gary Gottdiener showing as bench on Oct 30). The server also drops unticked players from the live bench, so the print sheet updates without republishing.

## 27
- Rain plan: on Match Day press ☔ Make an indoor (rain) line-up. The outdoor courts are kept; untick anyone who won't play indoors and build the indoor courts. Switch between the two, publish both, then Delete outdoor · go with indoor (or Delete indoor · stay outdoors).
- Players see both under Game (☀️ Outdoor / ☔ Indoor). Print sheets say INDOOR.
