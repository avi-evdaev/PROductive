// The only place the build number lives. Change it on every commit: a new number is what makes
// phones that already have the app download the new files. A plain script (no export), because
// both the pages and the service worker (sw.js) load it.
self.APP_BUILD = { number: 45, date: "2026-12-31 15:39" };
