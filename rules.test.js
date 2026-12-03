// tests/rules.test.js : automated rule checks for index.html (run: npm install, then npm test)
const { JSDOM } = require("jsdom"), fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, beforeParse(w) {
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.matchMedia = w.matchMedia || (() => ({ matches: false, addEventListener() {}, addListener() {} }));
  w.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0); } });
const T = dom.window.TongitsTest;
assert(T, "window.TongitsTest hook missing");
let pass = 0, fail = 0;
const test = (name, fn) => { try { fn(); pass++; console.log("  ok  ", name); } catch (e) { fail++; console.log("  FAIL", name, "\n       ", e.message); } };
const deck = T.makeDeck(), C = (suit, rank) => deck.find((c) => c.suitIndex === suit && c.rank === rank);
const ids = (...cs) => cs.map((c) => c.id);
// Build a game and force the state a test needs. Seats: 0,1,2.
function setup({ current = 0, phase = "start", hands = {}, exposed = {}, opened = {}, config = T.RULES, stock } = {}) {
  const g = T.createGame(1, T.PLAYERS, 0, config, false, 7);
  g.isSimulation = true; g.current = current; g.phase = phase;
  for (const seat of [0, 1, 2]) {
    g.players[seat].hand = (hands[seat] || [C(3, 1 + seat)]).slice();
    g.players[seat].exposed = (exposed[seat] || []).map((m) => m.slice());
    g.players[seat].opened = opened[seat] !== undefined ? opened[seat] : !!(exposed[seat] && exposed[seat].length);
  }
  if (stock) g.deck = stock.slice();
  return g;
}
const run = (suit, a, b) => Array.from({ length: b - a + 1 }, (_, i) => C(suit, a + i));

console.log("Cards & melds");
test("points: A=1, 2-10 face, J/Q/K=10", () => { assert.strictEqual([1, 2, 10, 11, 12, 13].map((r) => T.points(C(0, r))).join(","), "1,2,10,10,10,10"); });
test("sets: 3-4 same rank valid, mixed invalid", () => {
  assert(T.isSet([C(0, 7), C(1, 7), C(2, 7)])); assert(T.isSet([C(0, 7), C(1, 7), C(2, 7), C(3, 7)]));
  assert(!T.isSet([C(0, 7), C(1, 7), C(2, 8)])); assert(!T.isSet([C(0, 7), C(1, 7)])); });
test("runs: 3 and 5+ cards valid; Ace low only; mixed suits invalid", () => {
  assert(T.isRun(run(0, 3, 5))); assert(T.isRun(run(0, 3, 9))); assert(T.isRun(run(0, 1, 3)));
  assert(!T.isRun([C(0, 12), C(0, 13), C(0, 1)]), "Q-K-A must be invalid");
  assert(!T.isRun([C(0, 3), C(1, 4), C(0, 5)])); assert(!T.isRun(run(0, 3, 4))); });
test("best melds never reuse a card, and deadwood is consistent (300 random hands)", () => {
  const rng = T.mulberry32(99);
  for (let n = 0; n < 300; n++) {
    const d = deck.slice().sort(() => rng() - 0.5), hand = d.slice(0, 12), groups = T.bestMelds(hand), used = groups.flat().map((c) => c.id);
    assert.strictEqual(new Set(used).size, used.length, "card reused");
    groups.forEach((gp) => assert(T.isValidMeld(gp), "invalid meld chosen"));
    const total = hand.reduce((a, c) => a + T.points(c), 0), melded = groups.flat().reduce((a, c) => a + T.points(c), 0);
    assert.strictEqual(T.deadwood(hand), total - melded);
  } });

console.log("Turn actions");
test("deal: dealer 13 then discards, others 12, stock 15, 1 discard", () => {
  const g = T.createGame(1, T.PLAYERS, 0, T.RULES, false, 5);
  assert.strictEqual(g.players.map((p) => p.hand.length).join(","), "12,12,12"); assert.strictEqual(g.deck.length, 15); assert.strictEqual(g.discard.length, 1); assert.strictEqual(g.current, 1); });
test("only the player whose turn it is may act", () => {
  const g = setup({ current: 1 }); assert.strictEqual(T.applyAction(g, 2, { type: "draw", from: "stock" }).ok, false); });
test("take discard ONLY if the discard itself joins a new meld", () => {
  const hand = [C(0, 7), C(1, 7), C(2, 7), C(0, 9), C(1, 11)];
  let g = setup({ current: 1, hands: { 1: hand } }); g.discard = [C(3, 13)];
  assert.strictEqual(T.applyAction(g, 1, { type: "draw", from: "discard" }).ok, false, "unrelated discard must be refused");
  g = setup({ current: 1, hands: { 1: hand } }); g.discard = [C(3, 7)];
  assert.strictEqual(T.applyAction(g, 1, { type: "draw", from: "discard" }).ok, true);
  assert(g.players[1].opened && g.players[1].exposed.flat().some((c) => c.id === C(3, 7).id), "meld with the discard must be exposed"); assert.strictEqual(g.phase, "play"); });
