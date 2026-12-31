import {
  db, initGate, createSaveTracker, describeFirestoreError,
  collection, doc, query, orderBy, onSnapshot, addDoc, setDoc, updateDoc, deleteDoc, increment,
  writeBatch, getDocsFromServer,
} from "../../shared/firebase.js";
import { AUTO_HABITS, streakDays, lastFoodDay } from "../../shared/auto-habits.js";
import { DATE_KEY_PATTERN, dateKey, isValidDay, labelFromKey } from "../../shared/dates.js";
import { createStartDate } from "../../shared/start-date.js";
import { readTotals, earlierFromStreak, habitTotal, loggedDaysTotal, trackedToday, lastTrackedDay } from "./habit-totals.js";

// Where this page kept its data before it moved to the database
const LEGACY_KEY = "habitsStreak.habits";
const MAX_ORDER_ITEMS = 500;

// A habit row grows more blue with its streak: the card colour at 0, a little more with each day, full
// colour at HEAT_FULL_AT and beyond. The start is the normal row colour, so a habit at 0 looks unchanged.
// It is dark enough for white text on it to stay readable.
const HEAT_FULL_AT = 10;
const COOL_RGB = [26, 29, 33];
const HOT_RGB = [15, 95, 184];

const listEl = document.getElementById("habit-list");
const emptyEl = document.getElementById("empty");
const errorEl = document.getElementById("error");
const formEl = document.getElementById("add-form");
const inputEl = document.getElementById("new-habit");
const importEl = document.getElementById("import");
const editToggleEl = document.getElementById("edit-toggle");
const statusEl = document.getElementById("status");
const targetDialogEl = document.getElementById("target-dialog");
const targetFormEl = document.getElementById("target-form");
const targetTitleEl = document.getElementById("target-title");
const targetNoteEl = document.getElementById("target-note");
const targetLabelEl = document.getElementById("target-label");
const targetInputEl = document.getElementById("target-input");
const targetErrorEl = document.getElementById("target-error");
const targetCancelEl = document.getElementById("target-cancel");

// Every document lives under the signed-in user's own path (users/<id>/...), and the security
// rules only let that user read it. userId is set when sign-in completes.
let userId = null;
const habitsCollection = () => collection(db, "users", userId, "habits");
const habitDoc = (id) => doc(db, "users", userId, "habits", id);
const saves = createSaveTracker(statusEl, showError);

let habits = [];
// date key (YYYY-MM-DD) -> { calories, protein }, as logged on the Macros Tracker page
let nutritionByDay = {};
let settings = defaultSettings();
// The order the person chose, as a list of ids: the id of a habit, or "auto:<field>" for a built-in one.
// Kept in the account's settings so it follows them across devices.
let habitOrder = [];
let earlierChecked = false;  // saveEarlier() ran for this account
// Edit mode: each row shows move buttons (and delete, or the target button for a built-in habit)
// instead of the everyday + and reset buttons, so editing can't change a count by accident.
let editing = false;
let activeAuto = null;        // the built-in habit whose setting the dialog is editing
let nutritionLoaded = false;  // the built-in habits stay hidden until this data has arrived

function defaultSettings() {
  const values = {};
  for (const auto of AUTO_HABITS) {
    values[auto.setting] = auto.fallback;
  }
  return values;
}

function showError(err) {
  errorEl.textContent = typeof err === "string" ? err : describeFirestoreError(err);
  errorEl.hidden = false;
}

// Straight blend between the two colors. Done here, not with the CSS color-mix function, so it
// also works in older browsers.
function heatColor(count) {
  const heat = Math.min(Math.max(count, 0), HEAT_FULL_AT) / HEAT_FULL_AT;
  const channel = (index) => Math.round(COOL_RGB[index] + (HOT_RGB[index] - COOL_RGB[index]) * heat);
  return "rgb(" + channel(0) + ", " + channel(1) + ", " + channel(2) + ")";
}

function isValidHabit(item) {
  return item !== null && typeof item === "object" &&
         typeof item.name === "string" &&
         Number.isInteger(item.count) && item.count >= 0;
}

/* ---------- database ---------- */

