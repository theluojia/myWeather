"use strict";

const { DAY, MINUTE } = Solar;
const SOLAR_DAYS_BEHIND = 10;
const SOLAR_DAYS_AHEAD = 120;
const fullDateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "UTC", year: "numeric", month: "long", day: "numeric",
});
const weekdayFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "UTC", weekday: "long" });
const isoDate = (day) => new Date(day).toISOString().slice(0, 10);
const fullDate = (day) => fullDateFormat.format(day);
const shortDate = (day) => {
  const date = new Date(day);
  return (date.getUTCMonth() + 1) + "月" + date.getUTCDate() + "日";
};
const pad = (number) => String(number).padStart(2, "0");
const clockTime = (minutes) => {
  if (minutes === null) return "—";
  const rounded = Math.round(minutes);
  return pad(Math.floor(rounded / 60)) + ":" + pad(rounded % 60);
};
const durationParts = (minutes) => {
  const rounded = Math.round(minutes);
  return [Math.floor(rounded / 60), rounded % 60];
};
const durationText = (minutes) => {
  if (minutes === null) return "—";
  const [hours, remainder] = durationParts(minutes);
  return hours + " 小时 " + remainder + " 分";
};

// Dates are calendar keys at UTC midnight. Solar converts them into local civil days.
function shiftMonths(day, amount) {
  const date = new Date(day);
  const dayOfMonth = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + amount + 1);
  date.setUTCDate(0);
  date.setUTCDate(Math.min(dayOfMonth, date.getUTCDate()));
  return date.getTime();
}

const get = (id) => document.getElementById(id);
const canvas = get("chart");
const context = canvas.getContext("2d");
const dialog = get("city-dialog");
const select = get("city-list");
const locationDialog = get("location-dialog");
const viewTabs = [get("solar-tab"), get("weather-tab")];
let place = Locations.initial();
let today = Solar.localDay(Date.now(), place.zone);
let weatherView = false;
let monthOffset = 0;
let mode = "clock";
let dates = [];
let selected = 0;
let hoverIndex = null;
let todayIndex = -1;
let plot;
let refreshTimer;
let locateRequest = 0;

function timeLabel(element, day, includeWeekday = false) {
  element.dateTime = isoDate(day);
  element.textContent = fullDate(day) + (includeWeekday ? " · " + weekdayFormat.format(day) : "");
}

function offsetLabel(now, zone) {
  const offset = Math.round(Solar.offsetAt(now, zone));
  if (offset === 0) return "UTC";
  const [hours, minutes] = durationParts(Math.abs(offset));
  return "UTC" + (offset < 0 ? "−" : "+") + hours + (minutes ? ":" + pad(minutes) : "");
}

function renderPlace() {
  renderViewTitle();
  get("hero-region").textContent = place.region;
  get("hero").classList.toggle("wuhan", (place.id ?? place.cityId) === "1791247");
  get("zone-name").textContent = place.zone === "Asia/Shanghai" ? "北京时间" : "当地时间";
  get("zone-offset").textContent = offsetLabel(Date.now(), place.zone);
  setChartLabel();
}

function renderViewTitle() {
  const title = place.name + (weatherView ? "天气" : "日出日落");
  document.title = title + " · 日照日历";
  get("page-title").textContent = title;
}

function renderView() {
  weatherView = window.location.hash === "#weather";
  for (const [index, tab] of viewTabs.entries()) {
    const active = index === Number(weatherView);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    get(tab.getAttribute("aria-controls")).hidden = !active;
  }
  get("solar-nav").hidden = weatherView;
  get("solar-footer").hidden = weatherView;
  renderViewTitle();
  if (!weatherView) {
    drawChart();
    positionTable();
  }
}

function activateView(tab) {
  if (window.location.hash !== tab.hash) window.history.pushState(null, "", tab.hash);
  renderView();
}

function relativeTime(current, past, earlier, later, missing) {
  if (current === null) return missing;
  if (past === null) return "";
  const seconds = Math.round((current - past) * 60);
  if (seconds === 0) return "和昨天一样";
  const magnitude = Math.abs(seconds);
  const wholeMinutes = Math.floor(magnitude / 60);
  const remainder = magnitude % 60;
  const text = [
    wholeMinutes ? wholeMinutes + " 分" : "",
    remainder ? remainder + " 秒" : "",
  ].filter(Boolean).join(" ");
  return "比昨天" + (seconds < 0 ? earlier : later) + " " + text;
}

