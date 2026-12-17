// DriveDry - app.js
// Plain JavaScript, no libraries. It runs in the browser.
//
// What this file does, in order:
//   1. Settings (the station, NOAA flood levels, and the routes)
//   2. Small helper functions (time and number formatting)
//   3. Getting live data from NOAA
//   4. Math: is the route flooded? when is it safe again?
//   5. Showing everything on the page
//   6. Starting the app


/* =====================================================
   1. SETTINGS
   ===================================================== */

const STATION_ID = "8638610";        // NOAA tide gauge at Sewells Point (Norfolk)
const TIME_ZONE = "America/New_York";

// NOAA/NWS official flood stages for Sewells Point.
// They are in feet above MLLW (the zero line NOAA measures tides from).
// Source: https://water.noaa.gov/gauges/swpv2
const NOAA_LEVELS = {
  action: 4.0,
  minor: 4.5,
  moderate: 5.5,
  major: 6.5
};

const BAY_WARNING = "Back Bay floods mostly when wind pushes water around, which Sewells Point can miss. Treat this as a rough guide.";
const OCEAN_WARNING = "Ocean-side area. Sewells Point is a distant stand-in, so local water can differ.";

// The routes. Each trigger = a NOAA flood stage + "extra" feet.
// The "extra" numbers are rough estimates, NOT measured road heights.
// To change a route, just edit the numbers here.
const AREAS = [
  { id: "pleasure-house", name: "Pleasure House Rd", place: "Lynnhaven Inlet, Chesapeake Bay side",
    stage: "action", extra: 0.25, note: "Low roads and ramps beside Lynnhaven Inlet.", warning: "" },
  { id: "shore-drive", name: "Shore Drive side streets", place: "Chesapeake Bay side",
    stage: "minor", extra: 0, note: "Neighborhood streets off Shore Drive can go under before the main road does.", warning: "" },
  { id: "great-neck", name: "Great Neck Rd", place: "Lynnhaven River",
    stage: "minor", extra: 0.5, note: "Low spots along the Lynnhaven River shoreline.", warning: "" },
  { id: "rudee", name: "Rudee Loop & Birdneck Rd", place: "Rudee Inlet, near the Oceanfront",
    stage: "minor", extra: 0.5, note: "Roads around Rudee Inlet.", warning: OCEAN_WARNING },
  { id: "sandbridge", name: "Sandbridge Rd", place: "Back Bay side",
    stage: "moderate", extra: 0, note: "The main road to Sandbridge, with long low stretches beside Back Bay.", warning: BAY_WARNING },
  { id: "pungo", name: "Pungo Ferry Rd", place: "Back Bay lowlands, southern Virginia Beach",
    stage: "moderate", extra: 0.5, note: "Rural low-lying roads in the Back Bay area.", warning: BAY_WARNING },
  { id: "oceanfront", name: "Oceanfront cross-streets", place: "Resort area",
    stage: "major", extra: 0, note: "Cross-streets near the beach. They rarely flood from tide alone.", warning: OCEAN_WARNING }
];

// Rules we picked (change them and see what happens!)
const WATCH_MARGIN = 0.5;     // yellow if the water is within this many feet of the trigger
const WATCH_HOURS = 6;        // yellow if the trigger will be reached within this many hours
const DRAIN_MINUTES = 30;     // extra wait after the water drops, so roads can drain
const FADE_HOURS = 24;        // today's extra water fades to zero over this many hours
const STALE_MINUTES = 45;     // warn if the newest reading is older than this
const FORECAST_HOURS = 36;    // how far ahead we ask NOAA for predictions

const MINUTE = 60 * 1000;     // milliseconds in a minute
const HOUR = 60 * MINUTE;

// What we show for each status
const STATUS_INFO = {
  green:  { word: "Clear",   icon: "✓" },   // check mark
  yellow: { word: "Watch",   icon: "!" },
  red:    { word: "At risk", icon: "✕" }    // X
};


