// Service worker: keeps a copy of the app's files on the device, so the app opens with no network.
// It handles files only. The person's data is stored and synced by Firestore (shared/firebase.js).
// It must stay in the root folder: a service worker only controls pages in its own folder and below.
importScripts("shared/build.js");

const CACHE_PREFIX = "productive-";
// One cache per build: a new build downloads a complete new set, so files of two builds never mix.
const APP_CACHE = CACHE_PREFIX + "build-" + self.APP_BUILD.number;

// Keep the version equal to the one in shared/firebase.js. These files never change for a given
// version, so they have their own cache and are not downloaded again on every build.
const FIREBASE_VERSION = "13.1.0";
const FIREBASE_CACHE = CACHE_PREFIX + "firebase-" + FIREBASE_VERSION;
const FIREBASE_FILES = ["app", "auth", "firestore"].map(
  (name) => "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/firebase-" + name + ".js");

// Every file of the app. Add new files here, otherwise they only work offline after being opened once.
const APP_FILES = [
  "./",
  "404.html",
  "manifest.json",
  "assets/apple-touch-icon.png",
  "assets/favicon.png",
  "assets/logo.png",
  "pages/fitness/bmi.js",
  "pages/fitness/macros.html",
  "pages/fitness/macros.js",
  "pages/fitness/nutrition.html",
  "pages/fitness/nutrition.js",
  "pages/fitness/weight.html",
  "pages/fitness/weight.js",
  "pages/home/home.js",
  "pages/literature/quotes.html",
  "pages/literature/quotes.js",
  "pages/literature/reading.html",
  "pages/literature/reading.js",
  "pages/productivity/habit-totals.js",
  "pages/productivity/habits.html",
  "pages/productivity/habits.js",
  "pages/productivity/pomodoro.html",
  "pages/productivity/pomodoro.js",
  "shared/auto-habits.js",
  "shared/build.js",
  "shared/chart.js",
  "shared/dates.js",
  "shared/firebase.js",
  "shared/foods.js",
  "shared/goals.js",
  "shared/nav.js",
  "shared/start-date.js",
  "styles/main.css",
  "styles/base.css",
  "styles/components/buttons.css",
  "styles/components/chart.css",
  "styles/components/gate.css",
  "styles/components/lists.css",
  "styles/components/shell.css",
  "styles/components/table.css",
  "styles/components/theme.css",
  "styles/pages/habits.css",
  "styles/pages/home.css",
  "styles/pages/macros.css",
  "styles/pages/nutrition.css",
  "styles/pages/pomodoro.css",
  "styles/pages/quotes.css",
  "styles/pages/reading.css",
  "styles/pages/weight.css",
];

async function saveAppFiles() {
  const cache = await caches.open(APP_CACHE);
  // "reload" skips the browser's own HTTP cache, which may still hold the previous build's files
  await cache.addAll(APP_FILES.map((file) => new Request(file, { cache: "reload" })));
}

async function saveFirebaseFiles() {
  const cache = await caches.open(FIREBASE_CACHE);
  for (const url of FIREBASE_FILES) {
    if (!(await cache.match(url))) {
      await cache.add(url);
    }
  }
}

async function deleteOldCaches() {
  for (const name of await caches.keys()) {
    // the prefix check matters: other sites on the same github.io address share this storage
    if (name.startsWith(CACHE_PREFIX) && name !== APP_CACHE && name !== FIREBASE_CACHE) {
      await caches.delete(name);
    }
  }
}

self.addEventListener("install", (event) => {
  // If any download fails the install fails, the previous build keeps working, and the browser
  // tries again on a later visit.
  event.waitUntil(Promise.all([saveAppFiles(), saveFirebaseFiles()]));
  // Without this, a new build would wait until every open page of the app is closed.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(deleteOldCaches().then(() => self.clients.claim()));
});

// The saved copy first: it is instant and needs no network. New versions arrive as a new build.
async function answerAppFile(request) {
  const cache = await caches.open(APP_CACHE);
  const url = new URL(request.url);
  // the home page is saved under "./", but can also be opened by its file name
  const isHomeFile = url.href.split(/[?#]/)[0] === new URL("index.html", self.registration.scope).href;
  const saved = await cache.match(isHomeFile ? self.registration.scope : request, { ignoreSearch: true });
  if (saved) {
    return saved;
  }
  let response;
  try {
    response = await fetch(request);
  } catch (err) {
    // offline at an address that is not saved: 404.html sends old addresses to the right page
    const fallback = request.mode === "navigate" ? await cache.match("404.html") : undefined;
    if (fallback) {
      return fallback;
    }
    throw err;
  }
  if (response.status === 200) {
    // a file missing from APP_FILES: keep it from now on
    await cache.put(request, response.clone());
  }
  return response;
}

async function answerFirebaseFile(request) {
  const cache = await caches.open(FIREBASE_CACHE);
  return (await cache.match(request.url)) || fetch(request);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }
  if (request.url.startsWith(self.registration.scope)) {
    event.respondWith(answerAppFile(request));
  } else if (FIREBASE_FILES.includes(request.url)) {
    event.respondWith(answerFirebaseFile(request));
  }
  // anything else (sign-in, database traffic) goes to the network untouched
});