test("drop: a 5-card run can be laid down in one go", () => {
  const g = setup({ current: 0, phase: "play", hands: { 0: [...run(0, 3, 7), C(1, 13)] } });
  assert.strictEqual(T.applyAction(g, 0, { type: "drop", melds: [ids(...run(0, 3, 7))] }).ok, true); });
test("sapaw legality: sets (3->4 only) and runs (either end)", () => {
  const set3 = [C(0, 5), C(1, 5), C(2, 5)], r = run(0, 4, 6);
  assert(T.validSapaw(set3, C(3, 5))); assert(!T.validSapaw([...set3, C(3, 5)], C(3, 5))); assert(!T.validSapaw(set3, C(3, 6)));
  assert(T.validSapaw(r, C(0, 3))); assert(T.validSapaw(r, C(0, 7))); assert(!T.validSapaw(r, C(0, 9))); assert(!T.validSapaw(r, C(1, 7))); });
test("sapaw works on opponents' melds and blocks the victim (round mode); own meld does not", () => {
  const g = setup({ current: 1, phase: "play", hands: { 1: [C(3, 5), C(0, 9), C(1, 9)] }, exposed: { 2: [[C(0, 5), C(1, 5), C(2, 5)]], 1: [run(1, 2, 4)] } });
  assert.strictEqual(T.applyAction(g, 1, { type: "sapaw", cardId: C(3, 5).id, targetSeat: 2, meldIndex: 0 }).ok, true);
  assert.strictEqual(g.players[2].sapawBlockedRound, true);
  assert.strictEqual(T.applyAction(g, 1, { type: "sapaw", cardId: C(1, 5).id, targetSeat: 1, meldIndex: 0 }).ok, false, "5 of hearts cannot extend 2-4 of hearts"); });
test("sapawing your own meld does not block you", () => {
  const g = setup({ current: 1, phase: "play", hands: { 1: [C(1, 5), C(0, 9)] }, exposed: { 1: [run(1, 2, 4)] } });
  assert.strictEqual(T.applyAction(g, 1, { type: "sapaw", cardId: C(1, 5).id, targetSeat: 1, meldIndex: 0 }).ok, true); assert.strictEqual(g.players[1].sapawBlockedRound, false); });

console.log("Draw / Challenge / Fold");
const callerSetup = (extra = {}) => setup({ current: 0, hands: { 0: [C(3, 1)], 1: [C(3, 13)], 2: [C(2, 13)] }, exposed: { 0: [[C(0, 5), C(1, 5), C(2, 5)]], 1: [[C(0, 8), C(1, 8), C(2, 8)]], 2: [[C(0, 9), C(1, 9), C(2, 9)]] }, ...extra });
test("Draw: needs an opened player, only at the start of the turn", () => {
  let g = setup({ current: 0, hands: { 0: [C(3, 1)] }, opened: { 0: false } }); assert.strictEqual(T.applyAction(g, 0, { type: "call" }).ok, false);
  g = callerSetup({ phase: "play" }); assert.strictEqual(T.applyAction(g, 0, { type: "call" }).ok, false);
  g = callerSetup(); assert.strictEqual(T.applyAction(g, 0, { type: "call" }).ok, true); });
test("Draw blocked by an opponent's sapaw: 'round' mode stays blocked", () => {
  const g = callerSetup(); g.players[0].sapawBlockedRound = true; assert.strictEqual(T.applyAction(g, 0, { type: "call" }).ok, false); });
test("Draw blocked by sapaw: 'next-turn' mode blocks on the victim's next turn only", () => {
  const cfg = { ...T.RULES, sapawBlockDuration: "next-turn" };
  const g = setup({ current: 1, phase: "play", config: cfg, hands: { 1: [C(3, 5), C(0, 9), C(1, 12)], 2: [C(3, 2)] }, exposed: { 2: [[C(0, 5), C(1, 5), C(2, 5)]] } });
  T.applyAction(g, 1, { type: "sapaw", cardId: C(3, 5).id, targetSeat: 2, meldIndex: 0 });
  assert.strictEqual(g.players[2].sapawBlockedRound, false, "round flag must not be set in next-turn mode");
  T.applyAction(g, 1, { type: "dump", cardId: C(0, 9).id });
  assert.strictEqual(g.current, 2); assert.strictEqual(T.applyAction(g, 2, { type: "call" }).ok, false, "victim blocked at their next turn"); });
test("everyone folds -> caller wins ('Draw fold')", () => {
  const g = callerSetup(); T.applyAction(g, 0, { type: "call" });
  T.applyAction(g, 1, { type: "fold" }); T.applyAction(g, 2, { type: "fold" });
  assert(g.over); assert.strictEqual(g.winner, 0); assert.strictEqual(g.ending, "Draw fold"); });
test("an unopened player cannot challenge", () => {
  const g = callerSetup(); g.players[1].opened = false; g.players[1].exposed = []; T.applyAction(g, 0, { type: "call" });
  assert.strictEqual(T.applyAction(g, 1, { type: "challenge" }).ok, false); assert.strictEqual(T.applyAction(g, 1, { type: "fold" }).ok, true); });
