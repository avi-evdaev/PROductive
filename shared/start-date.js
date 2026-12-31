import { dateKey, isValidDay } from "./dates.js";

// A button that opens a small dialog to choose a start date, used by Habits and the Macros Tracker.
// The chosen day is a date key ("2026-12-31"), or null when there is none.

// "1 January 2026". Built from local parts: new Date("2026-01-01") would be midnight UTC, which is
// still the day before west of Greenwich.
function fullDate(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

// buttonEl: the button; its text while no date is chosen is the one written in the page
// label:    text before the date once one is chosen
// title, note: texts of the dialog
// onChoose(day): called when the person saves a new choice
export function createStartDate({ buttonEl, label, title, note, onChoose }) {
  const emptyText = buttonEl.textContent;
  let chosen = null;
  let awaited;  // the person's latest choice, until the database reports it back; undefined = none

  const dialogEl = document.createElement("dialog");
  dialogEl.className = "dialog";
  dialogEl.setAttribute("aria-labelledby", "from-title");
  dialogEl.innerHTML = `
    <form id="from-form" class="dialog-form" novalidate>
      <h2 id="from-title" class="dialog-title"></h2>
      <p id="from-note" class="dialog-note"></p>
      <label for="from-input" class="form-label">Date</label>
      <input id="from-input" type="date">
      <p id="from-error" class="error" role="alert" hidden></p>
      <div class="dialog-actions">
        <button type="button" id="from-cancel" class="block">Cancel</button>
        <button type="submit" class="block primary">Save</button>
      </div>
    </form>`;
  dialogEl.querySelector("#from-title").textContent = title;
  dialogEl.querySelector("#from-note").textContent = note;
  buttonEl.after(dialogEl);
  const inputEl = dialogEl.querySelector("#from-input");
  const errorEl = dialogEl.querySelector("#from-error");

  function show(day) {
    chosen = day;
    buttonEl.textContent = day === null ? emptyText : label + " " + fullDate(day);
  }

  // For the stored value, each time the database reports it. Returns true if the date changed.
  // Two quick choices are reported one after the other, so the report of the first arrives when the
  // second is already on screen. It must not bring the first one back.
  function sync(day) {
    if (awaited !== undefined) {
      if (day !== awaited) {
        return false;
      }
      awaited = undefined;
    }
    const changed = day !== chosen;
    show(day);
    return changed;
  }

  // for signing out
  function reset() {
    close();
    awaited = undefined;
    show(null);
  }

  function close() {
    if (dialogEl.open) {
      dialogEl.close();
    }
  }

  buttonEl.addEventListener("click", () => {
    inputEl.max = dateKey(new Date());
    inputEl.value = chosen === null ? "" : chosen;
    errorEl.hidden = true;
    dialogEl.showModal();
  });

  dialogEl.querySelector("#from-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = inputEl.value;
    // a half-filled date is reported as an empty value with badInput set
    if (inputEl.validity.badInput || (value !== "" && (!isValidDay(value) || value > dateKey(new Date())))) {
      errorEl.textContent = "Choose a full date, up to today.";
      errorEl.hidden = false;
      return;
    }
    show(value === "" ? null : value);
    awaited = chosen;
    close();
    onChoose(chosen);
  });

  dialogEl.querySelector("#from-cancel").addEventListener("click", close);
  // a tap on the dimmed area outside the box also closes it
  dialogEl.addEventListener("click", (event) => {
    if (event.target === dialogEl) {
      close();
    }
  });

  return { get day() { return chosen; }, sync, reset };
}
