"use strict";

const Solar = (() => {
  const MINUTE = 60_000;
  const DAY = 86_400_000;
  const RAD = Math.PI / 180;
  const HORIZON = Math.cos(90.833 * RAD);
  const formatters = new Map();

  function offsetAt(time, zone) {
    if (!formatters.has(zone)) {
      formatters.set(zone, new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        timeZoneName: "longOffset",
      }));
    }
    const label = formatters.get(zone).formatToParts(time).find((part) => part.type === "timeZoneName").value;
    const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(label);
    if (!match) return 0;
    const [, sign, hours, minutes, seconds = "0"] = match;
    const offset = Number(hours) * 60 + Number(minutes) + Number(seconds) / 60;
    return sign === "-" ? -offset : offset;
  }

  function localTime(time, zone) {
    return time + offsetAt(time, zone) * MINUTE;
  }

  function localDay(time, zone) {
    return Math.floor(localTime(time, zone) / DAY) * DAY;
  }

  function dayStart(day, zone) {
    const offsets = [offsetAt(day - 1.5 * DAY, zone), offsetAt(day + 1.5 * DAY, zone)];
    const candidates = offsets.map((offset) => day - offset * MINUTE).sort((a, b) => a - b);
    // Choose the first midnight if clocks repeat it. A forward clock change can skip it.
    return candidates.find((instant) => localTime(instant, zone) === day)
      ?? candidates.find((instant) => localTime(instant, zone) > day);
  }

  // Solar declination and equation of time, following NOAA's Meeus-based calculation.
  function solarParameters(time) {
    const julianDay = time / DAY + 2440587.5;
    const century = (julianDay - 2451545) / 36525;
    const meanLongitude = ((280.46646 + century * (36000.76983 + 0.0003032 * century)) % 360) * RAD;
    const meanAnomaly = (357.52911 + century * (35999.05029 - 0.0001537 * century)) * RAD;
    const eccentricity = 0.016708634 - century * (0.000042037 + 0.0000001267 * century);
    const center = Math.sin(meanAnomaly) * (1.914602 - century * (0.004817 + 0.000014 * century))
      + Math.sin(2 * meanAnomaly) * (0.019993 - 0.000101 * century)
      + Math.sin(3 * meanAnomaly) * 0.000289;

    const omega = (125.04 - 1934.136 * century) * RAD;
    const longitude = meanLongitude + (center - 0.00569 - 0.00478 * Math.sin(omega)) * RAD;
    const obliquity = (23 + (26 + (21.448 - century * (46.815 + century * (0.00059 - century * 0.001813))) / 60) / 60
      + 0.00256 * Math.cos(omega)) * RAD;
    const declination = Math.asin(Math.sin(obliquity) * Math.sin(longitude));
    const y = Math.tan(obliquity / 2) ** 2;
    const equation = y * Math.sin(2 * meanLongitude) - 2 * eccentricity * Math.sin(meanAnomaly)
      + 4 * eccentricity * y * Math.sin(meanAnomaly) * Math.cos(2 * meanLongitude)
      - 0.5 * y ** 2 * Math.sin(4 * meanLongitude)
      - 1.25 * eccentricity ** 2 * Math.sin(2 * meanAnomaly);
    return { declination, equationMinutes: 4 * equation / RAD };
  }

  function horizonCrossing(low, high, isDaylight, wasDaylight) {
    while (high - low > 250) {
      const mid = (low + high) / 2;
      if (isDaylight(mid) === wasDaylight) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  }

  function eventsAlongDay(start, end, longitude) {
    const checkpoints = [end];
    for (let t = start + 30 * MINUTE; t < end; t += 30 * MINUTE) checkpoints.push(t);
    // Include solar noon and midnight so a short stretch of light or darkness near
    // the polar circles can still be found between the regular samples.
    const base = Math.floor(start / DAY) * DAY - 4 * longitude * MINUTE;
    for (let t = base - DAY / 2; t <= end + DAY / 2; t += DAY / 2) {
      let transit = t;
      for (let pass = 0; pass < 2; pass += 1) {
        transit = t - solarParameters(transit).equationMinutes * MINUTE;
      }
      if (transit > start && transit < end) checkpoints.push(transit);
    }
    return checkpoints.sort((a, b) => a - b);
  }

  function dayEvents(day, { latitude, longitude, zone }) {
    const start = dayStart(day, zone);
    const end = dayStart(day + DAY, zone);
    if (start >= end) return { day, rise: null, set: null, length: null };

    const latitudeRad = latitude * RAD;
    const north = Math.sin(latitudeRad);
    const equator = Math.cos(latitudeRad);
    const isDaylight = (time) => {
      const { declination, equationMinutes } = solarParameters(time);
      const solarMinutes = (time % DAY) / MINUTE + equationMinutes + 4 * longitude;
      const hourAngle = (solarMinutes / 4 - 180) * RAD;
      return north * Math.sin(declination) + equator * Math.cos(declination) * Math.cos(hourAngle) >= HORIZON;
    };

    let rise = null;
    let set = null;
    let elapsed = 0;
    let previous = start;
    let sunUp = isDaylight(start);
    let since = sunUp ? start : null;
    for (const time of eventsAlongDay(start, end, longitude)) {
      const nowUp = isDaylight(time);
      if (nowUp !== sunUp) {
        const crossing = horizonCrossing(previous, time, isDaylight, sunUp);
        const localMinutes = (localTime(crossing, zone) - day) / MINUTE;
        if (sunUp) {
          if (crossing < end) set ??= localMinutes;
          elapsed += crossing - since;
          since = null;
        } else {
          if (crossing < end) rise ??= localMinutes;
          since = crossing;
        }
      }
      previous = time;
      sunUp = nowUp;
    }
    if (since !== null) elapsed += end - since;
    return { day, rise, set, length: elapsed / MINUTE };
  }

  return { DAY, MINUTE, offsetAt, dayStart, localDay, dayEvents };
})();