/* =====================================================
   Variables that change while the app runs
   ===================================================== */

let observed = [];          // real readings:      [{ time, level }, ...]
let predicted = [];         // NOAA's tide table:  [{ time, level }, ...]
let highs = [];             // upcoming high tides
let forecast = [];          // predicted + today's extra water
let selectedAreaId = AREAS[0].id;
let lastLoaded = 0;         // when we last got data
let safeAgainTime = null;   // the time the countdown counts down to
let chartGeometry = null;   // remembered so the touch tooltip can use it


/* =====================================================
   2. HELPER FUNCTIONS
   ===================================================== */

// "4.4821" -> "4.48"
function twoDecimals(number) {
  return number.toFixed(2);
}

// 4.25 -> "4.25", 4.5 -> "4.5", 5 -> "5.0"
function triggerText(number) {
  let text = number.toFixed(2);
  if (text.endsWith("0")) {
    text = text.slice(0, -1);
  }
  return text;
}

// Turns a time (in milliseconds) into text like "9:42 PM" in Eastern time
function formatTime(ms) {
  return new Date(ms).toLocaleTimeString("en-US", {
    timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit"
  });
}

function formatWeekday(ms) {
  return new Date(ms).toLocaleDateString("en-US", { timeZone: TIME_ZONE, weekday: "short" });
}

function isSameDay(ms1, ms2) {
  const options = { timeZone: TIME_ZONE };
  return new Date(ms1).toLocaleDateString("en-CA", options) === new Date(ms2).toLocaleDateString("en-CA", options);
}

// "9:42 PM" if it's today, or "Sat 9:42 PM" if it's another day
function formatWhen(ms) {
  if (isSameDay(ms, Date.now())) {
    return formatTime(ms);
  }
  return formatWeekday(ms) + " " + formatTime(ms);
}

// 7500000 ms -> "2h 05m"
function formatDuration(ms) {
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return minutes + "m";
  }
  return hours + "h " + String(minutes).padStart(2, "0") + "m";
}

// 7500000 ms -> "02:05:00" (for the ticking countdown)
function formatClock(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return pad(hours) + ":" + pad(minutes) + ":" + pad(seconds);
}

// Finds the value of a list at a certain time (draws a straight line between the two nearest points)
function valueAt(list, time) {
  if (list.length === 0 || time < list[0].time || time > list[list.length - 1].time) {
    return null;
  }
  for (let i = 1; i < list.length; i++) {
    if (list[i].time >= time) {
      const before = list[i - 1];
      const after = list[i];
      const span = after.time - before.time || 1;
      const share = (time - before.time) / span;
      return before.level + (after.level - before.level) * share;
    }
  }
  return null;
}

function getArea(id) {
  return AREAS.find((area) => area.id === id) || AREAS[0];
}

function getThreshold(area) {
  // NOAA stage + our extra, rounded to 2 decimals
  return Math.round((NOAA_LEVELS[area.stage] + area.extra) * 100) / 100;
}


/* =====================================================
   3. GETTING LIVE DATA FROM NOAA
   ===================================================== */

// NOAA wants dates like "20261023 19:30" in GMT
function noaaDate(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
    " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}

// NOAA sends times like "2026-10-23 23:36" (GMT). Turn that into milliseconds.
function parseNoaaTime(text) {
  return new Date(text.replace(" ", "T") + ":00Z").getTime();
}

// Asks NOAA for one kind of data ("product") and returns the answer
async function getNoaa(product, extraSettings) {
  const settings = Object.assign({
    station: STATION_ID,
    product: product,
    datum: "MLLW",
    units: "english",
    time_zone: "gmt",
    format: "json",
    application: "DriveDry"
  }, extraSettings);

  const url = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?" + new URLSearchParams(settings);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("NOAA answered with status " + response.status);
  }
  const data = await response.json();
  if (data.error) {
    throw new Error(data.error.message);
  }
  return data;
}