function renderToday() {
  const current = Solar.dayEvents(today, place);
  const previous = Solar.dayEvents(today - DAY, place);
  timeLabel(get("today-date"), today, true);
  get("today-rise").textContent = clockTime(current.rise);
  get("today-set").textContent = clockTime(current.set);
  if (current.length === null) {
    get("today-length").textContent = "—";
  } else {
    const [hours, minutes] = durationParts(current.length);
    get("today-length").innerHTML = hours + "<small>小时</small>" + minutes + "<small>分</small>";
  }
  get("rise-change").textContent = relativeTime(current.rise, previous.rise, "早", "晚", "当天无日出");
  get("set-change").textContent = relativeTime(current.set, previous.set, "早", "晚", "当天无日落");
  get("length-change").textContent = relativeTime(current.length, previous.length, "短", "长", "");
}

function renderTable() {
  const rows = document.createDocumentFragment();
  for (const entry of dates) {
    const row = document.createElement("tr");
    const dateCell = document.createElement("th");
    const time = document.createElement("time");
    dateCell.scope = "row";
    time.dateTime = isoDate(entry.day);
    time.textContent = shortDate(entry.day) + " · " + weekdayFormat.format(entry.day);
    dateCell.append(time);
    if (entry.day === today) {
      row.setAttribute("aria-current", "date");
      const badge = document.createElement("span");
      badge.className = "table-today";
      badge.textContent = "今天";
      dateCell.append(badge);
    }
    row.append(dateCell);
    for (const value of [clockTime(entry.rise), clockTime(entry.set), durationText(entry.length)]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    rows.append(row);
  }
  get("daily-rows").replaceChildren(rows);
  get("day-count").textContent = dates.length + " 天";
  positionTable();
}

function positionTable() {
  const row = get("daily-rows").children[selected];
  if (weatherView || !get("daily").open || !row) return;
  const region = row.closest(".table-scroll");
  const header = region.querySelector("thead");
  region.scrollTop += row.getBoundingClientRect().top - region.getBoundingClientRect().top - header.offsetHeight;
}

function renderRange() {
  const anchor = shiftMonths(today, monthOffset);
  const start = anchor - SOLAR_DAYS_BEHIND * DAY;
  const end = anchor + SOLAR_DAYS_AHEAD * DAY;
  dates = [];
  for (let day = start; day <= end; day += DAY) dates.push(Solar.dayEvents(day, place));
  todayIndex = today >= start && today <= end ? (today - start) / DAY : -1;
  selected = (anchor - start) / DAY;
  hoverIndex = null;
  get("range").textContent = fullDate(start) + " — " + fullDate(end);
  renderTable();
  updateSelection();
}

function updateSelection(announce = false) {
  const entry = dates[hoverIndex ?? selected];
  const rise = clockTime(entry.rise);
  const set = clockTime(entry.set);
  const length = durationText(entry.length);
  timeLabel(get("selected-date"), entry.day);
  get("selected-today").hidden = entry.day !== today;
  get("selected-rise").textContent = rise;
  get("selected-set").textContent = set;
  get("selected-length").textContent = length;
  if (announce) {
    get("chart-status").textContent = fullDate(entry.day) + "，日出 " + rise
      + "，日落 " + set + "，白天 " + length;
  }
  drawChart();
}

const SERIES = { length: "#a56d13", rise: "#ad522c", set: "#6f5587" };
const CHART_FONT = '12px system-ui, "Microsoft YaHei", sans-serif';

function drawLine(x1, y1, x2, y2, color, dashed = false) {
  context.beginPath();
  context.strokeStyle = color;
  context.lineWidth = 1;
  context.setLineDash(dashed ? [4, 4] : []);
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
  context.setLineDash([]);
}

function axisScale(values, clock) {
  if (!values.length) return { min: 0, max: 1440, step: 240 };
  const low = Math.min(...values);
  const high = Math.max(...values);
  const steps = clock ? [60, 120, 180, 240, 360] : [15, 30, 45, 60, 90, 120, 180, 240, 360];
  const step = steps.find((value) => value >= (high - low) / 6) ?? 360;
  return {
    min: Math.max(0, Math.floor((low - 2) / step) * step),
    max: Math.min(clock ? 1440 : Infinity, Math.ceil((high + 2) / step) * step),
    step,
  };
}

function drawTimeAxis(scale, y, clock) {
  context.font = CHART_FONT;
  context.textBaseline = "middle";
  context.textAlign = "right";
  for (let tick = scale.min; tick <= scale.max; tick += scale.step) {
    const gridY = y(tick);
    drawLine(plot.left, gridY, plot.right, gridY, "#e9e1d7");
    context.fillStyle = "#6c6259";
    const label = clock ? clockTime(tick) : Math.floor(tick / 60) + "时" + (tick % 60 ? tick % 60 + "分" : "");
    context.fillText(label, plot.left - 8, gridY);
  }
}

function validRuns(predicate) {
  const runs = [];
  let start = null;
  dates.forEach((entry, index) => {
    if (predicate(entry)) {
      start ??= index;
    } else if (start !== null) {
      runs.push([start, index - 1]);
      start = null;
    }
  });
  if (start !== null) runs.push([start, dates.length - 1]);
  return runs;
}

function fillArea(runs, x, upperY, lowerY, fill) {
  context.fillStyle = fill;
  for (const [start, end] of runs) {
    context.beginPath();
    context.moveTo(x(start), upperY(start));
    for (let index = start + 1; index <= end; index += 1) context.lineTo(x(index), upperY(index));
    for (let index = end; index >= start; index -= 1) context.lineTo(x(index), lowerY(index));
    context.closePath();
    context.fill();
  }
}

function drawSeries(key, x, y, active) {
  const runs = validRuns((entry) => Number.isFinite(entry[key]));
  context.lineWidth = 2.5;
  context.lineJoin = "round";
  context.strokeStyle = SERIES[key];
  for (const [start, end] of runs) {
    context.beginPath();
    context.moveTo(x(start), y(dates[start][key]));
    for (let index = start + 1; index <= end; index += 1) context.lineTo(x(index), y(dates[index][key]));
    context.stroke();
  }

  const value = dates[active][key];
  if (!Number.isFinite(value)) return;
  context.beginPath();
  context.arc(x(active), y(value), 4.5, 0, 2 * Math.PI);
  context.fillStyle = SERIES[key];
  context.fill();
  context.strokeStyle = "#fffefa";
  context.lineWidth = 1.6;
  context.stroke();
}

function drawDates(bottom, x) {
  context.font = CHART_FONT;
  context.fillStyle = "#6c6259";
  context.textBaseline = "top";
  const lastIndex = dates.length - 1;
  const startLabel = shortDate(dates[0].day);
  const endLabel = shortDate(dates[lastIndex].day);
  const endLabelWidth = context.measureText(endLabel).width;
  let priorEnd = plot.left + context.measureText(startLabel).width;
  const minimumGap = plot.width > 700 ? 40 : 13;
  const labelY = bottom + 11;

  context.textAlign = "left";
  context.fillText(startLabel, plot.left, labelY);
  context.textAlign = "center";
  for (let index = 1; index < lastIndex; index += 1) {
    const date = new Date(dates[index].day);
    if (date.getUTCDate() !== 1) continue;
    const label = (date.getUTCMonth() + 1) + "月";
    const halfWidth = context.measureText(label).width / 2;
    const position = x(index);
    if (position - halfWidth - minimumGap < priorEnd) continue;
    if (position + halfWidth + minimumGap > plot.right - endLabelWidth) continue;
    context.fillText(label, position, labelY);
    priorEnd = position + halfWidth;
  }
  context.textAlign = "right";
  context.fillText(endLabel, plot.right, labelY);
}

function drawChart() {
  if (!context || !dates.length) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const pixelRatio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * pixelRatio);
  const pixelHeight = Math.round(height * pixelRatio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);

  const clock = mode === "clock";
  const left = clock ? 49 : 61;
  const right = width - 11;
  const top = 25;
  const bottom = height - 33;
  plot = { left, right, width: right - left };
  const x = (index) => left + plot.width * index / (dates.length - 1);
  const values = dates.flatMap((entry) => clock ? [entry.rise, entry.set] : [entry.length]).filter(Number.isFinite);
  const scale = axisScale(values, clock);
  const position = (value) => (value - scale.min) / (scale.max - scale.min) * (bottom - top);
  const y = clock ? (value) => top + position(value) : (value) => bottom - position(value);
  const active = hoverIndex ?? selected;

  drawTimeAxis(scale, y, clock);
  if (clock) {
    const runs = validRuns(({ rise, set }) => rise !== null && set !== null && set >= rise);
    fillArea(runs, x, (index) => y(dates[index].rise), (index) => y(dates[index].set), "#ebcb772e");
  } else {
    const gradient = context.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, "#f7e7be");
    gradient.addColorStop(1, "#fffefa04");
    const runs = validRuns((entry) => entry.length !== null);
    fillArea(runs, x, (index) => y(dates[index].length), () => bottom, gradient);
  }

  if (todayIndex >= 0) {
    const markerX = x(todayIndex);
    drawLine(markerX, top, markerX, bottom, "#b7965e", true);
    context.font = '600 12px system-ui, "Microsoft YaHei", sans-serif';
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#80540e";
    context.fillText("今天", Math.min(right - 12, Math.max(left + 12, markerX)), top - 13);
  }
  if (active !== todayIndex) drawLine(x(active), top, x(active), bottom, "#ae9c8a", true);

  if (!values.length) {
    context.font = CHART_FONT;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#6c6259";
    context.fillText(clock ? "此日期范围内无日出或日落" : "此日期范围内无数据", (left + right) / 2, (top + bottom) / 2);
  }
  for (const series of clock ? ["rise", "set"] : ["length"]) drawSeries(series, x, y, active);
  drawDates(bottom, x);
}

