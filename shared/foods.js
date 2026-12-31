// The foods of the Macros Menu: what a valid one looks like and how they are sorted. The Menu page
// edits them and the Macros Tracker logs from them, so both read them through here.

export const MAX_NAME = 80;
export const MAX_PER = 30;
export const MAX_CALORIES = 5000;
export const MAX_PROTEIN = 500;

// numeric:true puts "2 eggs" before "10 eggs"; the default locale sorts Hebrew and English sensibly
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function compareFoods(a, b) {
  return collator.compare(a.name, b.name);
}

// Turns what was typed into { ok, value }. Calories and protein may be left empty (value null).
export function parseField(field, text, badInput) {
  const trimmed = text.trim();
  if (field === "name") {
    return { ok: trimmed !== "" && trimmed.length <= MAX_NAME, value: trimmed };
  }
  if (field === "per") {
    return { ok: trimmed.length <= MAX_PER, value: trimmed };
  }
  // type=number reports unparsable text (e.g. "1e", "-") as an empty value with badInput set
  if (badInput) {
    return { ok: false, value: null };
  }
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  const number = Number(trimmed);
  if (field === "calories") {
    return { ok: Number.isInteger(number) && number >= 0 && number <= MAX_CALORIES, value: number };
  }
  const rounded = Math.round(number * 10) / 10;  // one decimal is plenty for protein
  return { ok: Number.isFinite(number) && number >= 0 && rounded <= MAX_PROTEIN, value: rounded };
}

export function foodFromData(id, data) {
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const per = typeof data.per === "string" ? data.per : "";
  const calories = data.calories === null || data.calories === undefined ? null : data.calories;
  const protein = data.protein === null || data.protein === undefined ? null : data.protein;
  const valid = name !== "" && name.length <= MAX_NAME && per.length <= MAX_PER &&
    parseField("calories", calories === null ? "" : String(calories), false).ok &&
    parseField("protein", protein === null ? "" : String(protein), false).ok;
  return valid ? { id: id, name: name, per: per, calories: calories, protein: protein } : null;
}