function listen() {
  // one document per habit; createdAt keeps the list in the order habits were added
  const habitsQuery = query(habitsCollection(), orderBy("createdAt"));
  return onSnapshot(habitsQuery, (snapshot) => {
    habits = [];
    for (const snap of snapshot.docs) {
      const data = snap.data();
      if (isValidHabit(data)) {
        habits.push({ id: snap.id, name: data.name, count: data.count, ...readTotals(data) });
      } else {
        console.warn("Skipping malformed habit document", snap.id);
      }
    }
    render();
    saves.show();
    if (!earlierChecked && habits.some((habit) => habit.earlier === null)) {
      earlierChecked = true;
      saveEarlier().catch((err) => {
        // offline: nothing is lost, the next visit tries again
        if (err.code !== "unavailable") {
          showError(err);
        }
      });
    }
  }, showError);
}

// Fixes the starting total of habits from before days were recorded, so it stops depending on
// today's date. Reads from the server, because an outdated local copy could store a wrong number.
async function saveEarlier() {
  const id = userId;
  const snapshot = await getDocsFromServer(habitsCollection());
  if (id !== userId) {
    return;  // signed out meanwhile
  }
  for (const snap of snapshot.docs) {
    const data = snap.data();
    if (isValidHabit(data) && readTotals(data).earlier === null) {
      saves.track(updateDoc(habitDoc(snap.id), { earlier: earlierFromStreak(data.count) }));
    }
  }
}

// The Macros Tracker data comes from the same database, so the built-in habits are always computed from
// the current numbers instead of being stored: edit a past day there and they follow.
const nutritionCollection = () => collection(db, "users", userId, "nutrition");

function loggedAmount(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function listenNutrition() {
  return onSnapshot(nutritionCollection(), (snapshot) => {
    nutritionByDay = {};
    for (const snap of snapshot.docs) {
      if (DATE_KEY_PATTERN.test(snap.id)) {
        const data = snap.data();
        nutritionByDay[snap.id] = { calories: loggedAmount(data.calories), protein: loggedAmount(data.protein) };
      }
    }
    nutritionLoaded = true;
    render();
  }, showError);
}

/* ---------- the built-in habits' numbers: one setting each, kept in the account's own settings ---------- */

const settingsRef = () => doc(db, "users", userId, "meta", "settings");

function isValidSetting(auto, value) {
  return Number.isInteger(value) && value >= 1 && value <= auto.max;
}

// Live, so a change made on another device shows up here too. A missing or invalid stored value
// means the fallback.
function listenSettings() {
  return onSnapshot(settingsRef(), (snap) => {
    const data = snap.exists() ? snap.data() : {};
    settings = defaultSettings();
    for (const auto of AUTO_HABITS) {
      if (isValidSetting(auto, data[auto.setting])) {
        settings[auto.setting] = data[auto.setting];
      }
    }
    habitOrder = isValidOrder(data.habitOrder) ? data.habitOrder : [];
    startDate.sync(isValidDay(data.countFrom) ? data.countFrom : null);
    render();
  }, showError);
}

function isValidOrder(value) {
  return Array.isArray(value) && value.length <= MAX_ORDER_ITEMS &&
         value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 100);
}

function openTargetDialog(auto) {
  activeAuto = auto;
  targetTitleEl.textContent = auto.dialogTitle;
  targetNoteEl.textContent = auto.dialogNote;
  targetLabelEl.textContent = auto.dialogLabel;
  targetInputEl.max = auto.max;
  targetInputEl.value = String(settings[auto.setting]);
  targetErrorEl.hidden = true;
  targetDialogEl.showModal();
  targetInputEl.select();
}

targetFormEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = targetInputEl.value.trim();
  const value = Number(text);
  if (activeAuto === null) {
    return;
  }
  if (targetInputEl.validity.badInput || text === "" || !isValidSetting(activeAuto, value)) {
    targetErrorEl.textContent = "Use a whole number from 1 to " + activeAuto.max + ".";
    targetErrorEl.hidden = false;
    return;
  }
  settings[activeAuto.setting] = value;  // shown at once; the saved copy follows
  saves.track(setDoc(settingsRef(), { [activeAuto.setting]: value }, { merge: true }));
  render();
  targetDialogEl.close();
});

targetCancelEl.addEventListener("click", () => targetDialogEl.close());
targetDialogEl.addEventListener("click", (event) => {
  if (event.target === targetDialogEl) {
    targetDialogEl.close();
  }
});