function pointIndex(event) {
  const x = event.clientX - canvas.getBoundingClientRect().left;
  const fraction = (x - plot.left) / plot.width;
  return Math.min(dates.length - 1, Math.max(0, Math.round(fraction * (dates.length - 1))));
}

function selectPoint(index) {
  selected = index;
  hoverIndex = null;
  updateSelection(true);
}

function setChartLabel() {
  const name = mode === "clock" ? "日出与日落时刻趋势图" : "白天时长趋势图";
  canvas.setAttribute("aria-label", place.name + name);
}

function changeMode(nextMode) {
  mode = nextMode;
  const clock = mode === "clock";
  get("duration-mode").setAttribute("aria-pressed", String(!clock));
  get("clock-mode").setAttribute("aria-pressed", String(clock));
  get("clock-legend").hidden = !clock;
  canvas.classList.toggle("clock", clock);
  setChartLabel();
  drawChart();
}

function renderCityOptions() {
  const query = get("city-search").value;
  const results = Locations.search(query);
  const options = document.createDocumentFragment();
  for (const city of results) options.append(new Option(city.label, city.id));
  select.replaceChildren(options);
  const currentId = place.id ?? place.cityId;
  const currentIndex = results.findIndex((city) => city.id === currentId);
  select.selectedIndex = currentIndex >= 0 ? currentIndex : 0;
  get("apply-city").disabled = results.length === 0;
  get("city-results").textContent = results.length ? results.length + " 个城市" : "没有找到城市";
}

