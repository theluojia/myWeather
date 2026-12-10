"use strict";

const Locations = (() => {
  const STORAGE_KEY = "myWeather.location.v1";
  const regionNames = new Intl.DisplayNames(["zh-CN"], { type: "region" });
  const normalize = (name) => name.normalize("NFKD").replace(/\p{Diacritic}|['’]/gu, "").toLowerCase().trim();
  const cities = CITY_ROWS.map(([id, name, ascii, native, country, latitude, longitude, zone, aliases]) => {
    const region = regionNames.of(country);
    return {
      source: "city", id: String(id), name, latitude, longitude, zone,
      region: id === 1791247 ? region + " · 湖北" : region,
      label: name === region ? name : name + " · " + region,
      search: normalize([name, ascii, native, country, region, aliases].join(" ")),
    };
  });
  const byId = new Map(cities.map((city) => [city.id, city]));
  const defaultCity = byId.get("1791247");

  function search(query) {
    const terms = normalize(query).split(/\s+/);
    return cities.filter((city) => terms.every((term) => city.search.includes(term)));
  }

  function nearestCity(latitude, longitude) {
    const rad = Math.PI / 180;
    const cosLatitude = Math.cos(latitude * rad);
    // Compare haversines directly. The cap represents a 60 km radius.
    let best = Math.sin(60 / 6371 / 2) ** 2;
    let nearest;
    for (const city of cities) {
      const distance = Math.sin((city.latitude - latitude) * rad / 2) ** 2
        + cosLatitude * Math.cos(city.latitude * rad) * Math.sin((city.longitude - longitude) * rad / 2) ** 2;
      if (distance >= best) continue;
      best = distance;
      nearest = city;
    }
    return nearest;
  }

  function validPosition(latitude, longitude) {
    return Number.isFinite(latitude) && Math.abs(latitude) <= 90
      && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
  }

  function fromPosition(latitude, longitude, savedZone) {
    if (!validPosition(latitude, longitude)) return null;
    const nearby = nearestCity(latitude, longitude);
    const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zone = savedZone ?? nearby?.zone ?? deviceZone ?? "UTC";
    // Validate the stored zone before using it to calculate civil dates.
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return {
      source: "position", latitude, longitude, zone, cityId: nearby?.id,
      name: nearby ? nearby.name + "附近" : "当前位置",
      region: nearby ? "按定位坐标计算 · " + nearby.region : "按定位坐标计算 · 设备时区",
    };
  }

  function initial() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
      if (saved?.source === "city") return byId.get(saved.id) ?? defaultCity;
      if (saved?.source === "position" && typeof saved.zone === "string") {
        return fromPosition(saved.latitude, saved.longitude, saved.zone) ?? defaultCity;
      }
    } catch {
      // A disabled storage area or invalid saved choice leaves the default available.
    }
    return defaultCity;
  }

  function save(place) {
    const value = place.source === "city"
      ? { source: "city", id: place.id }
      : { source: "position", latitude: place.latitude, longitude: place.longitude, zone: place.zone };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  return { byId, fromPosition, initial, save, search };
})();
