import { globSync } from 'glob15';

export { globSync, Glob, hasMagic, escape, unescape } from 'glob15';

function glob(pattern, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }
  const promise = Promise.resolve().then(() => globSync(pattern, options));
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
  return globSync(pattern, options);
};
glob.globSync = globSync;

export default glob;
