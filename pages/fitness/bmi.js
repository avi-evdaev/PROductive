// BMI for adults: the numbers, the gauge and the height / weight chart. The limits are the World
// Health Organization's. Everything takes the exact value, not the rounded one shown on screen, so
// the category always agrees with the healthy weight range.
import { svgEl } from "../../shared/chart.js";

const HEALTHY_MIN = 18.5;
const HEALTHY_MAX = 25;
// from: the lowest BMI of the category; it ends where the next one starts. The keys are CSS classes.
export const CATEGORIES = [
  { key: "under", name: "Underweight", from: 0 },
  { key: "normal", name: "Normal", from: HEALTHY_MIN },
  { key: "over", name: "Overweight", from: HEALTHY_MAX },
  { key: "obese1", name: "Moderately obese", from: 30 },
  { key: "obese2", name: "Severely obese", from: 35 },
  { key: "obese3", name: "Very severely obese", from: 40 },
];

export function bmi(kg, heightCm) {
  const metres = heightCm / 100;
  return kg / (metres * metres);
}

export function categoryOf(value) {
  return CATEGORIES.filter((category) => value >= category.from).pop();
}

export function bmiFacts(kg, heightCm) {
  const metres = heightCm / 100;
  return {
    healthyMinKg: HEALTHY_MIN * metres * metres,
    healthyMaxKg: HEALTHY_MAX * metres * metres,
    prime: bmi(kg, heightCm) / HEALTHY_MAX,     // 1 is exactly the top of the healthy range
    ponderal: kg / (metres * metres * metres),  // like BMI, but fairer to very tall or short people
  };
}

function endOf(index) {
  return index + 1 < CATEGORIES.length ? CATEGORIES[index + 1].from : Infinity;
}

function clamp(value, low, high) {
  return Math.min(Math.max(value, low), high);
}

/* ---------- gauge: a half circle, viewBox 0 0 360 200 ---------- */

const GAUGE = { x: 180, y: 178, outer: 138, inner: 96, min: 14, max: 42 };
const GAUGE_LIMITS = [16, 17, 18.5, 25, 30, 35, 40];

// The point at a BMI value on the half circle, at a distance from its centre.
function gaugePoint(value, radius) {
  const angle = Math.PI * (1 - (clamp(value, GAUGE.min, GAUGE.max) - GAUGE.min) / (GAUGE.max - GAUGE.min));
  return { x: GAUGE.x + radius * Math.cos(angle), y: GAUGE.y - radius * Math.sin(angle), angle: angle };
}

function at(point) {
  return point.x.toFixed(2) + " " + point.y.toFixed(2);
}

export function drawGauge(svg, value) {
  svg.replaceChildren();
  CATEGORIES.forEach((category, index) => {
    const from = Math.max(category.from, GAUGE.min);
    const to = Math.min(endOf(index), GAUGE.max);
    svg.append(svgEl("path", {
      class: "band " + category.key,
      d: "M" + at(gaugePoint(from, GAUGE.outer)) +
         "A" + GAUGE.outer + " " + GAUGE.outer + " 0 0 1 " + at(gaugePoint(to, GAUGE.outer)) +
         "L" + at(gaugePoint(to, GAUGE.inner)) +
         "A" + GAUGE.inner + " " + GAUGE.inner + " 0 0 0 " + at(gaugePoint(from, GAUGE.inner)) + "Z",
    }));
  });
  for (const limit of GAUGE_LIMITS) {
    const inside = gaugePoint(limit, GAUGE.inner);
    const outside = gaugePoint(limit, GAUGE.outer);
    svg.append(svgEl("line", { class: "cut", x1: inside.x, y1: inside.y, x2: outside.x, y2: outside.y }));
    const place = gaugePoint(limit, GAUGE.outer + 14);
    const label = svgEl("text", { x: place.x, y: place.y, "text-anchor": "middle", dy: "0.35em" });
    label.textContent = String(limit);
    svg.append(label);
  }

  // the pointer: a triangle under the band, so it never covers the number in the middle
  const tip = gaugePoint(value, GAUGE.inner + 10);
  const base = gaugePoint(value, GAUGE.inner - 16);
  const sideways = { x: 8 * Math.sin(tip.angle), y: 8 * Math.cos(tip.angle) };
  svg.append(svgEl("path", {
    class: "pointer",
    d: "M" + at(tip) + "L" + at({ x: base.x + sideways.x, y: base.y + sideways.y }) +
       "L" + at({ x: base.x - sideways.x, y: base.y - sideways.y }) + "Z",
  }));

  const category = categoryOf(value);
  const number = svgEl("text", { class: "gauge-value", x: GAUGE.x, y: GAUGE.y - 28, "text-anchor": "middle" });
  number.textContent = value.toFixed(1);
  const name = svgEl("text", { class: "gauge-name " + category.key, x: GAUGE.x, y: GAUGE.y - 6, "text-anchor": "middle" });
  name.textContent = category.name;
  svg.append(number, name);
}

