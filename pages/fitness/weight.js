import {
  db, initGate, createSaveTracker, describeFirestoreError,
  collection, doc, query, orderBy, onSnapshot, addDoc, setDoc, deleteDoc,
} from "../../shared/firebase.js";
import { drawLineChart } from "../../shared/chart.js";
import { pad, dateLabel } from "../../shared/dates.js";
import { CATEGORIES, bmi, bmiFacts, drawGauge, drawBmiMap } from "./bmi.js";

const MIN_KG = 20;
const MAX_KG = 500;
const CHART_LOGS = 60;
const MIN_CM = 100;
const MAX_CM = 250;
const GENDER_NAMES = { male: "Male", female: "Female" };
const NO_VALUE = "—";

const wrapEl = document.getElementById("table-wrap");
const rowsEl = document.getElementById("rows");
const emptyEl = document.getElementById("empty");
const errorEl = document.getElementById("error");
const statusEl = document.getElementById("status");
const logButtonEl = document.getElementById("log-weight");
const latestEl = document.getElementById("latest");
const changeEl = document.getElementById("change");
const logCountEl = document.getElementById("log-count");
const chartEl = document.getElementById("chart");
const dialogEl = document.getElementById("weight-dialog");
const formEl = document.getElementById("weight-form");
const inputEl = document.getElementById("weight-input");
const dialogErrorEl = document.getElementById("weight-error");
const cancelEl = document.getElementById("weight-cancel");
const bmiChartEl = document.getElementById("bmi-chart");
const gaugeEl = document.getElementById("gauge");
const gaugeBodyEl = document.getElementById("gauge-body");
const gaugeHintEl = document.getElementById("gauge-hint");
const factWeightEl = document.getElementById("fact-weight");
const factPrimeEl = document.getElementById("fact-prime");
const factPonderalEl = document.getElementById("fact-ponderal");
const bmiMapEl = document.getElementById("bmi-map");
const bmiLegendEl = document.getElementById("bmi-legend");
const bodyButtonEl = document.getElementById("open-body");
const bodyDialogEl = document.getElementById("body-dialog");
const bodyFormEl = document.getElementById("body-form");
const heightEl = document.getElementById("height-input");
const genderEl = document.getElementById("gender-input");
const bodyErrorEl = document.getElementById("body-error");
const bodyCancelEl = document.getElementById("body-cancel");
const BODY_BUTTON_TEXT = bodyButtonEl.textContent;  // shown while nothing is set

// One document per log, under the signed-in person's own path: { kg, at }. "at" is the moment of
// the log in milliseconds, so the date and time shown are worked out from it, never typed.
let userId = null;
const weightsCollection = () => collection(db, "users", userId, "weights");
const weightDoc = (id) => doc(db, "users", userId, "weights", id);
const saves = createSaveTracker(statusEl, showError);

let weights = [];  // oldest first
// Kept in the account's settings: { heightCm, gender }, each null when not set. BMI is worked out from
// the current height and never stored, so correcting the height corrects every row.
let body = { heightCm: null, gender: null };
const settingsRef = () => doc(db, "users", userId, "meta", "settings");

function showError(err) {
  errorEl.textContent = typeof err === "string" ? err : describeFirestoreError(err);
  errorEl.hidden = false;
}

/* ---------- data ---------- */

function isValidWeight(data) {
  return data !== null && typeof data === "object" &&
         Number.isFinite(data.kg) && data.kg >= MIN_KG && data.kg <= MAX_KG &&
         Number.isFinite(data.at);
}

function listen() {
  const weightsQuery = query(weightsCollection(), orderBy("at"));
  return onSnapshot(weightsQuery, (snapshot) => {
    weights = [];
    for (const snap of snapshot.docs) {
      const data = snap.data();
      if (isValidWeight(data)) {
        weights.push({ id: snap.id, kg: data.kg, at: data.at });
      } else {
        console.warn("Skipping malformed weight document", snap.id);
      }
    }
    render();
    saves.show();
  }, showError);
}

function isValidHeight(value) {
  return Number.isFinite(value) && value >= MIN_CM && value <= MAX_CM;
}

function listenBody() {
  return onSnapshot(settingsRef(), (snap) => {
    const data = snap.exists() ? snap.data() : {};
    body = {
      heightCm: isValidHeight(data.heightCm) ? data.heightCm : null,
      gender: Object.hasOwn(GENDER_NAMES, data.gender) ? data.gender : null,
    };
    render();
  }, showError);
}