// Turns NOAA's list into [{ time, level }, ...] and throws away bad rows
function cleanList(rows) {
  const list = [];
  for (const row of rows) {
    const level = parseFloat(row.v);
    if (!isNaN(level)) {
      list.push({ time: parseNoaaTime(row.t), level: level });
    }
  }
  return list;
}

async function loadData() {
  const button = document.getElementById("refreshButton");
  button.disabled = true;
  button.textContent = "Updating...";

  try {
    const now = Date.now();
    const start = now - 25 * HOUR;
    const end = now + FORECAST_HOURS * HOUR;

    // Ask NOAA three things at once: real readings, the tide table, and high/low times
    const answers = await Promise.all([
      getNoaa("water_level", { begin_date: noaaDate(start), end_date: noaaDate(now) }),
      getNoaa("predictions", { interval: "6", begin_date: noaaDate(start), end_date: noaaDate(end) }),
      getNoaa("predictions", { interval: "hilo", begin_date: noaaDate(start), end_date: noaaDate(end) })
    ]);

    observed = cleanList(answers[0].data || []);
    predicted = cleanList(answers[1].predictions || []);
    highs = (answers[2].predictions || [])
      .filter((row) => row.type === "H")
      .map((row) => ({ time: parseNoaaTime(row.t), level: parseFloat(row.v) }));

    if (observed.length === 0 || predicted.length === 0) {
      throw new Error("NOAA did not send any tide readings right now");
    }

    makeForecast();
    lastLoaded = Date.now();
    hideNotice();
    update();
  } catch (error) {
    if (observed.length > 0) {
      // We still have older data, so keep showing it and explain
      showNotice("Couldn't refresh just now (" + error.message + "). Showing the last data we got.");
      update();
    } else {
      showError(error.message);
    }
  }

  button.disabled = false;
  button.textContent = "Refresh";
}


/* =====================================================
   4. THE MATH
   ===================================================== */

// NOAA's tide table only covers the normal (astronomical) tide.
// Wind, rain and storms can push the real water higher or lower.
// So we measure the difference right now ("extra") and add it to the table,
// fading it out over FADE_HOURS.
function makeForecast() {
  const latest = observed[observed.length - 1];
  const expectedNow = valueAt(predicted, latest.time);
  const extra = expectedNow === null ? 0 : latest.level - expectedNow;

  forecast = [];
  for (const point of predicted) {
    if (point.time > latest.time) {
      const hoursAhead = (point.time - latest.time) / HOUR;
      const fade = Math.max(0, 1 - hoursAhead / FADE_HOURS);
      forecast.push({ time: point.time, level: point.level + extra * fade });
    }
  }
}

// Looks through a list of points and finds the first time the water
// goes up to the trigger and the time it drops back below it.
// Returns { start, end } or null. "end" is null if it never drops back down.
function findFloodWindow(points, threshold) {
  let start = null;
  for (const point of points) {
    if (start === null && point.level >= threshold) {
      start = point.time;
    } else if (start !== null && point.level < threshold) {
      return { start: start, end: point.time };
    }
  }
  if (start !== null) {
    return { start: start, end: null };
  }
  return null;
}

// Works out the status (green / yellow / red) for one route
function checkArea(area, currentLevel, now) {
  const threshold = getThreshold(area);

  // The water level now, followed by every forecast point after now
  const futurePoints = [{ time: now, level: currentLevel }];
  for (const point of forecast) {
    if (point.time > now) {
      futurePoints.push(point);
    }
  }
  const floodWindow = findFloodWindow(futurePoints, threshold);

  let status = "green";
  if (currentLevel >= threshold) {
    status = "red";
  } else {
    const closeToTrigger = threshold - currentLevel <= WATCH_MARGIN;
    const comingSoon = floodWindow !== null && floodWindow.start - now <= WATCH_HOURS * HOUR;
    if (closeToTrigger || comingSoon) {
      status = "yellow";
    }
  }

  return { threshold: threshold, status: status, floodWindow: floodWindow };
}


