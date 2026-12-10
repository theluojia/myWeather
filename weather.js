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
      forecast_days: "1",
    });
    const dayKey = date.toISOString().slice(0, 10);
    return { key: params.toString() + "&day=" + dayKey, dayKey,
      month: date.getUTCMonth(), climate: city ? CLIMATE_NORMALS[city.id] : null, url: ENDPOINT + "?" + params };
  }

  function feedback(message, canRetry = false) {
    node("status").textContent = message;
    node("feedback").hidden = !message;
    node("retry").hidden = !canRetry;
  }

  function readForecast(data, dayKey) {
    const daily = data.daily;
    const index = daily?.time?.indexOf(dayKey) ?? -1;
    const current = data.current?.temperature_2m;
    const high = daily?.temperature_2m_max?.[index];
    const low = daily?.temperature_2m_min?.[index];
    if (![current, high, low].every(Number.isFinite) || high < low) throw new Error("Weather data unavailable");
    return { current, high, low, condition: LABELS[daily.weather_code?.[index]] ?? "" };
  }

  function comparisonValue(element, actual, normal, climate, metric) {
    const comparable = Number.isFinite(normal);
    element.parentElement.hidden = !comparable;
    if (!comparable) return;

    const difference = Math.round((actual - normal) * 10) / 10;
    const label = difference === 0
      ? "与常年持平"
      : "较常年" + (difference > 0 ? "高 " : "低 ") + numberFormat.format(Math.abs(difference)) + " °C";
    const baseline = climate.period + " 年同月平均" + metric + "温 " + temperature(normal);
    element.textContent = label;
    element.href = CLIMATE_SOURCES[climate.source];
    element.title = baseline;
    element.setAttribute("aria-label", "今日" + metric + "温" + label + "，" + baseline + "，查看数据来源");
  }

  function renderForecast(forecast, climate, month) {
    node("condition").textContent = forecast.condition;
    node("condition").hidden = !forecast.condition;
    node("current").textContent = temperature(forecast.current);
    node("high").textContent = temperature(forecast.high);
    node("low").textContent = temperature(forecast.low);
    comparisonValue(node("high-diff"), forecast.high, climate?.high[month], climate, "最高");
    comparisonValue(node("low-diff"), forecast.low, climate?.low[month], climate, "最低");
    node("reading").hidden = false;
  }

  async function show(place, day, force = false) {
    const query = makeRequest(place, day);
    const cached = cache.get(query.key);
    const now = Date.now();
    if (active?.key === query.key) return;
    active?.controller.abort();
    active = null;

    if (cached) renderForecast(cached.data, query.climate, query.month);
    if (!force && cached && now - cached.time < CACHE_AGE) {
      feedback("");
      return;
    }
    if (!cached) {
      node("condition").hidden = true;
      node("reading").hidden = true;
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
      const forecast = readForecast(await response.json(), query.dayKey);
      if (active !== request) return;
      lastFailure = null;
      cache.set(query.key, { data: forecast, time: Date.now() });
      if (cache.size > 12) cache.delete(cache.keys().next().value);
      renderForecast(forecast, query.climate, query.month);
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