function updatePlace(next, status = "") {
  locateRequest += 1;
  get("locate").disabled = false;
  place = next;
  today = Solar.localDay(Date.now(), place.zone);
  monthOffset = 0;
  renderPlace();
  renderToday();
  renderRange();
  setLocationFeedback(Locations.save(place) ? status : "已更改地点，当前浏览器无法记住此选择。");
  refreshToday();
}

function setLocationFeedback(message, showHelp = false) {
  get("location-status").textContent = message;
  get("location-feedback").hidden = !message;
  get("location-help").hidden = !showHelp;
}

function showLocationHelp(reason) {
  const restricted = reason === "context";
  const denied = reason === "denied";
  const summary = restricted
    ? "请在浏览器的新标签页中直接打开本站的 HTTPS 地址，再点「使用当前位置」。"
    : denied
      ? "本网站的位置权限尚未开启。请在浏览器中更改位置权限后重试。"
      : "暂时无法取得位置。检查设备的定位服务和浏览器的位置权限后重试。";

  get("location-help-summary").textContent = summary;
  get("location-site-steps").hidden = restricted;
  get("location-device-help").hidden = restricted;
  get("location-retry").hidden = restricted;
  setLocationFeedback(restricted ? "此页面无法请求定位。" : "未能获取位置。", true);
  if (!dialog.open && !locationDialog.open) locationDialog.showModal();
}

