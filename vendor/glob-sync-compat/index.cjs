const glob15 = require('glob15');

// Same package consumers get from `require('glob')` on glob 15, also callable
// like glob 8. `.sync` and `.globSync` are the real synchronous walk.
module.exports = Object.assign(glob15.glob, glob15);
