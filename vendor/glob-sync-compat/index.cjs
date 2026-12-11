const glob15 = require('glob15');

function glob(pattern, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }
  const promise = Promise.resolve().then(() => glob15.globSync(pattern, options));
  if (typeof callback === 'function') {
    promise.then(
      (matches) => callback(null, matches),
      (err) => callback(err)
    );
    return;
  }
  return promise;
}

glob.sync = function sync(pattern, options) {
  return glob15.globSync(pattern, options);
};

module.exports = Object.assign(glob, glob15, {
  sync: glob.sync,
  globSync: glob15.globSync
});
