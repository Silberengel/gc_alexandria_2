import { glob } from 'glob15';

export { glob, globSync, Glob, hasMagic, escape, unescape } from 'glob15';

// glob 15 has no default export. Asciidoctor imports the default and calls `.sync()`.
// `glob` itself is the real async walk; `.sync` is the real `globSync`.
export default glob;