test("one challenges, one folds -> the challenge resolves; lowest deadwood wins", () => {
  const g = callerSetup(); g.players[0].hand = [C(3, 13)]; g.players[1].hand = [C(3, 2)]; // caller 10, challenger 2
  T.applyAction(g, 0, { type: "call" }); T.applyAction(g, 1, { type: "challenge" }); T.applyAction(g, 2, { type: "fold" });
  assert(g.over); assert.strictEqual(g.winner, 1); assert.strictEqual(g.ending, "Draw challenge"); });
test("tie goes to the challenger by default, to the caller if tieBreak='caller'", () => {
  let g = callerSetup(); g.players[0].hand = [C(3, 13)]; g.players[1].hand = [C(1, 13)];
  T.applyAction(g, 0, { type: "call" }); T.applyAction(g, 1, { type: "challenge" }); T.applyAction(g, 2, { type: "fold" }); assert.strictEqual(g.winner, 1);
  g = callerSetup({ config: { ...T.RULES, tieBreak: "caller" } }); g.players[0].hand = [C(3, 13)]; g.players[1].hand = [C(1, 13)];
  T.applyAction(g, 0, { type: "call" }); T.applyAction(g, 1, { type: "challenge" }); T.applyAction(g, 2, { type: "fold" }); assert.strictEqual(g.winner, 0); });

console.log("Round endings");
test("burned: unopened players lose stock-out eligibility and are flagged; all burned -> void", () => {
  let g = setup({ hands: { 0: [C(3, 9)], 1: [C(3, 1)], 2: [C(3, 5)] }, opened: { 0: true, 1: false, 2: true } }); T.finishByStock(g);
  assert.strictEqual(g.winner, 2, "player 1 has the lowest deadwood but is burned"); assert.strictEqual(g.players[1].burned, true);
  g = setup({ opened: { 0: false, 1: false, 2: false } }); T.finishByStock(g); assert(g.over); assert.strictEqual(g.winner, null); });
test("going out by dropping, by sapaw, or by the last dump is Tongits", () => {
  let g = setup({ phase: "play", hands: { 0: ids(C(0, 5), C(1, 5), C(2, 5)).map((i) => deck.find((c) => c.id === i)) } });
  T.applyAction(g, 0, { type: "drop", melds: [ids(C(0, 5), C(1, 5), C(2, 5))] }); assert(g.over && g.ending === "Tongits" && g.winner === 0, "drop");
  g = setup({ phase: "play", hands: { 0: [C(3, 5)] }, exposed: { 1: [[C(0, 5), C(1, 5), C(2, 5)]] } });
  T.applyAction(g, 0, { type: "sapaw", cardId: C(3, 5).id, targetSeat: 1, meldIndex: 0 }); assert(g.over && g.ending === "Tongits", "sapaw");
  g = setup({ phase: "play", hands: { 0: [C(3, 5)] } }); T.applyAction(g, 0, { type: "dump", cardId: C(3, 5).id }); assert(g.over && g.ending === "Tongits", "dump"); });
test("drawing the LAST stock card does not end the round; the next empty draw does", () => {
  const g = setup({ current: 0, stock: [C(3, 9)], hands: { 0: [C(3, 1), C(3, 2)] } });
  T.applyAction(g, 0, { type: "draw", from: "stock" }); assert.strictEqual(g.over, false); assert.strictEqual(g.phase, "play");
  T.applyAction(g, 0, { type: "dump", cardId: C(3, 1).id }); assert.strictEqual(g.over, false);
  T.applyAction(g, 1, { type: "draw", from: "stock" }); assert.strictEqual(g.over, true, "empty stock ends the round at the next draw"); });

console.log("Stress: 1,000 bot-only games");
test("every game ends, 52 cards always accounted for, no bot move rejected", () => {
  let stuck = 0, rejected = 0, firstReject = null, bad = 0;
  for (let i = 1; i <= 1000; i++) {
    const rng = T.mulberry32(i * 7919), order = T.PLAYERS.slice().sort(() => rng() - 0.5);
    const g = T.createGame(i, order, (i - 1) % 3, T.RULES, false, i); g.isSimulation = true; let safety = 0;
    while (!g.over && safety < 400) { const r = T.botAction(g); if (!r.ok && !g.over) { rejected++; firstReject = firstReject || r.reason; } safety++; }
    if (!g.over) stuck++;
    const all = [...g.deck, ...g.discard, ...g.players.flatMap((p) => [...p.hand, ...p.exposed.flat()])].map((c) => c.id);
    if (all.length !== 52 || new Set(all).size !== 52) bad++;
  }
  assert.strictEqual(stuck, 0, `${stuck} games never ended`); assert.strictEqual(bad, 0, `${bad} games lost or duplicated cards`);
  assert.strictEqual(rejected, 0, `${rejected} rejected bot moves, first: ${firstReject}`); });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
