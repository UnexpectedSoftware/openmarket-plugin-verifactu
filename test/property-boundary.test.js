'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync, readdirSync} = require('node:fs');
const path = require('node:path');

/**
 * @param {string} dir
 * @returns {string[]}
 */
function jsFiles(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return jsFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

test('fast-check stays out of the plugin runtime', () => {
  const root = path.join(__dirname, '..');
  const sources = [...jsFiles(path.join(root, 'src')), path.join(root, 'index.js'), path.join(root, 'scripts', 'release.js')];
  for (const file of sources) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /fast-check/, path.relative(root, file));
  }
  const pkg = /** @type {{dependencies?: Record<string, string>, devDependencies: Record<string, string>}} */ (require('../package.json'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(typeof pkg.devDependencies['fast-check'], 'string');
  const reference = readFileSync(path.join(__dirname, 'support', 'aeatReference.js'), 'utf8');
  const required = [...reference.matchAll(/require\(([^)]*)\)/g)].map(match => match[1]);
  assert.deepEqual(required, ["'node:crypto'"]);
});

test('property helpers and specs do not read the system clock', () => {
  const files = [
    ...jsFiles(path.join(__dirname, 'support')),
    ...jsFiles(__dirname).filter(file => file.endsWith('.property.test.js')),
  ];
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /Date\.now/, path.relative(__dirname, file));
  }
});
