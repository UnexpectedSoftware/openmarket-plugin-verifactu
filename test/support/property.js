'use strict';

const fc = require('fast-check');
const {randomInt} = require('node:crypto');

/**
 * `node:test` runs a test once. It has no retry option, and a second attempt would
 * draw a new seed and could hide a counterexample. `FC_SEED` replays a run.
 * `FC_NUM_RUNS` deepens it. Pull requests use 100 runs.
 */

/**
 * @param {string} name
 * @param {number} fallback
 * @returns {number}
 */
function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`verifactu: ${name} must be a non-negative integer`);
  return Number(raw);
}

const numRuns = envInt('FC_NUM_RUNS', 100);
const seed = envInt('FC_SEED', randomInt(0, 0x80000000));

let logged = false;

function logSeed() {
  if (!logged) {
    console.log(`fast-check seed=${seed} runs=${numRuns}`);
    logged = true;
  }
}

/**
 * @param {any} property
 */
function check(property) {
  logSeed();
  fc.assert(property, {
    seed,
    numRuns,
    includeErrorInReport: true,
  });
}

module.exports = {
  fc,
  seed,
  numRuns,
  logSeed,
  check,
};