// null while the height is not known
function bmiOf(kg) {
  return body.heightCm === null ? null : bmi(kg, body.heightCm);
}

/* ---------- display ---------- */

// Local time, not UTC, so the log shows the clock on the wall when it was made.
function timeLabel(timestamp) {
  const date = new Date(timestamp);
  return pad(date.getHours()) + ":" + pad(date.getMinutes());
}

// One decimal is what the scale shows; this also hides float noise such as 80.30000000000001.
function formatKg(kg) {
  return kg.toFixed(1);
}

function makeRow(weight) {
  const row = document.createElement("tr");

  const dateCell = document.createElement("th");
  dateCell.scope = "row";
  dateCell.className = "date";
  dateCell.textContent = dateLabel(new Date(weight.at));

  const timeCell = document.createElement("td");
  timeCell.className = "cell";
  timeCell.textContent = timeLabel(weight.at);

  const weightCell = document.createElement("td");
  weightCell.className = "cell";
  weightCell.textContent = formatKg(weight.kg);

  const bmiCell = document.createElement("td");
  bmiCell.className = "cell";
  const rowBmi = bmiOf(weight.kg);
  const value = document.createElement("span");
  value.textContent = rowBmi === null ? NO_VALUE : rowBmi.toFixed(1);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "icon del";
  remove.setAttribute("aria-label", "Delete the log from " + dateLabel(new Date(weight.at)) + " " + timeLabel(weight.at));
  remove.textContent = "×";
  remove.addEventListener("click", () => {
    if (confirm("Delete " + formatKg(weight.kg) + " kg from " + dateLabel(new Date(weight.at)) + " " + timeLabel(weight.at) + "?")) {
      saves.track(deleteDoc(weightDoc(weight.id)));
    }
  });
  const inner = document.createElement("div");
  inner.className = "weight-inner";
  inner.append(value, remove);
  bmiCell.append(inner);

  row.append(dateCell, timeCell, weightCell, bmiCell);
  return row;
}

function renderTable() {
  rowsEl.replaceChildren();
  for (const weight of weights) {
    rowsEl.append(makeRow(weight));
  }
  wrapEl.hidden = weights.length === 0;
  emptyEl.hidden = weights.length > 0;
  // newest log is last, so scroll the box down to it
  wrapEl.scrollTop = wrapEl.scrollHeight;
}

function renderStats() {
  if (weights.length === 0) {
    latestEl.textContent = "—";
    changeEl.textContent = "—";
    logCountEl.textContent = "—";
    return;
  }
  const latest = weights[weights.length - 1].kg;
  const change = latest - weights[0].kg;
  latestEl.textContent = formatKg(latest);
  changeEl.textContent = (change > 0 ? "+" : "") + change.toFixed(1);
  logCountEl.textContent = String(weights.length);
}

function renderChart() {
  const shown = weights.slice(-CHART_LOGS);
  const labels = shown.map((weight) => dateLabel(new Date(weight.at)));
  drawLineChart(chartEl, {
    labels: labels,
    zoom: true,
    emptyMin: 60,
    emptyMax: 90,
    emptyText: "No weights yet",
    series: [
      {
        name: "weight",
        values: shown.map((weight) => weight.kg),
        tip: (index) => labels[index] + " " + timeLabel(shown[index].at) + ": " + formatKg(shown[index].kg) + " kg",
      },
    ],
  });
}

function renderBmiChart() {
  // without a height there is nothing to draw, only the empty chart with a hint
  const shown = body.heightCm === null ? [] : weights.slice(-CHART_LOGS);
  const labels = shown.map((weight) => dateLabel(new Date(weight.at)));
  const values = shown.map((weight) => bmiOf(weight.kg));
  drawLineChart(bmiChartEl, {
    labels: labels,
    zoom: true,
    emptyMin: 18,
    emptyMax: 30,
    emptyText: body.heightCm === null ? "Add your height to see BMI" : "No weights yet",
    series: [
      {
        name: "weight",
        values: values,
        tip: (index) => labels[index] + " " + timeLabel(shown[index].at) + ": BMI " + values[index].toFixed(1),
      },
    ],
  });
}

