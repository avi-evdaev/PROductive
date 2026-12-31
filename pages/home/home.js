import {
  db, initGate, describeFirestoreError, downloadForOffline,
  collection, doc, query, where, limit, onSnapshot, getDoc, getDocs, getDocFromCache, getDocsFromCache,
  getDocsFromServer, setDoc, writeBatch,
} from "../../shared/firebase.js";
import { GOAL_DEFAULTS, readGoals } from "../../shared/goals.js";
import { AUTO_HABITS, streakDays, lastFoodDay } from "../../shared/auto-habits.js";
import { DATE_KEY_PATTERN, dateKey } from "../../shared/dates.js";
import { readTotals, trackedToday } from "../productivity/habit-totals.js";

// Before accounts existed, data lived in these shared collections. It now lives under
// users/<id>/<name>, and this page offers a one-time copy of the old data into the account.
const LEGACY_COLLECTIONS = ["habits", "nutrition", "quotes"];
const BATCH_SIZE = 400;
// circumference of the two rings drawn in index.html (radius 54 and 37)
const RING_CALORIES = 2 * Math.PI * 54;
const RING_PROTEIN = 2 * Math.PI * 37;

const errorEl = document.getElementById("error");
const moveEl = document.getElementById("move");
const moveNoteEl = document.getElementById("move-note");
const quoteBoxEl = document.getElementById("home-quote");
const quoteTextEl = document.getElementById("home-quote-text");
const quoteAuthorEl = document.getElementById("home-quote-author");
const headingEl = document.getElementById("heading");
const todayLabelEl = document.getElementById("today-label");
const ringCaloriesEl = document.getElementById("ring-calories");
const ringProteinEl = document.getElementById("ring-protein");
const todayCaloriesEl = document.getElementById("today-calories");
const todayCaloriesGoalEl = document.getElementById("today-calories-goal");
const todayProteinEl = document.getElementById("today-protein");
const todayProteinGoalEl = document.getElementById("today-protein-goal");
// Every habit is in exactly one of these today:
//   manual       not tracked yet, waits for + or reset on the Habits page
//   auto         a built-in habit with no food logged yet
//   incremented  tracked, the streak goes on
//   reset        tracked, the streak is back to 0
const HABIT_GROUPS = ["manual", "auto", "incremented", "reset"];
const streakDaysEl = document.getElementById("streak-days");
const streakUnitEl = document.getElementById("streak-unit");
const streakNameEl = document.getElementById("streak-name");
const readMinutesEl = document.getElementById("read-minutes");
const readDetailEl = document.getElementById("read-detail");

// the title before anyone signs in; put back on sign-out
const DEFAULT_HEADING = headingEl.innerHTML;
const NO_VALUE = "—";

let userId = null;
let goals = { ...GOAL_DEFAULTS };
let goalsLoaded = false;
let nutritionByDay = null;  // date key -> { calories, protein }; null until it has arrived
let habits = null;          // [{ name, count, days }]; null until it has arrived
let todayKey = null;
let stopListening = null;
let stopReading = null;

function showError(err) {
  errorEl.textContent = typeof err === "string" ? err : describeFirestoreError(err);
  errorEl.hidden = false;
}

/* ---------- the title ---------- */

