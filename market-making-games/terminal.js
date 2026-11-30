// Browser terminal for games 2-5. Each game is its own C++ command-line program
// compiled with Emscripten (games/vN.js + games/vN.wasm). The program runs
// unchanged: its stdout comes here line by line, and when it wants a line of
// input it awaits Module.readLine(), which resolves when the player presses Enter.
(function () {
  "use strict";

  const GAMES = {
    v2: {
      bin: "cards_play",
      title: "Card-sum market",
      subtitle: "Make a market on the sum of 10 face-down cards from a 26-card deck (1–13, two of each). One card is turned up after every round.",
      rules: [
        "Type <code>bid bid_size ask ask_size</code>, for example <code>66 2 74 2</code>. Size 0 means you don't quote that side.",
        "Before anything is revealed the sum is worth 70. Each revealed card changes that, and the cards are drawn without replacement.",
        "Some traders have peeked at cards. If a full fill could take you past ±10, the whole quote is cancelled and fined 10.",
      ],
      options: [
        { type: "number", id: "seed", label: "Seed (blank = random)", arg: "--seed" },
        { type: "check", id: "hints", label: "Show hints", arg: "--hints" },
      ],
      quick: [["h", "toggle hints"], ["q", "quit"]],
    },
    v3: {
      bin: "etf_play",
      title: "ETF order book",
      subtitle: "Make markets in an ETF worth 2×A + B + C, on an order book, against a rival market maker. The market moves once more before anyone trades with you.",
      rules: [
        "Commands: <code>b price qty</code> to buy, <code>s price qty</code> to sell, <code>c id</code> to cancel one order, <code>ca</code> to cancel all, <code>r half size</code> to cancel all and quote fair ± half. Send an empty line when you're done for the tick.",
        "Orders rest until filled or cancelled, and can fill in pieces. Best price trades first, then the oldest order.",
        "Arbitrageurs take any order left on the wrong side of fair. Each unit still held at the end costs 5.",
      ],
      options: [
        { type: "number", id: "seed", label: "Seed (blank = random)", arg: "--seed" },
      ],
      quick: [["", "done for this tick"], ["ca", "cancel all"], ["x", "quit"]],
    },
    v4: {
      bin: "mm_play",
      title: "Expiry digital",
      subtitle: "A binary contract on a random walk: S starts at 8 and moves ±1 twelve times. The contract pays 100 if the final S is at least 8, and 0 otherwise.",
      rules: [
        "Type <code>bid ask</code>, for example <code>45 55</code>. Use <code>-</code> to skip a side.",
        "You quote first. Then S moves, and three traders arrive who already see the new S.",
        "Position limit ±8. Anything still held settles at 0 or 100.",
      ],
      options: [
        { type: "number", id: "seed", label: "Seed (blank = random)", arg: "--seed" },
      ],
      quick: [["q", "quit"]],
    },
    v5: {
      bin: "mm5_play",
      title: "Fermi range market",
      subtitle: "Make a market on a quantity you can only estimate. The only counterparty knows the true value. Your maximum width shrinks every round.",
      rules: [
        "Type <code>bid ask</code> (size 1 each) or <code>bid ask bid_size ask_size</code>.",
        "If the value is above your ask the bot buys; below your bid it sells; otherwise it declines. 20% of its trades are flipped to mislead you, but declines are always honest.",
        "Fills against the honest bot always cost you. The score measures how cheaply you found the value.",
      ],
      options: [
        { type: "select", id: "q", label: "Question", arg: "--q", choices: [
          ["1", "Area of Greenland"], ["2", "Lake Superior's area"], ["3", "Length of the Mississippi"] ] },
        { type: "number", id: "seed", label: "Seed (blank = random)", arg: "--seed" },
        { type: "check", id: "coach", label: "Coach mode", arg: "--coach" },
      ],
      quick: [],
    },
  };

  const $ = (id) => document.getElementById(id);
  const out = $("out"), input = $("in"), send = $("send"), status = $("status");
  const key = new URLSearchParams(location.search).get("g");
  const game = GAMES[key];

  if (!game) {
    $("title").textContent = "Game not found";
    $("subtitle").innerHTML = 'Pick one from <a href="./">all games</a>.';
    $("controls").hidden = true;
    return;
  }

  document.title = game.title + " — Market-Making Games";
  $("title").textContent = game.title;
  $("subtitle").textContent = game.subtitle;
  $("rules").innerHTML = game.rules.map((r) => "<li>" + r + "</li>").join("");

  // Options -> form fields.
  const opts = $("options");
  for (const o of game.options) {
    if (o.type === "check") {
      const l = document.createElement("label");
      l.className = "check";
      l.innerHTML = '<input type="checkbox" id="opt-' + o.id + '"> ' + o.label;
      opts.appendChild(l);
    } else {
      const l = document.createElement("label");
      l.className = "field";
      l.textContent = o.label;
      let el;
      if (o.type === "select") {
        el = document.createElement("select");
        for (const [v, t] of o.choices) el.add(new Option(t, v));
      } else {
        el = document.createElement("input");
        el.type = "number"; el.min = "0"; el.step = "1"; el.inputMode = "numeric";
      }
      el.id = "opt-" + o.id;
      l.appendChild(el);
      opts.appendChild(l);
    }
  }
  const seedParam = new URLSearchParams(location.search).get("seed");
  if (seedParam && $("opt-seed")) $("opt-seed").value = seedParam;

  function buildArgs() {
    const args = [];
    for (const o of game.options) {
      const el = $("opt-" + o.id);
      if (o.type === "check") { if (el.checked) args.push(o.arg); }
      else if (el.value.trim() !== "") args.push(o.arg, el.value.trim());
    }
    return args;
  }

  // Quick-command buttons.
  for (const [cmd, label] of game.quick) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = cmd === "" ? "⏎ " + label : cmd + " · " + label;
    b.addEventListener("click", () => submit(cmd));
    $("quick").appendChild(b);
  }

  // ---- Terminal output ----------------------------------------------------
  function write(text, cls) {
    if (cls) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      out.appendChild(span);
    } else {
      out.appendChild(document.createTextNode(text));
    }
    out.scrollTop = out.scrollHeight;
  }

  // ---- Running a game -----------------------------------------------------
  let generation = 0;     // ignore output from a game that was replaced
  let pending = null;     // resolver for the line the game is waiting on
  let loader = null;      // promise for games/<key>.js

  function loadScript() {
    if (!loader) {
      loader = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "games/" + key + ".js";
        s.onload = () => resolve(window.createGame);
        s.onerror = () => reject(new Error("could not load the game"));
        document.head.appendChild(s);
      });
    }
    return loader;
  }

  function setWaiting(on) {
    input.disabled = !on;
    send.disabled = !on;
    input.placeholder = on ? "Type here and press Enter" : "Start a game first";
    if (on) input.focus({ preventScroll: true });
  }

  function submit(text) {
    if (!pending) return;
    const resolve = pending;
    pending = null;
    write(text + "\n", "in");
    input.value = "";
    setWaiting(false);
    resolve(text);
  }

  async function start(ev) {
    if (ev) ev.preventDefault();
    // End any game in progress: hand it end-of-input so it prints its report and exits.
    const gen = ++generation;
    if (pending) { const r = pending; pending = null; r(null); }
    out.textContent = "";
    status.textContent = "Loading the game engine…";
    setWaiting(false);

    let create;
    try { create = await loadScript(); }
    catch (e) { status.textContent = "Couldn't load the game. Check your connection and reload."; return; }

    const args = buildArgs();
    const mod = await create({
      locateFile: (p) => "games/" + p,
      print: (s) => {
        if (gen !== generation) return;
        if (s.endsWith("\x1f")) write(s.slice(0, -1));   // prompt: keep the cursor on this line
        else write(s + "\n");
      },
      printErr: (s) => { if (gen === generation) write(s + "\n", "err"); },
      readLine: () => new Promise((resolve) => {
        if (gen !== generation) { resolve(null); return; }
        pending = resolve;
        status.textContent = "Your move.";
        setWaiting(true);
      }),
    });
    if (gen !== generation) return;
    status.textContent = "";
    write("$ " + game.bin + (args.length ? " " + args.join(" ") : "") + "\n", "sys");
    let ended;
    try { await window.runGame(mod, game.bin, args); ended = "game over"; }
    catch (e) { ended = "the game stopped with an error"; console.error(e); }
    if (gen !== generation) return;
    pending = null;
    setWaiting(false);
    write("\n— " + ended + " —\n", "sys");
    status.textContent = "Change the options or press New game to play again.";
  }

  $("controls").addEventListener("submit", start);
  $("in-form").addEventListener("submit", (e) => { e.preventDefault(); submit(input.value); });
  start();
})();
