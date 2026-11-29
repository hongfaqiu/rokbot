const __rokbotOrigRequire = require;
function __rokbotOptionalRequire(id) {
  try {
    return __rokbotOrigRequire(id);
  } catch (err) {
    if (err && err.code === 'MODULE_NOT_FOUND') {
      if (id === 'piscina') {
        const __p2 = __rokbotOrigRequire('node:path');
        const __fs2 = __rokbotOrigRequire('node:fs');
        for (const candidate of [
          __p2.join(__dirname, '..', 'original', 'node_modules', 'piscina'),
          __p2.join(__dirname, 'node_modules', 'piscina'),
        ]) {
          if (__fs2.existsSync(candidate)) return __rokbotOrigRequire(candidate);
        }
        return class StubPiscina { run() { throw new Error('piscina unavailable'); } };
      }
      if (id === 'tree-sitter') {
        return class StubTreeSitter {
          setLanguage() {}
          parse() { throw Object.assign(new Error('tree-sitter unavailable'), { code: 'CURSOR_TREE_SITTER_STUBBED' }); }
        };
      }
      if (id === 'tree-sitter-bash') {
        return { __rokbotStubbed: true };
      }
    }
    throw err;
  }
}