function showDate() {
  todayLabelEl.textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/* ---------- today's calories and protein ---------- */

function setRing(ringEl, fraction, circumference) {
  const shown = Math.min(Math.max(fraction, 0), 1);
  ringEl.setAttribute("stroke-dasharray", (circumference * shown).toFixed(1) + " " + circumference.toFixed(1));
}

function loggedAmount(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function renderToday() {
  if (nutritionByDay === null) {
    return;
  }
  const entry = nutritionByDay[dateKey(new Date())];
  const calories = (entry && entry.calories) || 0;
  const protein = (entry && entry.protein) || 0;
  todayCaloriesEl.textContent = calories.toLocaleString("en-US");
  todayCaloriesGoalEl.textContent = " / " + goals.calorieLimit.toLocaleString("en-US");
  todayProteinEl.textContent = String(protein);
  todayProteinGoalEl.textContent = " / " + goals.proteinTarget + " g";
  setRing(ringCaloriesEl, calories / goals.calorieLimit, RING_CALORIES);
  setRing(ringProteinEl, protein / goals.proteinTarget, RING_PROTEIN);
}

/* ---------- habits today ---------- */

// Every row of the Habits page: the person's own habits and the built-in ones, which are worked out
// from the Macros Tracker and not stored anywhere.
function allHabits() {
  const today = dateKey(new Date());
  const ateToday = lastFoodDay(nutritionByDay) === today;
  const builtIn = AUTO_HABITS.map((auto) => {
    const goal = goals[auto.setting];
    let group = "auto";
    if (ateToday) {
      group = auto.lostToday(nutritionByDay[today][auto.field], goal) ? "reset" : "incremented";
    }
    return { name: auto.title(goal), streak: streakDays(auto, nutritionByDay, goal), group: group };
  });
  const own = habits.map((habit) => ({
    name: habit.name, streak: habit.count, group: trackedToday(habit) || "manual",
  }));
  return [...builtIn, ...own];
}

// names: the habits of the group, or null while nothing is known
function showGroup(group, names) {
  const count = names === null ? 0 : names.length;
  document.getElementById("count-" + group).textContent = names === null ? NO_VALUE : String(count);
  document.getElementById("names-" + group).textContent = count === 0 ? "\u00a0" : names.join(", ");
  document.getElementById("bar-" + group).style.flexGrow = String(count);
}

function renderHabits() {
  if (habits === null || nutritionByDay === null || !goalsLoaded) {
    return;
  }
  const all = allHabits();
  for (const group of HABIT_GROUPS) {
    showGroup(group, all.filter((habit) => habit.group === group).map((habit) => habit.name));
  }

  const best = all.reduce((longest, habit) => (habit.streak > longest.streak ? habit : longest));
  streakDaysEl.textContent = String(best.streak);
  streakUnitEl.textContent = best.streak === 1 ? "day" : "days";
  streakNameEl.textContent = best.streak === 0 ? "" : best.name;
}

// Live, so a change made on another page or another device shows here at once.
function listenStatus(id) {
  const stops = [
    onSnapshot(collection(db, "users", id, "nutrition"), (snapshot) => {
      nutritionByDay = {};
      for (const snap of snapshot.docs) {
        if (DATE_KEY_PATTERN.test(snap.id)) {
          const data = snap.data();
          nutritionByDay[snap.id] = { calories: loggedAmount(data.calories), protein: loggedAmount(data.protein) };
        }
      }
      renderToday();
      renderHabits();
    }, showError),
    onSnapshot(doc(db, "users", id, "meta", "settings"), (snap) => {
      goals = readGoals(snap.exists() ? snap.data() : {});
      goalsLoaded = true;
      renderToday();
      renderHabits();
    }, showError),
    onSnapshot(collection(db, "users", id, "habits"), (snapshot) => {
      habits = snapshot.docs.map((snap) => snap.data())
        .filter((data) => typeof data.name === "string" && Number.isInteger(data.count) && data.count >= 0)
        .map((data) => ({ name: data.name, count: data.count, days: readTotals(data).days }));
      renderHabits();
    }, showError),
  ];
  return () => stops.forEach((stop) => stop());
}

/* ---------- today's reading ---------- */

function plural(count, one, many) {
  return count + " " + (count === 1 ? one : many);
}

function listenReading(id) {
  todayKey = dateKey(new Date());
  const todaysSessions = query(collection(db, "users", id, "reading"), where("day", "==", todayKey));
  return onSnapshot(todaysSessions, (snapshot) => {
    let pages = 0;
    let seconds = 0;
    let latest = null;
    for (const snap of snapshot.docs) {
      const data = snap.data();
      pages += loggedAmount(data.pages) || 0;
      seconds += loggedAmount(data.seconds) || 0;
      if (typeof data.book === "string" && data.book !== "" && (latest === null || data.endedAt > latest.endedAt)) {
        latest = data;
      }
    }
    readMinutesEl.textContent = String(Math.round(seconds / 60));
    readDetailEl.textContent = snapshot.empty
      ? "No session yet today"
      : plural(pages, "page", "pages") + (latest === null ? "" : " · " + latest.book);
  }, showError);
}

/* ---------- the quote ---------- */

// The local copy answers instantly. Only when nothing is stored yet (a first visit on this
// device) is the server asked, and the answer is then kept for next time.
async function readCollection(id, name) {
  const ref = collection(db, "users", id, name);
  try {
    const cached = await getDocsFromCache(ref);
    if (!cached.empty) {
      return cached;
    }
  } catch (err) {
    // no local copy yet
  }
  return getDocs(ref);
}

function isValidQuote(data) {
  return data !== null && typeof data === "object" &&
         typeof data.text === "string" && data.text.trim() !== "" &&
         (data.author === undefined || typeof data.author === "string");
}

// Shows one of the account's quotes at random, picked again on every page load.
async function showQuotes(id) {
  const snapshot = await readCollection(id, "quotes");
  const quotes = snapshot.docs.map((snap) => snap.data()).filter(isValidQuote);
  // the person may have signed out while the request was running
  if (id !== userId) {
    return;
  }
  if (quotes.length === 0) {
    return;
  }
  const pick = quotes[Math.floor(Math.random() * quotes.length)];
  // textContent, not innerHTML: quotes are user input and must not be parsed as HTML.
  quoteTextEl.textContent = pick.text;
  quoteAuthorEl.textContent = pick.author || "";
  quoteAuthorEl.hidden = !pick.author;
  quoteBoxEl.hidden = false;
}

function resetTiles() {
  goals = { ...GOAL_DEFAULTS };
  goalsLoaded = false;
  nutritionByDay = null;
  habits = null;
  for (const element of [todayCaloriesEl, todayProteinEl, streakDaysEl, readMinutesEl]) {
    element.textContent = NO_VALUE;
  }
  for (const element of [todayCaloriesGoalEl, todayProteinGoalEl, streakNameEl, readDetailEl, quoteTextEl, quoteAuthorEl]) {
    element.textContent = "";
  }
  setRing(ringCaloriesEl, 0, RING_CALORIES);
  setRing(ringProteinEl, 0, RING_PROTEIN);
  for (const group of HABIT_GROUPS) {
    showGroup(group, null);
  }
  quoteBoxEl.hidden = true;
}

/* ---------- one-time move of data from before accounts existed ---------- */

const migrationDoc = () => doc(db, "users", userId, "meta", "migration");

async function isMarkedDone() {
  try {
    if ((await getDocFromCache(migrationDoc())).exists()) {
      return true;
    }
  } catch (err) {
    // not stored locally yet
  }
  return (await getDoc(migrationDoc())).exists();
}

// Looks once per account. The flag document records that the question was settled, so later
// visits cost a single read instead of scanning the old collections.
async function offerMove(id) {
  if (await isMarkedDone()) {
    return;
  }

  for (const name of LEGACY_COLLECTIONS) {
    let snapshot;
    try {
      // from the server only: offline, getDocs would answer "empty" and the question would be
      // settled for good with the old data still not moved
      snapshot = await getDocsFromServer(query(collection(db, name), limit(1)));
    } catch (err) {
      if (err.code === "permission-denied") {
        // not the account that owns the old data, so there is nothing to move
        await setDoc(migrationDoc(), { done: true, moved: 0, at: Date.now() });
        return;
      }
      throw err;
    }
    if (!snapshot.empty) {
      if (id === userId) {
        moveEl.hidden = false;
      }
      return;
    }
  }
  // no old data anywhere: settle the question so this check never runs again
  await setDoc(migrationDoc(), { done: true, moved: 0, at: Date.now() });
}

async function moveData() {
  let moved = 0;
  for (const name of LEGACY_COLLECTIONS) {
    // from the server only: the local copy may hold just part of the old data
    const snapshot = await getDocsFromServer(collection(db, name));
    // same document ids, so running this twice only rewrites the same documents
    for (let start = 0; start < snapshot.docs.length; start += BATCH_SIZE) {
      const batch = writeBatch(db);
      for (const legacy of snapshot.docs.slice(start, start + BATCH_SIZE)) {
        batch.set(doc(db, "users", userId, name, legacy.id), legacy.data());
      }
      await batch.commit();
    }
    moved += snapshot.docs.length;
  }
  await setDoc(migrationDoc(), { done: true, moved: moved, at: Date.now() });
  return moved;
}

moveEl.addEventListener("click", async () => {
  moveEl.disabled = true;
  try {
    const moved = await moveData();
    moveEl.hidden = true;
    moveNoteEl.textContent = "Moved " + moved + " item" + (moved === 1 ? "" : "s") +
                             " into your account. The old copies were left untouched.";
    moveNoteEl.hidden = false;
  } catch (err) {
    showError(err);
  } finally {
    moveEl.disabled = false;
  }
});

// a day can end while the page is open: follow the new day's numbers when the person comes back
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && userId !== null && dateKey(new Date()) !== todayKey) {
    showDate();
    renderToday();
    renderHabits();
    stopReading();
    stopReading = listenReading(userId);
  }
});

showDate();

initGate({
  onSignedIn(user) {
    userId = user.uid;
    headingEl.textContent = "Your day so far";
    stopListening = listenStatus(user.uid);
    stopReading = listenReading(user.uid);
    offerMove(user.uid).catch(showError);
    showQuotes(user.uid).catch(showError);
    // not shown as an error: the page itself is fine, and the next visit tries again
    downloadForOffline(user.uid).catch((err) => console.warn("Offline download not finished:", err));
    return () => {
      userId = null;
      stopListening();
      stopReading();
      todayKey = null;
      headingEl.innerHTML = DEFAULT_HEADING;
      moveEl.hidden = true;
      moveNoteEl.hidden = true;
      resetTiles();
      errorEl.hidden = true;
    };
  },
});