function requestLocation() {
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  if (!window.isSecureContext || !navigator.geolocation || policy?.allowsFeature?.("geolocation") === false) {
    showLocationHelp("context");
    return;
  }

  const request = ++locateRequest;
  get("locate").disabled = true;
  setLocationFeedback("正在请求位置。如果浏览器询问，请选择「允许」。");
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== locateRequest) return;
    const next = Locations.fromPosition(coords.latitude, coords.longitude);
    if (!next) {
      get("locate").disabled = false;
      showLocationHelp("unavailable");
      return;
    }
    updatePlace(next, next.cityId ? "已保存当前位置，将按定位坐标计算。" : "已保存当前位置，时区采用设备设置。");
  }, (error) => {
    if (request !== locateRequest) return;
    get("locate").disabled = false;
    showLocationHelp(error.code === 1 ? "denied" : "unavailable");
  }, { timeout: 12_000, maximumAge: 0 });
}

function openCityDialog() {
  get("city-search").value = "";
  renderCityOptions();
  dialog.showModal();
}

get("choose-city").addEventListener("click", openCityDialog);
get("close-city").addEventListener("click", () => dialog.close());
get("city-search").addEventListener("input", renderCityOptions);
get("city-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const city = Locations.byId.get(select.value);
  if (!city) return;
  updatePlace(city);
  dialog.close();
});
get("locate").addEventListener("click", requestLocation);
get("location-help").addEventListener("click", () => locationDialog.showModal());
get("close-location-help").addEventListener("click", () => locationDialog.close());
get("location-choose-city").addEventListener("click", () => {
  locationDialog.close();
  openCityDialog();
});
get("location-retry").addEventListener("click", () => {
  locationDialog.close();
  requestLocation();
});

get("weather-retry").addEventListener("click", () => Weather.show(place, today, true));
get("back").addEventListener("click", () => { monthOffset -= 1; renderRange(); });
get("forward").addEventListener("click", () => { monthOffset += 1; renderRange(); });
get("reset").addEventListener("click", () => { monthOffset = 0; renderRange(); });
get("duration-mode").addEventListener("click", () => changeMode("length"));
get("clock-mode").addEventListener("click", () => changeMode("clock"));
for (const tab of viewTabs) {
  tab.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    activateView(tab);
  });
  tab.addEventListener("keydown", (event) => {
    const target = { ArrowLeft: viewTabs[1 - viewTabs.indexOf(tab)], ArrowRight: viewTabs[1 - viewTabs.indexOf(tab)],
      Home: viewTabs[0], End: viewTabs[1], " ": tab }[event.key];
    if (!target) return;
    event.preventDefault();
    activateView(target);
    target.focus();
  });
}
window.addEventListener("hashchange", renderView);

get("daily-link").addEventListener("click", () => { get("daily").open = true; });
get("daily").addEventListener("toggle", positionTable);

canvas.addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch" || !plot) return;
  const index = pointIndex(event);
  if (index === hoverIndex) return;
  hoverIndex = index;
  updateSelection();
});
canvas.addEventListener("pointerleave", () => {
  if (hoverIndex === null) return;
  hoverIndex = null;
  updateSelection();
});
canvas.addEventListener("pointerup", (event) => {
  if (plot && event.button === 0) selectPoint(pointIndex(event));
});
canvas.addEventListener("keydown", (event) => {
  const target = {
    ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: dates.length - 1,
  }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  selectPoint(Math.min(dates.length - 1, Math.max(0, target)));
});

function refreshToday() {
  const now = Date.now();
  get("zone-offset").textContent = offsetLabel(now, place.zone);
  const date = Solar.localDay(now, place.zone);
  if (date !== today) {
    today = date;
    renderToday();
    renderRange();
  }
  Weather.show(place, today);
  window.clearTimeout(refreshTimer);
  const nextMidnight = Solar.dayStart(today + DAY, place.zone);
  refreshTimer = window.setTimeout(refreshToday, Math.min(nextMidnight - now + 50, 60 * MINUTE));
}

renderView();
renderPlace();
renderToday();
renderRange();
refreshToday();
new ResizeObserver(drawChart).observe(canvas);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshToday();
});