// The day the totals start from, for all habits. Streaks do not use it.
const startDate = createStartDate({
  buttonEl: document.getElementById("count-from"),
  label: "Total counted from",
  title: "Start counting from",
  note: "Every total counts only from this day on. Streaks do not change. Leave it empty to count everything.",
  onChoose(day) {
    saves.track(setDoc(settingsRef(), { countFrom: day }, { merge: true }));
    render();
  },
});

function addHabit(name) {
  saves.track(addDoc(habitsCollection(), { name: name, count: 0, createdAt: Date.now() }));
}

// increment() runs on the server, so two devices tapping + at once both count
function incrementHabit(habit) {
  const today = dateKey(new Date());
  if (trackedToday(habit) !== null) {
    return;  // once a day
  }
  // The total is a write of its own, so if the database rules refuse its fields the streak still
  // works. It goes first: "earlier" must be saved from the streak before this press.
  const total = { ["days." + today]: increment(1) };
  if (habit.earlier === null) {
    total.earlier = earlierFromStreak(habit.count);
  }
  // our own copy moves at once, so a fast double tap cannot count twice
  habit.days[today] = 1;
  saves.track(updateDoc(habitDoc(habit.id), total));
  saves.track(updateDoc(habitDoc(habit.id), { count: increment(1) }));
}

// The streak goes back to 0 and today counts as tracked, with 0 times done. After a + on the same day
// it takes that + back, so the total does not count a day that was reset.
function resetHabit(habit) {
  if (trackedToday(habit) === "reset") {
    return;
  }
  const today = dateKey(new Date());
  // two writes, for the same reason as in incrementHabit
  const total = { ["days." + today]: 0 };
  if (habit.earlier === null) {
    total.earlier = earlierFromStreak(habit.count);
  }
  habit.days[today] = 0;
  saves.track(updateDoc(habitDoc(habit.id), total));
  saves.track(updateDoc(habitDoc(habit.id), { count: 0 }));
}

function deleteHabit(id) {
  saves.track(deleteDoc(habitDoc(id)));
}

/* ---------- one-time import of data saved in this browser ---------- */

function readLegacyHabits() {
  let raw;
  try {
    raw = localStorage.getItem(LEGACY_KEY);
  } catch (err) {
    return null;
  }
  if (raw === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    const valid = Array.isArray(parsed) ? parsed.filter(isValidHabit) : [];
    return valid.length > 0 ? { raw: raw, habits: valid } : null;
  } catch (err) {
    console.error("Old local habits could not be read:", err);
    return null;
  }
}

function offerImport() {
  const legacy = readLegacyHabits();
  if (legacy === null) {
    importEl.hidden = true;
    return;
  }
  const count = legacy.habits.length;
  importEl.textContent = "Import " + count + " habit" + (count === 1 ? "" : "s") + " from this device";
  importEl.hidden = false;
}

importEl.addEventListener("click", async () => {
  const legacy = readLegacyHabits();
  if (legacy === null) {
    importEl.hidden = true;
    return;
  }

  // The batch only finishes once the server confirms it. Offline that never happens, the old copy
  // would stay in place, and the same data could be imported twice.
  if (!navigator.onLine) {
    showError("Connect to the internet to import.");
    return;
  }

  importEl.disabled = true;
  try {
    const batch = writeBatch(db);
    const base = Date.now();
    legacy.habits.forEach((habit, index) => {
      batch.set(doc(habitsCollection()), { name: habit.name, count: habit.count, createdAt: base + index });
    });
    await batch.commit();
  } catch (err) {
    showError(err);
    importEl.disabled = false;
    return;
  }

  importEl.hidden = true;
  importEl.disabled = false;
  // Keep a copy under another key instead of deleting, and remove the original so the same
  // data can't be imported twice.
  try {
    localStorage.setItem(LEGACY_KEY + ".imported", legacy.raw);
    localStorage.removeItem(LEGACY_KEY);
  } catch (err) {
    showError("Imported, but the old copy on this device could not be cleared: " + err.message);
  }
});

/* ---------- display ---------- */