/* =====================================================
   5. SHOWING EVERYTHING ON THE PAGE
   ===================================================== */

function showNotice(text) {
  const notice = document.getElementById("notice");
  notice.textContent = text;
  notice.hidden = false;
}

function hideNotice() {
  document.getElementById("notice").hidden = true;
}

// Shows a message when we have no data at all
function showError(message) {
  document.getElementById("page").dataset.status = "unknown";
  document.getElementById("statusWord").textContent = "No data";
  document.getElementById("statusMessage").textContent =
    "Can't reach NOAA: " + message + ". Check your connection and press Refresh. Check weather.gov before you drive.";
  document.getElementById("outlook").innerHTML = "";
  for (const id of ["lampRed", "lampYellow", "lampGreen"]) {
    document.getElementById(id).classList.remove("on");
    document.getElementById(id).textContent = "";
  }
}

// The main function. It runs when data arrives, when you change route, and every 30 seconds.
function update() {
  if (observed.length === 0) {
    return;
  }

  const now = Date.now();
  const area = getArea(selectedAreaId);
  const latest = observed[observed.length - 1];
  const currentLevel = latest.level;
  const result = checkArea(area, currentLevel, now);
  const info = STATUS_INFO[result.status];

  // --- Route name and status ---
  document.getElementById("page").dataset.status = result.status;
  document.getElementById("areaPlace").textContent = area.place;
  document.getElementById("routeName").textContent = area.name;
  document.getElementById("statusWord").textContent = info.word;
  document.getElementById("statusMessage").textContent = makeMessage(result, currentLevel, now);

  // --- Traffic light: turn on only the lamp that matches the status ---
  const lamps = { red: "lampRed", yellow: "lampYellow", green: "lampGreen" };
  for (const color in lamps) {
    const lamp = document.getElementById(lamps[color]);
    lamp.classList.toggle("on", color === result.status);
    lamp.textContent = color === result.status ? info.icon : "";
  }

  // --- Water now ---
  document.getElementById("waterNow").innerHTML = twoDecimals(currentLevel) + " <small>ft</small>";
  document.getElementById("trend").textContent = makeTrendText();

  // --- Next high tide ---
  const nextHigh = highs.find((high) => high.time > now);
  if (nextHigh) {
    const prefix = isSameDay(nextHigh.time, now) ? "" : formatWeekday(nextHigh.time) + ", ";
    document.getElementById("nextHigh").textContent = formatTime(nextHigh.time);
    document.getElementById("nextHighNote").textContent =
      prefix + "in " + formatDuration(nextHigh.time - now) + ". NOAA predicts " + nextHigh.level.toFixed(1) + " ft.";
  } else {
    document.getElementById("nextHigh").textContent = "--";
    document.getElementById("nextHighNote").textContent = "Not available";
  }

  // --- Safe again countdown ---
  showOutlook(result, now);

  // --- Small notes under the card ---
  document.getElementById("triggerNote").textContent =
    "Approximate trigger for this route: " + twoDecimals(result.threshold) + " ft above MLLW at Sewells Point (NOAA " +
    capitalize(area.stage) + " stage" + (area.extra > 0 ? " + " + area.extra + " ft" : "") + "). " + area.note;
  document.getElementById("areaWarning").textContent = area.warning;

  // --- Old data warning ---
  const minutesOld = (now - latest.time) / MINUTE;
  if (minutesOld > STALE_MINUTES) {
    showNotice("The newest NOAA reading is " + formatDuration(now - latest.time) + " old, so this status may be out of date.");
  }

  drawChart(result.threshold, now);
  showRouteList(currentLevel, now);
  showStageList(currentLevel);
}

