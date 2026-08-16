# Fitly

> **Say it. It fits.**

A reminder app that schedules _around_ your life instead of on top of it.

You say one ordinary sentence. An AI turns it into a real schedule, slots it into the gaps
between things you already do, and shows you its reasoning before it saves anything.

```
  (leg day 3x a week around 10pm, and avoid my existing arm days)

  ┌──────────────────────────────────────────────────────────┐
  │  ○  T3/T5/T7 lúc 22:00                                   │
  │     Rải đều T3/T5/T7, cách nhau 2–3 ngày.                │
  │     Đúng giữa khung giờ bạn muốn. Đã né Tập tay (Tay).   │
  │                                                          │
  │  ○  CN/T3/T5 lúc 22:00                                   │
  │  ○  CN/T3/T6 lúc 22:00      ⚠ Có xung đột                │
  └──────────────────────────────────────────────────────────┘
```

Three options. Each one explains itself in plain Vietnamese. You pick.

---

## The one architectural decision everything hangs on

**The LLM never picks a time.**

It only translates intent into a typed spec. A plain deterministic solver does the
scheduling — and that solver is ordinary code you can read, test, and run on a plane.

```
 voice ──OS speech──┐
                    ├──▶ text ──▶ [ Gemini ] ──▶ ReminderSpec ──▶ [ Solver ] ──▶ 2–3 plans
 typing ────────────┘                  ▲          (zod-checked)        │
                                       │                               ▼
                          existing reminders + tags            you approve ──▶ notifications
```

Why it matters, concretely:

|                          | LLM picks times        | Solver picks times                 |
| ------------------------ | ---------------------- | ---------------------------------- |
| Reschedule after an edit | new API call, new cost | instant, offline                   |
| Same input twice         | may differ             | identical                          |
| Provably correct         | no                     | 12 assertions say yes              |
| Explains "why Tuesday"   | plausible-sounding     | derived from the actual constraint |

The model is told, in the system prompt, that inventing a weekday is a violation. It returns
frequency and constraints; the solver turns those into dates and writes the Vietnamese
rationale you see on screen.

---

## Field notes from a real device

Everything below was found by installing the app on a Xiaomi running Android 15 — **after**
134 automated assertions were already green. None of them could have been caught by tests,
because all of them live below the JavaScript layer. All are the same species of bug: the app
keeps running, nothing throws, nothing logs, and it quietly does the wrong thing.

**1. Notifications were silent, by design, in someone else's code.**

`sound: 'default'` looks obviously right. expo-notifications reads a _string_ as the filename
of a custom sound bundled in the app, so it looked for `default`, didn't find it, and shipped
silence. The correct value is the boolean `true`.

**2. Fixing the code wasn't enough.**

Android will not let an app change a notification channel's sound after the channel exists —
only the user can. The broken channel would have stayed broken forever. The fix is to version
the channel id (`reminders-v2`) and delete the old one, which is also the standard way to
migrate channel settings in production.

**3. Exact alarms degrade in silence.**

```kotlin
// ExpoSchedulingDelegate.setupAlarm
if (SDK_INT < S || alarmManager.canScheduleExactAlarms()) {
  setExactAndAllowWhileIdle(...)   // on time
} else {
  setAndAllowWhileIdle(...)        // whenever Android feels like it
}
```

No exception, no log line. A 22:00 reminder becomes a 22:07 reminder. There is **no JS API**
to read that permission, so the app cannot display the truth — it can only open the system
screen and explain the symptom.

**4. MIUI ignores the system default notification sound.**

The channel was created correctly and said so:

```
mId='reminders-v2'  mImportance=5  mVibrationEnabled=true
mSound=content://settings/system/notification_sound
```

It still arrived with no sound and no vibration. Choosing an explicit tone by hand fixed it.
Correct configuration, correct permissions, zero output — a failure mode with no error to
search for.

The lesson isn't "test more." It's that a green suite tells you your logic is right, and
nothing at all about whether the phone in your pocket will make a noise at 10pm.

---

## Limits you cannot code around

**iOS keeps 64 pending notifications.** Each session costs 3 slots — one alert plus two
follow-ups. Measured coverage at a 58-slot budget:

| Sessions / week | iOS covers     | Android covers |
| --------------- | -------------- | -------------- |
| 3               | 44.3 days      | 154 days       |
| 7               | 19.0 days      | 66 days        |
| **15**          | **8.9 days** ⚠ | 30.8 days      |
| 21              | 6.3 days ⚠     | 22 days        |

Past roughly 12 sessions a week, a 10-day rolling window no longer fits. Fitly does not hide
this: the settings screen prints the real number of days it can currently cover.

**Android OEMs kill background apps.** Xiaomi, Oppo, Vivo and Samsung will stop the process
and no alarm will ring. There is no API for this. The app ships a screen that tells you
exactly which toggles to flip, because that is genuinely all anyone can do.

---

## Tests that run without a phone

```bash
npm run check
```

**134 assertions, five suites, zero devices, zero mocks of the thing under test.**

| Suite                 | Covers                                                         |
| --------------------- | -------------------------------------------------------------- |
| `check:solver`        | scheduling, using the exact sentence from the top of this file |
| `check:repo`          | the data layer, on real SQLite, including migrations           |
| `check:notifications` | the iOS 64-slot budget arithmetic                              |
| `check:stats`         | streak rules and completion rate                               |
| `check:backup`        | export and restore between two live databases                  |

The data layer is testable because nothing talks to SQLite directly. Every query goes through
a nine-line `SqlDriver` interface: `expo-sqlite` in the app, Node 24's built-in `node:sqlite`
in the tests. Same SQL, same migrations, same repository code — real database, no device.

That is also why the backup suite can build a database, export it, restore it into a second
database, and assert that a completed workout survived the trip.

Some rules are opinions, so they are written down as tests:

- A rest day never breaks a streak. Three-a-week with four empty days is not a failure.
- A day with work still pending doesn't break it either — the day isn't over.
- Completion rate ignores future sessions and deliberate skips. Counting them makes the number
  meaningless.

---

## Running it

Node 20+, and an Expo account for cloud builds.

```bash
npm install
npx expo run:android          # local, device attached
eas build --profile development --platform android   # cloud
```

Native modules everywhere — SQLite, notifications, microphone, media — so **Expo Go will not
work**. You need a development build once, then `npm start` forever after.

Add a free Gemini key from [AI Studio](https://aistudio.google.com) under **Settings → Gemini
API key**. It goes to the OS keystore: not the source, not the database, not the backup file.

### Release

```bash
npx expo run:android --variant release --no-bundler
```

Signing is applied by `plugins/with-release-signing.js` during prebuild. Do not hand-edit
`android/app/build.gradle` — prebuild regenerates the whole directory. Expo's template signs
release builds with the _debug_ key by default; the plugin replaces it with a real one from
`credentials/`, which is gitignored and which you should back up somewhere else today.

```bash
apksigner verify --print-certs android/app/build/outputs/apk/release/app-release.apk
# CN=Fitly  ✓        CN=Android Debug  ✗
```

Icons and splash screens are generated, not exported by hand:

```bash
npm run icons     # 7 files, one source of geometry
```

The monochrome icon deliberately drops the accent dot. At 24 dp its 42-pixel gap closes up and
the mark reads as a smudge in the status bar.

---

## Layout

```
src/
  domain/          pure logic — no React, no Expo, no I/O
    spec.ts          ReminderSpec (zod) + the schema handed to Gemini
    tags.ts          fixed taxonomy; the model may not invent a tag
    recurrence.ts    rule → sessions, shared by creation and the rolling window
    stats.ts         streak and completion rules
  services/
    gemini.ts            layer 1 — sentence → spec
    solver.ts            layer 2 — spec → dated plans with reasons
    notifications.ts     rolling window, retries, cancel-on-complete
    notification-plan.ts the slot arithmetic, split out so it can be tested
    backup.ts            zip export and restore
  db/              SqlDriver + PRAGMA user_version migrations
  data/repo.ts     every SQL statement in the project
  app/             screens (expo-router)
```

---

## Status

Shipping and installed. Capture by voice or text, approve a plan, get notified, mark it done,
attach form videos, see the week, keep a streak, back the whole thing up to a zip.

Data never leaves the phone. Reminder text goes to Gemini only when you ask it to schedule
something.

Not built yet: drag-to-move in the week view, editing by voice, reading the system calendar,
multi-device sync.

Still unproven: whether a reminder fires after the phone has been locked all night. That one
needs a night, not a test.