/* ---------- height / weight chart, viewBox 0 0 360 300 ---------- */

const MAP = { left: 40, right: 346, top: 12, bottom: 268 };

// person: { kg, heightCm }, or null to draw the chart without a mark
export function drawBmiMap(svg, person) {
  svg.replaceChildren();
  // the usual adult range, stretched when the person is outside it
  let [minKg, maxKg, minCm, maxCm] = [40, 120, 145, 200];
  if (person !== null) {
    minKg = Math.min(minKg, Math.floor((person.kg - 2) / 10) * 10);
    maxKg = Math.max(maxKg, Math.ceil((person.kg + 2) / 10) * 10);
    minCm = Math.min(minCm, Math.floor((person.heightCm - 2) / 5) * 5);
    maxCm = Math.max(maxCm, Math.ceil((person.heightCm + 2) / 5) * 5);
  }
  const xAt = (kg) => MAP.left + ((kg - minKg) / (maxKg - minKg)) * (MAP.right - MAP.left);
  const yAt = (cm) => MAP.bottom - ((cm - minCm) / (maxCm - minCm)) * (MAP.bottom - MAP.top);
  const kgAt = (value, cm) => value * (cm / 100) * (cm / 100);

  // everything inside the plot is cut at its edges
  const clip = svgEl("clipPath", { id: "bmi-map-clip" });
  clip.append(svgEl("rect", { x: MAP.left, y: MAP.top, width: MAP.right - MAP.left, height: MAP.bottom - MAP.top }));
  const plot = svgEl("g", { "clip-path": "url(#bmi-map-clip)" });
  svg.append(clip, plot);

  const heights = [];
  for (let cm = minCm; cm <= maxCm; cm += 1) {
    heights.push(cm);
  }
  // the line of all height and weight pairs that give one BMI value
  const curve = (value) => heights.map((cm) => ({ x: xAt(kgAt(value, cm)), y: yAt(cm) }));
  CATEGORIES.forEach((category, index) => {
    const start = curve(category.from);
    const end = endOf(index) === Infinity ? [{ x: MAP.right + 1e4, y: MAP.bottom }, { x: MAP.right + 1e4, y: MAP.top }] : curve(endOf(index));
    plot.append(svgEl("polygon", { class: "band " + category.key, points: [...start, ...end.reverse()].map(at).join(" ") }));
  });

  const highest = Math.ceil(bmi(maxKg, minCm));
  for (let value = 10; value <= highest; value += 1) {
    if (value % 5 === 0 || highest <= 70) {  // a very wide range would turn the thin lines into a blur
      plot.append(svgEl("polyline", { class: value % 5 === 0 ? "contour main" : "contour", points: curve(value).map(at).join(" ") }));
    }
  }
  // each number sits where its line crosses the diagonal, so they never pile up on one another
  for (let value = 15; value <= Math.min(highest, 45); value += 5) {
    const gap = (point) => Math.abs((point.x - MAP.left) / (MAP.right - MAP.left) - (point.y - MAP.top) / (MAP.bottom - MAP.top));
    const place = curve(value).reduce((best, point) => (gap(point) < gap(best) ? point : best));
    const label = svgEl("text", { class: "contour-label", x: place.x, y: place.y, "text-anchor": "middle", dy: "0.35em" });
    label.textContent = String(value);
    plot.append(label);
  }

  const kgStep = [20, 50, 100].find((step) => (maxKg - minKg) / step <= 6);
  for (let kg = Math.ceil(minKg / kgStep) * kgStep; kg <= maxKg; kg += kgStep) {
    const label = svgEl("text", { x: xAt(kg), y: MAP.bottom + 17, "text-anchor": kg === maxKg ? "end" : "middle" });
    label.textContent = kg + (kg + kgStep > maxKg ? " kg" : "");
    svg.append(label);
  }
  for (let cm = Math.ceil(minCm / 10) * 10; cm <= maxCm; cm += maxCm - minCm > 80 ? 20 : 10) {
    const label = svgEl("text", { x: MAP.left - 6, y: yAt(cm), "text-anchor": "end", dy: "0.35em" });
    label.textContent = (cm / 100).toFixed(1) + " m";
    svg.append(label);
  }

  if (person !== null) {
    const [x, y] = [xAt(person.kg), yAt(person.heightCm)];
    svg.append(svgEl("circle", { class: "you", cx: x, cy: y, r: 6 }));
    const onRight = x > (MAP.left + MAP.right) / 2;
    const label = svgEl("text", { class: "you-label", x: x + (onRight ? -11 : 11), y: y, "text-anchor": onRight ? "end" : "start", dy: "0.35em" });
    label.textContent = "You";
    svg.append(label);
  }
}
