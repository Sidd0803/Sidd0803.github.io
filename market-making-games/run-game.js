// Runs a compiled game's main(argc, argv) and returns a promise that settles
// when main returns. Shared by the browser terminal and the Node smoke test.
(function (root) {
  "use strict";
  function runGame(mod, program, args) {
    const strs = [program].concat(args).map((a) => mod.stringToNewUTF8(String(a)));
    const argv = mod._malloc(4 * (strs.length + 1));
    strs.forEach((p, i) => { mod.HEAPU32[(argv >> 2) + i] = p; });
    mod.HEAPU32[(argv >> 2) + strs.length] = 0;
    return Promise.resolve(
      mod.ccall("main", "number", ["number", "number"], [strs.length, argv], { async: true })
    ).catch((e) => {
      // exit(n) inside the program surfaces as an ExitStatus "error".
      if (e && e.name === "ExitStatus") return e.status;
      throw e;
    });
  }
  if (typeof module !== "undefined" && module.exports) module.exports = runGame;
  else root.runGame = runGame;
})(this);
