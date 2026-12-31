# PROductive

**Open the app:** https://avi-evdaev.github.io/HabitsStreakWeb/

**Be better. In any field.**

PROductive is an app for people who are trying to improve. It keeps your habits, studying,
nutrition, training, health, reading and motivation in one place, so you can see your progress
and keep going.

## What it covers

| Area | Today | Future |
| --- | --- | --- |
| Habits | Build habits and track streaks | |
| Studying | Pomodoro timer | |
| Calories | Manual logging | AI-assisted logging |
| Weight | Manual logging | Smart scale connection |
| Gym | | Garmin connection |
| Health | | Garmin and other wearables |
| Reading | Manual: a reading timer, like Strava for books | |
| Motivation | Quotes | More than quotes |

## Direction

Tracking starts manual. Over time, connected devices and AI should do more of the logging, so
your effort goes into improving and not into typing numbers.

## Structure

Plain static files, no build step. Firebase handles sign-in and data.

```
index.html      home page
404.html        sends old page addresses to the new ones
sw.js           service worker: makes the app open offline
manifest.json   name, icon and colours of the installed app
pages/          one folder per section, one .html + .js per page
shared/         code used by several pages
styles/         main.css imports base, components/ and pages/ in order
assets/         images
```

## Publishing a change

1. Raise the number in `shared/build.js`. Without this, installed apps keep the old files.
2. List any new file in `APP_FILES` in `sw.js`.
3. List any new Firestore collection in `OFFLINE_COLLECTIONS` in `shared/firebase.js`.