function capitalize(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

// The sentence under the big word
function makeMessage(result, level, now) {
  const gap = twoDecimals(Math.abs(level - result.threshold));
  const trigger = twoDecimals(result.threshold);

  if (result.status === "red") {
    return "Water is " + gap + " ft above the approximate " + trigger + " ft trigger. This route is likely flooded or about to be.";
  }
  if (result.status === "yellow") {
    const win = result.floodWindow;
    if (win && win.start - now <= WATCH_HOURS * HOUR) {
      return "Water is rising toward the approximate " + trigger + " ft trigger and should reach it around " + formatWhen(win.start) + ".";
    }
    return "Water is only " + gap + " ft below the approximate " + trigger + " ft trigger.";
  }
  return "Water is " + gap + " ft below the approximate " + trigger + " ft trigger.";
}

// "rising 0.10 ft/hr", "falling 0.20 ft/hr" or "holding steady"
function makeTrendText() {
  const latest = observed[observed.length - 1];
  // 6-minute readings, so 5 steps back is about 30 minutes ago
  const earlier = observed[observed.length - 6];
  if (!earlier) {
    return "";
  }
  const hours = (latest.time - earlier.time) / HOUR;
  const perHour = (latest.level - earlier.level) / hours;
  if (perHour > 0.05) {
    return "↑ rising " + twoDecimals(perHour) + " ft/hr";
  }
  if (perHour < -0.05) {
    return "↓ falling " + twoDecimals(Math.abs(perHour)) + " ft/hr";
  }
  return "→ holding steady";
}

// The box with the "Safe again at" countdown
function showOutlook(result, now) {
  const box = document.getElementById("outlook");
  const win = result.floodWindow;
  const safeNote = '<p class="small-text">Estimate. Includes ' + DRAIN_MINUTES + ' minutes for roads to drain.</p>';
  safeAgainTime = null;

  if (result.status === "red") {
    if (win && win.end !== null) {
      safeAgainTime = win.end + DRAIN_MINUTES * MINUTE;
      box.innerHTML =
        '<p class="small-label">Safe again at</p>' +
        '<p class="big">' + formatWhen(safeAgainTime) + '</p>' +
        '<p class="countdown">in <span id="countdown"></span></p>' + safeNote;
    } else {
      box.innerHTML = "<p>Water is not expected to drop below the trigger in the next " + FORECAST_HOURS +
        " hours. Check weather.gov for updates.</p>";
    }
  } else if (result.status === "yellow" && win) {
    let html =
      '<p class="small-label">Water may reach the trigger</p>' +
      '<p class="big">' + formatWhen(win.start) + ' <small>in ' + formatDuration(win.start - now) + '</small></p>';
    if (win.end !== null) {
      safeAgainTime = win.end + DRAIN_MINUTES * MINUTE;
      html += '<p class="small-label gap-top">Then safe again at</p>' +
        '<p class="big">' + formatWhen(safeAgainTime) + '</p>' +
        '<p class="countdown">in <span id="countdown"></span></p>' + safeNote;
    }
    box.innerHTML = html;
  } else if (result.status === "yellow") {
    box.innerHTML = "<p>Close to the trigger. The tide forecast doesn't take it over in the next " + FORECAST_HOURS +
      " hours, but extra water from wind or rain can change that, so check back.</p>";
  } else if (win) {
    box.innerHTML =
      '<p class="small-label">Next possible risk window</p>' +
      '<p class="big">' + formatWhen(win.start) + (win.end !== null ? " to " + formatWhen(win.end) : " onward") + '</p>';
  } else {
    box.innerHTML = "<p>No risk window forecast for this route in the next " + FORECAST_HOURS + " hours.</p>";
  }

  tickCountdown();
}

// Updates the ticking countdown. It runs once a second.
function tickCountdown() {
  const span = document.getElementById("countdown");
  if (!span || safeAgainTime === null) {
    return;
  }
  const timeLeft = safeAgainTime - Date.now();
  if (timeLeft <= 0) {
    span.textContent = "checking now...";
    // Get fresh data (but not more than once a minute)
    if (Date.now() - lastLoaded > MINUTE) {
      loadData();
    }
    return;
  }
  span.textContent = formatClock(timeLeft);
}

// The list of all routes, each with its own status
function showRouteList(currentLevel, now) {
  const list = document.getElementById("routeList");
  list.innerHTML = "";

  for (const area of AREAS) {
    const result = checkArea(area, currentLevel, now);
    const info = STATUS_INFO[result.status];

    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "route-button" + (area.id === selectedAreaId ? " selected" : "");
    button.dataset.id = area.id;
    button.innerHTML =
      '<span class="route-dot ' + result.status + '" aria-hidden="true">' + info.icon + '</span>' +
      '<span class="route-info"><strong>' + area.name + '</strong><span>Approx. trigger ' + triggerText(result.threshold) + ' ft</span></span>' +
      '<span class="route-word ' + result.status + '">' + info.word + '</span>';
    item.appendChild(button);
    list.appendChild(item);
  }
}

// NOAA's official flood stages
function showStageList(currentLevel) {
  const list = document.getElementById("stageList");
  list.innerHTML = "";
  const names = { action: "Action", minor: "Minor", moderate: "Moderate", major: "Major" };

  for (const stage in NOAA_LEVELS) {
    const item = document.createElement("li");
    const reached = currentLevel >= NOAA_LEVELS[stage];
    item.className = reached ? "reached" : "";
    item.innerHTML = names[stage] + "<strong>" + NOAA_LEVELS[stage].toFixed(1) + " ft</strong>" + (reached ? "Reached now" : "");
    list.appendChild(item);
  }
}


/* ----- The chart -----
   We build the chart as an SVG picture out of text, then put it on the page. */

// Makes an SVG path like "M10,20 L30,40 L50,10" from a list of points
function makePath(points, getX, getY, startTime, endTime) {
  let path = "";
  let first = true;
  for (const point of points) {
    if (point.time < startTime || point.time > endTime) {
      continue;
    }
    path += (first ? "M" : "L") + getX(point.time).toFixed(1) + "," + getY(point.level).toFixed(1) + " ";
    first = false;
  }
  return path;
}

function drawChart(threshold, now) {
  const svg = document.getElementById("chart");
  const width = 340, height = 230;
  const left = 34, right = 10, top = 20, bottom = 30;
  const startTime = now - 24 * HOUR;
  const endTime = now + 24 * HOUR;

  const getX = (time) => left + ((time - startTime) / (endTime - startTime)) * (width - left - right);

  // Work out the lowest and highest water level so everything fits
  const levels = [threshold];
  for (const list of [observed, predicted, forecast]) {
    for (const point of list) {
      if (point.time >= startTime && point.time <= endTime) {
        levels.push(point.level);
      }
    }
  }
  const low = Math.floor(Math.min(...levels) - 0.3);
  const high = Math.ceil(Math.max(...levels) + 0.3);
  const getY = (level) => top + (1 - (level - low) / (high - low)) * (height - top - bottom);

  let picture = "";

  // Horizontal grid lines and the numbers on the left
  const step = high - low > 6 ? 2 : 1;
  for (let level = Math.ceil(low / step) * step; level <= high; level += step) {
    picture += '<line x1="' + left + '" x2="' + (width - right) + '" y1="' + getY(level) + '" y2="' + getY(level) +
      '" stroke="#24435e" stroke-width="1" opacity="0.7"/>';
    picture += '<text x="' + (left - 6) + '" y="' + (getY(level) + 4) + '" text-anchor="end" fill="#b4c7d5" font-size="11">' + level + '</text>';
  }
  picture += '<text x="' + (left - 6) + '" y="11" text-anchor="end" fill="#93abbc" font-size="10">ft</text>';

  // Vertical lines and time labels every 6 hours (12a, 6a, 12p, 6p)
  for (let time = Math.ceil(startTime / HOUR) * HOUR; time <= endTime; time += HOUR) {
    const hour = Number(new Date(time).toLocaleString("en-US", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" }));
    if (hour % 6 !== 0) {
      continue;
    }
    let label = hour === 0 ? formatWeekday(time) : (hour === 12 ? "12p" : (hour < 12 ? hour + "a" : (hour - 12) + "p"));
    picture += '<line x1="' + getX(time) + '" x2="' + getX(time) + '" y1="' + top + '" y2="' + (height - bottom) +
      '" stroke="#24435e" stroke-width="1" opacity="0.5"/>';
    picture += '<text x="' + getX(time) + '" y="' + (height - 9) + '" text-anchor="middle" fill="#b4c7d5" font-size="11"' +
      (hour === 0 ? ' font-weight="bold"' : '') + '>' + label + '</text>';
  }

  // Red zone above the trigger, and the trigger line
  const triggerY = getY(threshold);
  picture += '<rect x="' + left + '" y="' + top + '" width="' + (width - left - right) + '" height="' + Math.max(0, triggerY - top) +
    '" fill="#ff5c52" opacity="0.13"/>';
  picture += '<line x1="' + left + '" x2="' + (width - right) + '" y1="' + triggerY + '" y2="' + triggerY +
    '" stroke="#ff5c52" stroke-width="1.8" stroke-dasharray="7 4"/>';

  // The three lines: predicted (dashed), estimate (dotted), observed (solid)
  const latest = observed[observed.length - 1];
  picture += '<path d="' + makePath(predicted, getX, getY, startTime, endTime) +
    '" fill="none" stroke="#b4c7d5" stroke-width="1.6" stroke-dasharray="5 3.5"/>';
  picture += '<path d="' + makePath([latest].concat(forecast), getX, getY, startTime, endTime) +
    '" fill="none" stroke="#52d3ff" stroke-width="2.2" stroke-dasharray="1.5 4.2" stroke-linecap="round"/>';
  picture += '<path d="' + makePath(observed, getX, getY, startTime, endTime) +
    '" fill="none" stroke="#52d3ff" stroke-width="2.6" stroke-linejoin="round"/>';

  // Trigger label (a dark box behind it keeps it readable)
  const labelText = "Approx. trigger " + triggerText(threshold) + " ft";
  const labelY = triggerY - top > 22 ? triggerY - 6 : triggerY + 15;
  picture += '<rect x="' + (left + 2) + '" y="' + (labelY - 12) + '" width="' + (labelText.length * 6.3 + 10) +
    '" height="17" rx="5" fill="#0c1a26" opacity="0.92"/>';
  picture += '<text x="' + (left + 7) + '" y="' + labelY + '" fill="#ff5c52" font-size="11" font-weight="bold">' + labelText + '</text>';

  // "Now" line and dot
  picture += '<line x1="' + getX(now) + '" x2="' + getX(now) + '" y1="' + top + '" y2="' + (height - bottom) +
    '" stroke="#ecf4f9" stroke-width="1.2" opacity="0.7"/>';
  picture += '<text x="' + getX(now) + '" y="' + (top - 7) + '" text-anchor="middle" fill="#ecf4f9" font-size="10" font-weight="bold">NOW</text>';
  picture += '<circle cx="' + getX(latest.time) + '" cy="' + getY(latest.level) + '" r="4.5" fill="#52d3ff" stroke="#0c1a26" stroke-width="2"/>';

  // Next high tide marker
  const nextHigh = highs.find((h) => h.time > now && h.time <= endTime);
  if (nextHigh) {
    const highX = getX(nextHigh.time);
    const anchor = highX > width - 70 ? "end" : "middle";
    picture += '<circle cx="' + highX + '" cy="' + getY(nextHigh.level) + '" r="4.5" fill="#0c1a26" stroke="#ecf4f9" stroke-width="2"/>';
    picture += '<text x="' + highX + '" y="' + (getY(nextHigh.level) - 11) + '" text-anchor="' + anchor +
      '" fill="#ecf4f9" font-size="11" font-weight="bold" stroke="#0c1a26" stroke-width="3" paint-order="stroke">Next high ' +
      formatWhen(nextHigh.time) + '</text>';
  }

  // A line that follows your finger (starts hidden)
  picture += '<line id="chartCursor" x1="-10" x2="-10" y1="' + top + '" y2="' + (height - bottom) + '" stroke="#ecf4f9" stroke-width="1"/>';

  svg.innerHTML = picture;
  chartGeometry = { width: width, left: left, right: right, startTime: startTime, endTime: endTime, top: top, bottom: bottom, height: height };
}

// When you touch or move across the chart, show the values for that time
function showChartValues(event) {
  if (!chartGeometry || observed.length === 0) {
    return;
  }
  const g = chartGeometry;
  const svg = document.getElementById("chart");
  const box = svg.getBoundingClientRect();

  // Turn the finger position into a position inside the 340-wide picture, then into a time
  let x = ((event.clientX - box.left) / box.width) * g.width;
  x = Math.min(g.width - g.right, Math.max(g.left, x));
  const time = g.startTime + ((x - g.left) / (g.width - g.left - g.right)) * (g.endTime - g.startTime);

  const latest = observed[observed.length - 1];
  const parts = [formatWhen(time)];
  if (time <= latest.time) {
    const value = valueAt(observed, time);
    if (value !== null) parts.push("Observed " + twoDecimals(value) + " ft");
  }
  const predictedValue = valueAt(predicted, time);
  if (predictedValue !== null) parts.push("NOAA predicted " + twoDecimals(predictedValue) + " ft");
  if (time >= latest.time) {
    const estimateValue = valueAt([latest].concat(forecast), time);
    if (estimateValue !== null) parts.push("Estimate " + twoDecimals(estimateValue) + " ft");
  }
  document.getElementById("chartInfo").textContent = parts.join("  |  ");

  const cursor = document.getElementById("chartCursor");
  if (cursor) {
    cursor.setAttribute("x1", x);
    cursor.setAttribute("x2", x);
  }
}


/* =====================================================
   6. STARTING THE APP
   ===================================================== */

// Fill the drop-down with the routes
const select = document.getElementById("areaSelect");
for (const area of AREAS) {
  const option = document.createElement("option");
  option.value = area.id;
  option.textContent = area.name;
  select.appendChild(option);
}

// Remember the route you picked last time
try {
  const saved = localStorage.getItem("drivedry-route");
  if (saved && AREAS.some((area) => area.id === saved)) {
    selectedAreaId = saved;
  }
} catch (error) {
  // Some private browsing modes block saving. That's fine.
}
select.value = selectedAreaId;

function chooseArea(id) {
  selectedAreaId = id;
  select.value = id;
  try {
    localStorage.setItem("drivedry-route", id);
  } catch (error) {
    // ignore
  }
  update();
}

// When you pick a route from the drop-down...
select.addEventListener("change", () => chooseArea(select.value));

// ...or tap one in the "All routes" list
document.getElementById("routeList").addEventListener("click", (event) => {
  const button = event.target.closest(".route-button");
  if (button) {
    chooseArea(button.dataset.id);
  }
});

// Refresh button
document.getElementById("refreshButton").addEventListener("click", loadData);

// Touch / mouse on the chart
const chart = document.getElementById("chart");
chart.addEventListener("pointerdown", showChartValues);
chart.addEventListener("pointermove", showChartValues);

// Timers
setInterval(tickCountdown, 1000);     // countdown ticks every second
setInterval(update, 30 * 1000);       // recalculate every 30 seconds
setInterval(loadData, 5 * MINUTE);    // get fresh NOAA data every 5 minutes

// When you come back to the app, refresh if the data is more than 2 minutes old
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastLoaded > 2 * MINUTE) {
    loadData();
  }
});

// Go!
loadData();