function makeButton(className, label, text, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon " + className;
  button.setAttribute("aria-label", label);
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

// Every row has the same columns: name, number, then the button slots, flush against the right edge:
// two in everyday use (+ and reset), three in edit mode (where the total is hidden). A row that has no buttons keeps empty
// spacers of the same size, so the numbers of all rows stay in one column.
function makeSpacer() {
  const slot = document.createElement("span");
  slot.className = "slot";
  return slot;
}

// A number with a small caption under it: the streak or the total.
function makeNumber(value, caption) {
  const cell = document.createElement("span");
  cell.className = "count";
  const label = document.createElement("small");
  label.textContent = caption;
  cell.append(String(value), label);
  return cell;
}

// The name with the last tracked day under it. A habit not tracked today also gets a red edge.
function makeTitle(row, name, lastDay, wasReset) {
  const today = dateKey(new Date());
  const title = document.createElement("span");
  title.className = "title";
  const last = document.createElement("small");
  last.className = "last-day";
  if (lastDay === today) {
    last.textContent = wasReset ? "Reset today" : "Logged today";
    last.classList.toggle("was-reset", wasReset);
  } else {
    row.classList.add("missed");
    last.textContent = lastDay === null ? "Not logged yet" : "Last logged " + labelFromKey(lastDay);
  }
  title.append(name, last);
  return title;
}

// Edit mode has three buttons, so the total makes room for them there.
function makeNumbers(streak, total) {
  return editing ? [makeNumber(streak, "streak")] : [makeNumber(streak, "streak"), makeNumber(total, "total")];
}

// The first two slots in edit mode: move up, move down.
function makeMoveButtons(item, index, total) {
  const up = makeButton("move", "Move up", "\u2191", () => moveItem(item.id, -1));
  const down = makeButton("move", "Move down", "\u2193", () => moveItem(item.id, 1));
  up.dataset.move = item.id + ":up";
  down.dataset.move = item.id + ":down";
  up.disabled = index === 0;
  down.disabled = index === total - 1;
  return [up, down];
}

// A built-in row. Normally it only shows its number; in edit mode it can be moved, and its third
// button changes the setting it counts against. The explanation sits on its own line underneath.
function makeAutoRow(item, index, total) {
  const auto = item.auto;
  const value = settings[auto.setting];
  const row = document.createElement("li");
  row.className = "auto";

  const name = document.createElement("span");
  name.className = "name";
  name.textContent = auto.title(value);
  const note = document.createElement("small");
  note.className = "auto-note";
  note.textContent = auto.note(value);

  const days = streakDays(auto, nutritionByDay, value);
  row.style.backgroundColor = heatColor(days);
  const totalDays = loggedDaysTotal(nutritionByDay, startDate.day,
    (entry) => entry[auto.field] !== null && auto.passes(entry[auto.field], value));

  const slots = editing
    ? [...makeMoveButtons(item, index, total), makeButton("edit", auto.changeLabel, "\u270e", () => openTargetDialog(auto))]
    : [makeSpacer(), makeSpacer()];
  row.append(makeTitle(row, name, lastFoodDay(nutritionByDay), false), ...makeNumbers(days, totalDays), ...slots, note);
  return row;
}

function makeHabitRow(item, index, total) {
  const habit = item.habit;
  const row = document.createElement("li");

  // textContent, not innerHTML: habit names are user input and must not be parsed as HTML.
  const name = document.createElement("span");
  name.className = "name";
  name.dir = "auto";  // a Hebrew habit name reads right-to-left
  name.textContent = habit.name;

  row.style.backgroundColor = heatColor(habit.count);

  // One of the two a day, + or reset, and the one that was used turns into a mark. After a + the reset
  // stays open, as the way to take back a + pressed by mistake.
  const state = trackedToday(habit);
  const plus = state === "incremented"
    ? makeButton("inc done", habit.name + " is logged today", "\u2713", () => {})
    : makeButton("inc", "Increment " + habit.name, "+", () => incrementHabit(habit));
  plus.disabled = state !== null;
  const reset = makeButton(state === "reset" ? "reset done" : "reset",
    "Reset the streak of " + habit.name, "\u21ba", () => resetHabit(habit));
  reset.disabled = state === "reset";

  // Deleting is only offered in edit mode, away from the buttons that get tapped every day.
  const slots = editing
    ? [
      ...makeMoveButtons(item, index, total),
      makeButton("del", "Delete " + habit.name, "\u00d7", () => {
        if (confirm("Delete \"" + habit.name + "\"?")) {
          deleteHabit(habit.id);
        }
      }),
    ]
    : [
      plus,
      reset,
    ];
  row.append(makeTitle(row, name, lastTrackedDay(habit), state === "reset"), ...makeNumbers(habit.count, habitTotal(habit, startDate.day)), ...slots);
  return row;
}

// Everything on the list in the order it is shown: built-in habits and the person's own. Ids that
// are in the saved order come first, in that order; anything not in it (a habit added since) goes
// after them in its natural place, and ids of habits that no longer exist are simply ignored.
function orderedItems() {
  const items = [];
  if (nutritionLoaded) {
    for (const auto of AUTO_HABITS) {
      items.push({ id: "auto:" + auto.field, auto: auto });
    }
  }
  for (const habit of habits) {
    items.push({ id: habit.id, habit: habit });
  }
  const position = new Map(habitOrder.map((id, index) => [id, index]));
  return items
    .map((item, natural) => ({ item: item, natural: natural }))
    .sort((a, b) => {
      const pa = position.has(a.item.id) ? position.get(a.item.id) : Infinity;
      const pb = position.has(b.item.id) ? position.get(b.item.id) : Infinity;
      if (pa !== pb) {
        return pa < pb ? -1 : 1;
      }
      return a.natural - b.natural;
    })
    .map((entry) => entry.item);
}

// Swaps a row with its neighbour and saves the whole new order. Saving the full list (not just the
// two swapped ids) also settles the position of anything that was not in the saved order yet.
function moveItem(id, delta) {
  const items = orderedItems();
  const index = items.findIndex((item) => item.id === id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= items.length) {
    return;
  }
  [items[index], items[target]] = [items[target], items[index]];
  habitOrder = items.map((item) => item.id);
  saves.track(setDoc(settingsRef(), { habitOrder: habitOrder }, { merge: true }));
  render();

  // keep the keyboard focus on the row that moved, so it can be nudged again
  const same = listEl.querySelector('[data-move="' + id + (delta < 0 ? ":up" : ":down") + '"]');
  const other = listEl.querySelector('[data-move="' + id + (delta < 0 ? ":down" : ":up") + '"]');
  const focusTarget = same && !same.disabled ? same : other;
  if (focusTarget) {
    focusTarget.focus();
    focusTarget.scrollIntoView({ block: "nearest" });
  }
}

editToggleEl.addEventListener("click", () => {
  editing = !editing;
  render();
});

function render() {
  // The list is rebuilt on every change, including the echo of our own save. Remember which move
  // button had the keyboard focus, so it keeps it.
  const focusedMove = document.activeElement && listEl.contains(document.activeElement)
    ? document.activeElement.dataset.move : undefined;
  listEl.replaceChildren();

  const items = orderedItems();
  // with nothing on the list there is nothing to edit
  if (items.length === 0) {
    editing = false;
  }
  editToggleEl.hidden = items.length === 0;
  editToggleEl.textContent = editing ? "Done" : "Edit";

  items.forEach((item, index) => {
    listEl.append(item.auto ? makeAutoRow(item, index, items.length) : makeHabitRow(item, index, items.length));
  });

  emptyEl.hidden = habits.length > 0;

  if (focusedMove !== undefined) {
    const again = listEl.querySelector('[data-move="' + focusedMove + '"]');
    if (again && !again.disabled) {
      again.focus();
    }
  }
}

formEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = inputEl.value.trim();
  if (name === "") {
    return;
  }
  addHabit(name);
  inputEl.value = "";
});

// a day can end while the page is open: recount when the person comes back to it
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && nutritionLoaded) {
    render();
  }
});

initGate({
  onSignedIn(user) {
    userId = user.uid;
    offerImport();
    const unsubscribe = listen();
    const unsubscribeNutrition = listenNutrition();
    const unsubscribeSettings = listenSettings();
    return () => {
      unsubscribe();
      unsubscribeNutrition();
      unsubscribeSettings();
      if (targetDialogEl.open) {
        targetDialogEl.close();
      }
      startDate.reset();
      activeAuto = null;
      habitOrder = [];
      earlierChecked = false;
      editing = false;
      settings = defaultSettings();
      userId = null;
      // drop the data from memory and screen when signing out
      habits = [];
      nutritionByDay = {};
      nutritionLoaded = false;
      render();
    };
  },
});