// The gauge, the facts and the mark on the adult chart all describe the latest weight.
function renderBmiInfo() {
  const person = body.heightCm === null || weights.length === 0
    ? null : { kg: weights[weights.length - 1].kg, heightCm: body.heightCm };
  gaugeBodyEl.hidden = person === null;
  gaugeHintEl.hidden = person !== null;
  drawBmiMap(bmiMapEl, person);
  if (person === null) {
    return;
  }
  drawGauge(gaugeEl, bmi(person.kg, person.heightCm));
  const facts = bmiFacts(person.kg, person.heightCm);
  factWeightEl.textContent = facts.healthyMinKg.toFixed(1) + " – " + facts.healthyMaxKg.toFixed(1) + " kg";
  factPrimeEl.textContent = facts.prime.toFixed(2);
  factPonderalEl.textContent = facts.ponderal.toFixed(1) + " kg/m³";
}

for (const category of CATEGORIES) {
  const item = document.createElement("span");
  const swatch = document.createElement("i");
  swatch.className = "swatch " + category.key;
  item.append(swatch, category.name);
  bmiLegendEl.append(item);
}

function renderBodyButton() {
  const parts = [];
  if (body.heightCm !== null) {
    parts.push("Height " + body.heightCm + " cm");
  }
  if (body.gender !== null) {
    parts.push(GENDER_NAMES[body.gender]);
  }
  bodyButtonEl.textContent = parts.length === 0 ? BODY_BUTTON_TEXT : parts.join(" · ");
}

function render() {
  renderTable();
  renderStats();
  renderChart();
  renderBmiInfo();
  renderBmiChart();
  renderBodyButton();
}

/* ---------- height and gender ---------- */

bodyButtonEl.addEventListener("click", () => {
  heightEl.value = body.heightCm === null ? "" : String(body.heightCm);
  genderEl.value = body.gender === null ? "" : body.gender;
  bodyErrorEl.hidden = true;
  bodyDialogEl.showModal();
});

bodyFormEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = heightEl.value.trim();
  const height = text === "" ? null : Math.round(Number(text) * 10) / 10;
  if (heightEl.validity.badInput || (height !== null && !isValidHeight(height))) {
    bodyErrorEl.textContent = "Enter your height in cm, from " + MIN_CM + " to " + MAX_CM + ", for example 175.";
    bodyErrorEl.hidden = false;
    return;
  }
  body = { heightCm: height, gender: genderEl.value === "" ? null : genderEl.value };  // shown at once
  saves.track(setDoc(settingsRef(), body, { merge: true }));
  render();
  bodyDialogEl.close();
});

bodyCancelEl.addEventListener("click", () => bodyDialogEl.close());
bodyDialogEl.addEventListener("click", (event) => {
  if (event.target === bodyDialogEl) {
    bodyDialogEl.close();
  }
});

/* ---------- logging a weight ---------- */

function showDialogError(message) {
  dialogErrorEl.textContent = message;
  dialogErrorEl.hidden = false;
}

logButtonEl.addEventListener("click", () => {
  inputEl.value = "";
  dialogErrorEl.hidden = true;
  dialogEl.showModal();
  inputEl.focus();
});

formEl.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = inputEl.value.trim();
  const number = Number(text);
  // type=number reports unparsable text (e.g. "1e", "-") as an empty value with badInput set
  if (inputEl.validity.badInput || text === "" || !Number.isFinite(number)) {
    showDialogError("Enter your weight in kg, for example 80.5.");
    return;
  }
  const kg = Math.round(number * 10) / 10;  // one decimal is what a scale shows
  if (kg < MIN_KG || kg > MAX_KG) {
    showDialogError("Weight must be between " + MIN_KG + " and " + MAX_KG + " kg.");
    return;
  }
  saves.track(addDoc(weightsCollection(), { kg: kg, at: Date.now() }));
  dialogEl.close();
});

cancelEl.addEventListener("click", () => dialogEl.close());
// a tap on the dimmed area outside the box also closes it
dialogEl.addEventListener("click", (event) => {
  if (event.target === dialogEl) {
    dialogEl.close();
  }
});

initGate({
  onSignedIn(user) {
    userId = user.uid;
    render();
    const unsubscribe = listen();
    const unsubscribeBody = listenBody();
    return () => {
      unsubscribe();
      unsubscribeBody();
      if (bodyDialogEl.open) {
        bodyDialogEl.close();
      }
      if (dialogEl.open) {
        dialogEl.close();
      }
      userId = null;
      // drop the data from memory and screen when signing out
      weights = [];
      body = { heightCm: null, gender: null };
      render();
    };
  },
});
