"use strict";

const Weather = (() => {
  const CACHE_AGE = 30 * Solar.MINUTE;
  const FAILURE_RETRY = 5 * Solar.MINUTE;
  const ENDPOINT = "https://api.open-meteo.com/v1/forecast";
  const LABELS = {
    0: "晴", 1: "晴间多云", 2: "多云", 3: "阴",
    45: "雾", 48: "雾凇", 51: "小毛毛雨", 53: "毛毛雨", 55: "强毛毛雨",
    56: "轻冻毛毛雨", 57: "强冻毛毛雨", 61: "小雨", 63: "中雨", 65: "大雨",
    66: "小冻雨", 67: "强冻雨", 71: "小雪", 73: "中雪", 75: "大雪", 77: "雪粒",
    80: "小阵雨", 81: "中阵雨", 82: "强阵雨", 85: "小阵雪", 86: "强阵雪",
    95: "雷阵雨", 96: "雷雨伴冰雹", 99: "强雷雨伴冰雹",
  };
  const DAYS_BEHIND = 10;
  const DAYS_AHEAD = 15;
  const CARD_DAYS = [
    { key: "yesterday", label: "昨日" },
    { key: "today", label: "今日" },
    { key: "tomorrow", label: "明日" },
  ];
  const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
  const temperature = (value) => numberFormat.format(value) + " °C";
  const node = (id) => document.getElementById("weather-" + id);
  const cache = new Map();
  let active;
  let lastFailure;

  function makeRequest(place, day) {
    const city = Locations.byId.get(place.id ?? place.cityId);
    const local = city ?? place;
    // Use the saved city's public coordinates or an approximate point for unlisted locations.
    const precision = city ? 4 : 1;
    const date = new Date(day);
    const params = new URLSearchParams({
      latitude: local.latitude.toFixed(precision),
      longitude: local.longitude.toFixed(precision),
      timezone: place.zone,
      current: "temperature_2m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min",
      past_days: String(DAYS_BEHIND),
      forecast_days: String(DAYS_AHEAD + 1),
    });
    const dayKey = date.toISOString().slice(0, 10);
    return { key: params.toString() + "&day=" + dayKey, day,
      climate: city ? CLIMATE_NORMALS[city.id] : null, url: ENDPOINT + "?" + params };
  }

  function feedback(message, canRetry = false) {
    node("status").textContent = message;
    node("feedback").hidden = !message;
    node("retry").hidden = !canRetry;
  }

  function readForecast(data, day) {
    const daily = data.daily;
    const days = Array.from({ length: DAYS_BEHIND + 1 + DAYS_AHEAD }, (_, slot) => {
      const offset = slot - DAYS_BEHIND;
      const date = new Date(day + offset * Solar.DAY);
      const dayKey = date.toISOString().slice(0, 10);
      const index = daily?.time?.indexOf(dayKey) ?? -1;
      const month = date.getUTCMonth();
      const card = CARD_DAYS[offset + 1];
      const key = card?.key;
      const label = card?.label ?? (month + 1) + "/" + date.getUTCDate();
      const high = daily?.temperature_2m_max?.[index];
      const low = daily?.temperature_2m_min?.[index];
      const range = Number.isFinite(high) && Number.isFinite(low) && high >= low ? { high, low } : null;
      return { key, label, month, range, condition: LABELS[daily?.weather_code?.[index]] ?? "" };
    });
    if (!days.some(({ range }) => range)) throw new Error("Weather data unavailable");
    return { current: data.current?.temperature_2m, days };
  }

  function monthlyNormal(climate, month) {
    const high = climate?.high[month];
    const low = climate?.low[month];
    return Number.isFinite(high) && Number.isFinite(low) && high >= low ? { high, low } : null;
  }

  function comparisonValue(element, actual, normal, climate, day, metric) {
    const comparable = Number.isFinite(actual) && Number.isFinite(normal);
    element.parentElement.hidden = !comparable;
    if (!comparable) return;

    const difference = Math.round((actual - normal) * 10) / 10;
    const label = difference === 0
      ? "与常年持平"
      : "较常年" + (difference > 0 ? "高 " : "低 ") + numberFormat.format(Math.abs(difference)) + " °C";
    const baseline = climate.period + " 年同月平均" + metric + "温 " + temperature(normal);
    const sign = difference > 0 ? "+" : difference < 0 ? "−" : "";
    element.textContent = sign + numberFormat.format(Math.abs(difference)) + " °C";
    element.dataset.direction = difference > 0 ? "warmer" : difference < 0 ? "cooler" : "";
    element.href = CLIMATE_SOURCES[climate.source];
    element.title = baseline;
    element.setAttribute("aria-label", day + metric + "温" + label + "，" + baseline + "，查看数据来源");
  }

  function renderDay(day, climate) {
    const { key, label, condition, range, normal } = day;
    const primary = key === "today";
    const prefix = primary ? "" : key + "-";
    if (!primary) node(key).hidden = !range;
    node(prefix + "condition").textContent = condition;
    node(prefix + "condition").hidden = !range || !condition;
    node(prefix + "high").textContent = range ? temperature(range.high) : "—";
    node(prefix + "low").textContent = range ? temperature(range.low) : "—";
    comparisonValue(node(prefix + "high-diff"), range?.high, normal?.high, climate, label, "最高");
    comparisonValue(node(prefix + "low-diff"), range?.low, normal?.low, climate, label, "最低");
  }

  function chartElement(className, label) {
    const element = document.createElement(label === undefined ? "div" : "span");
    element.className = className;
    if (label !== undefined) element.textContent = label;
    return element;
  }

  function renderChart(days) {
    const available = days.filter(({ range }) => range);
    node("chart").hidden = !available.length;
    if (!available.length) return;

    const hasNormal = available.some(({ normal }) => normal);
    node("chart-title").textContent = hasNormal ? "气温对比" : "气温趋势";
    node("normal-legend").hidden = !hasNormal;

    const ranges = available.flatMap(({ range, normal }) => normal ? [range, normal] : [range]);
    const low = Math.min(...ranges.map(({ low }) => low));
    const high = Math.max(...ranges.map(({ high }) => high));
    const roughStep = (high - low + 2) / 4;
    const step = [1, 2, 5, 10, 20, 50].find((interval) => interval >= roughStep) ?? Math.ceil(roughStep);
    const left = Math.floor((low - 1) / step) * step;
    const right = Math.ceil((high + 1) / step) * step;
    const position = (value) => (value - left) / (right - left) * 100;
    const rows = [];
    const summaries = [];

    for (const { key, label, range, normal } of available) {
      const row = chartElement("weather-range-row" + (key === "today" ? " is-today" : ""));
      const track = chartElement("weather-range-track" + (normal ? "" : " single-range"));
      for (const [name, values] of [["actual", range], ["normal", normal]]) {
        if (!values) continue;
        const band = chartElement("weather-band " + name);
        band.style.setProperty("--start", position(values.low) + "%");
        band.style.setProperty("--length", (position(values.high) - position(values.low)) + "%");
        track.append(band);
      }
      let summary = label + "气温 " + temperature(range.low) + " 至 " + temperature(range.high);
      if (normal) summary += "，常年同月 " + temperature(normal.low) + " 至 " + temperature(normal.high);
      track.title = summary;
      row.append(chartElement("", label), track);
      rows.push(row);
      summaries.push(summary);
    }

    const ticks = chartElement("weather-range-ticks");
    for (let value = left; value <= right; value += step) {
      const tick = chartElement("", value + "°");
      tick.style.left = position(value) + "%";
      ticks.append(tick);
    }
    const axis = chartElement("weather-range-axis");
    axis.append(chartElement("", ""), ticks);
    node("chart-rows").replaceChildren(axis.cloneNode(true), ...rows, axis);
    node("chart-summary").textContent = summaries.join("。");
  }

  function renderForecast(forecast, climate) {
    const days = forecast.days.map((day) => ({ ...day, normal: monthlyNormal(climate, day.month) }));
    const cardDays = days.slice(DAYS_BEHIND - 1, DAYS_BEHIND + 2);
    const [yesterday, , tomorrow] = cardDays;
    node("current").textContent = Number.isFinite(forecast.current) ? temperature(forecast.current) : "—";
    for (const day of cardDays) renderDay(day, climate);
    node("comparison-label").hidden = !cardDays.some(({ range, normal }) => range && normal);
    node("reading").hidden = false;
    node("neighbors").hidden = !yesterday.range && !tomorrow.range;
    renderChart(days);
  }

  async function show(place, day, force = false) {
    const query = makeRequest(place, day);
    const cached = cache.get(query.key);
    const now = Date.now();
    if (active?.key === query.key) return;
    active?.controller.abort();
    active = null;

    if (cached) renderForecast(cached.data, query.climate);
    if (!force && cached && now - cached.time < CACHE_AGE) {
      feedback("");
      return;
    }
    if (!cached) {
      node("condition").hidden = true;
      node("reading").hidden = true;
      node("neighbors").hidden = true;
      node("comparison-label").hidden = true;
      node("chart").hidden = true;
    }
    if (!force && lastFailure?.key === query.key && now - lastFailure.time < FAILURE_RETRY) {
      feedback(cached ? "天气更新暂不可用，显示上次数据。" : "天气暂不可用。", true);
      return;
    }
    feedback(cached ? "" : "正在获取天气…");

    const request = { key: query.key, controller: new AbortController() };
    active = request;
    const timer = window.setTimeout(() => request.controller.abort(), 10_000);
    try {
      const response = await fetch(query.url, { signal: request.controller.signal, credentials: "omit" });
      if (!response.ok) throw new Error("Weather service unavailable");
      const forecast = readForecast(await response.json(), query.day);
      if (active !== request) return;
      lastFailure = null;
      cache.set(query.key, { data: forecast, time: Date.now() });
      if (cache.size > 12) cache.delete(cache.keys().next().value);
      renderForecast(forecast, query.climate);
      feedback("");
    } catch {
      if (active !== request) return;
      lastFailure = { key: query.key, time: Date.now() };
      feedback(cached ? "天气更新暂不可用，显示上次数据。" : "天气暂不可用。", true);
    } finally {
      window.clearTimeout(timer);
      if (active === request) active = null;
    }
  }

  return { show };
})();
