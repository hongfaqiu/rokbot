let __sandEvalLib;
const __libraryPath = require('node:path');
const __libraryFs = require('node:fs');
function __sandEvalLibPath() {
  const isReliable = __libraryPath.basename(__filename) === 'host-library-reliable.cjs';
  const reliablePath = __libraryPath.join(__dirname, 'sand-eval-library-reliable.cjs');
  const basePath = __libraryPath.join(__dirname, 'sand-eval-library.cjs');
  return isReliable && __libraryFs.existsSync(reliablePath) ? reliablePath : basePath;
}
let __sharedCanonicalOverlay;
