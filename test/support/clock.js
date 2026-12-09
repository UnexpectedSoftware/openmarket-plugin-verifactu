'use strict';

/**
 * A clock built from a generated instant. Property generators use this and do not
 * read the system clock. The sync subscriber reads the timestamp on the invoice event.
 * @typedef {object} Instant
 * @property {number} year
 * @property {number} month month of the year, 1–12
 * @property {number} day
 * @property {number} hour
 * @property {number} minute
 * @property {number} second
 * @property {number} offsetMinutes minutes east of UTC; west is negative
 */

/**
 * @param {number} year
 * @returns {boolean}
 */
function isLeap(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * @param {number} year
 * @param {number} month
 * @returns {number}
 */
function daysInMonth(year, month) {
  if (month === 2) return isLeap(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
  return String(value).padStart(2, '0');
}

/**
 * @param {Instant} instant
 * @returns {string} `YYYY-MM-DD`
 */
function formatIssueDate(instant) {
  return `${String(instant.year).padStart(4, '0')}-${pad(instant.month)}-${pad(instant.day)}`;
}

/**
 * @param {number} minutes
 * @returns {string} `±HH:MM`
 */
function formatOffset(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * @param {Instant} instant
 * @param {number} seconds zero or more
 * @returns {Instant}
 */
function addSeconds(instant, seconds) {
  let second = instant.second + seconds;
  let minute = instant.minute + Math.floor(second / 60);
  second %= 60;
  let hour = instant.hour + Math.floor(minute / 60);
  minute %= 60;
  let day = instant.day + Math.floor(hour / 24);
  hour %= 24;
  let month = instant.month;
  let year = instant.year;
  while (day > daysInMonth(year, month)) {
    day -= daysInMonth(year, month);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    offsetMinutes: instant.offsetMinutes,
  };
}

/**
 * @param {Instant} instant
 */
function fakeClock(instant) {
  return {
    /** @returns {string} `YYYY-MM-DD` */
    issueDate() {
      return formatIssueDate(instant);
    },
    /** @returns {string} `YYYY-MM-DDTHH:MM:SS±HH:MM` */
    timestamp() {
      return `${formatIssueDate(instant)}T${pad(instant.hour)}:${pad(instant.minute)}:${pad(instant.second)}${formatOffset(instant.offsetMinutes)}`;
    },
    /**
     * @param {number} seconds
     */
    plusSeconds(seconds) {
      return fakeClock(addSeconds(instant, seconds));
    },
  };
}

const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-])(\d{2}):(\d{2})$/;

/**
 * @param {string} value
 * @returns {Instant}
 */
function parseTimestamp(value) {
  const match = TIMESTAMP.exec(value);
  if (!match) throw new Error(`verifactu: clock cannot read ${value}`);
  const sign = match[7] === '-' ? -1 : 1;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6]),
    offsetMinutes: sign * (Number(match[8]) * 60 + Number(match[9])),
  };
}

module.exports = {
  daysInMonth,
  fakeClock,
  parseTimestamp,
};
