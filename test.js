// Run with: node test.js
// Uses fixed H100 prices, so the results do not move when prices.js is refreshed.
const assert = require("node:assert");
global.window = {};
require("./data.js");
require("./prices.js");
const L = require("./logic.js");
const DATA = window.DATA;
const { offers } = window.PRICES.gpus.H100;

const RENT = 2.79;
const LEASE = { months: 12, low: 1.72, median: 3.1 };
function run(q, changes) {
  const own = L.ownInputs({ ...L.ownDefaults("H100", q.count, DATA), ...changes });
  return L.decide({ budget: 200000, canBuy: false, ...q }, { rent: RENT, lease: LEASE, margin: 0.9, own });
}
const near = (actual, expected, slack) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not close to ${expected}`);
const usd = (n) => "$" + Math.round(n).toLocaleString("en-US");
let passed = 0;
function test(name, body) {
  const note = body();
  passed++;
  console.log(`ok  ${name}${note ? `\n      ${note}` : ""}`);
}

test("8 GPUs, 30% busy, 12 months: rent for about $59k, walk-away $0.75", () => {
  const d = run({ count: 8, busy: 0.3, months: 12 });
  assert.equal(d.answer, "rent");
  near(d.rent.total, 59000, 500);
  near(d.walkAway, 0.75, 0.005);
  return `rent ${usd(d.rent.total)}, walk-away $${d.walkAway.toFixed(3)}`;
});

const q90 = { count: 8, busy: 0.9, months: 12, budget: 200000 };
test("8 GPUs, 90% busy, 12 months: rent now and ask for quotes, walk-away $2.26", () => {
  const d = run(q90);
  assert.equal(d.answer, "ask");
  near(d.walkAway, 2.26, 0.005);
});
test("  a $2.10 quote: sign. A $2.50 quote: don't sign", () => {
  const d = run(q90);
  assert.equal(L.judgeQuote(2.1, 12, q90, d).sign, true);
  assert.equal(L.judgeQuote(2.5, 12, q90, d).sign, false);
});
test("  a good price still fails if it outlasts the funding or breaks the budget", () => {
  const d = run(q90);
  assert.equal(L.judgeQuote(2.1, 24, q90, d).reason, "funding");
  assert.equal(L.judgeQuote(2.1, 12, { ...q90, budget: 100000 }, d).reason, "budget");
});
test("the page knows where the answer changes: renting holds up to 68% busy here", () => {
  const p = { rent: RENT, lease: LEASE, margin: 0.9, own: null };
  const low = L.holds({ count: 8, busy: 0.3, months: 12, budget: null }, p);
  assert.deepEqual(low, { below: null, above: { edge: 0.68, next: "ask" } });
  const high = L.holds({ count: 8, busy: 0.9, months: 12, budget: null }, p);
  assert.deepEqual(high, { below: { edge: 0.69, next: "rent" }, above: null });
});
test("a walk-away price above the median says get quotes now", () => {
  const own = null;
  const d = L.decide({ ...q90, canBuy: false }, { rent: 4, lease: LEASE, margin: 0.9, own });
  assert.equal(d.answer, "quotes");
});

const q64 = { count: 64, busy: 0.9, months: 36, canBuy: true, budget: 5e6 };
test("64 GPUs, 90% busy, 36 months, $5M: buying servers wins", () => {
  const d = run(q64);
  assert.equal(d.answer, "own", `own ${usd(d.own.total)} against ${d.own.nextBestName} ${usd(d.own.nextBest)}`);
  assert.equal(d.own.kind, "servers");
  assert.equal(d.own.flipsIfWorthless, false);
  return `own ${usd(d.own.total)} (upfront ${usd(d.own.upfront)}, resale ${usd(d.own.resale)}), rent ${usd(d.rent.total)}, ` +
    `lease ${usd(d.lease.lowTotal)} to ${usd(d.lease.medianTotal)}, own per GPU-hour $${d.own.perGpuHour.toFixed(2)}`;
});
test("  same with a $1M budget: buying is ruled out", () => {
  const d = run({ ...q64, budget: 1e6 });
  assert.notEqual(d.answer, "own");
  assert.equal(d.own.fits, false);
});
test("  same without permission to buy equipment: buying is ruled out", () => {
  assert.notEqual(run({ ...q64, canBuy: false }).answer, "own");
});
test("the page can tell when the resale assumption decides the answer", () => {
  const d = run({ count: 8, busy: 0.9, months: 12, canBuy: true, budget: 500000 });
  assert.equal(d.answer, "ask");
  assert.equal(d.own.flipsIfHoldsValue, true);
});

test("offers: spot only if jobs can pause, no marketplaces if sensitive, each provider once", () => {
  const pick = (need) => L.pickOffers(offers, need, DATA.PROVIDERS);
  const plain = pick({ count: 8, canPause: false, sensitive: false });
  assert.ok(plain.every((o) => !o.spot));
  assert.ok(pick({ count: 8, canPause: true, sensitive: false }).some((o) => o.spot));
  assert.ok(pick({ count: 1, canPause: true, sensitive: true }).every((o) => !DATA.PROVIDERS[o.by].p2p));
  for (const count of [1, 3, 8, 12, 64]) {
    const five = pick({ count, canPause: true, sensitive: false });
    assert.ok(five.length >= 1 && five.length <= 5);
    assert.equal(new Set(five.map((o) => o.by)).size, five.length);
    assert.ok(five.every((o, i) => i === 0 || o.perGpu >= five[i - 1].perGpu));
    assert.ok(five.every((o) => o.gpus * o.machines >= count));
  }
});
test("lease terms never run longer than the funding", () => {
  const terms = { 1: {}, 3: {}, 6: {}, 12: {}, 24: {} };
  assert.deepEqual([1, 5, 6, 11, 12, 36].map((m) => L.pickTerm(terms, m).months), [1, 3, 6, 6, 12, 12]);
});
test("every provider in prices.js has a name and a link in data.js", () => {
  for (const g of Object.values(window.PRICES.gpus)) for (const o of g.offers) assert.ok((DATA.PROVIDERS[o.by] || {}).url, o.by);
});

const read = (text) => L.readAnswers(text, DATA);
test("an AI's answer fills in the form, pasted or as a link", () => {
  const want = { running: "tune70", gpu: "H100", gpu_count: 8, busy_percent: 0.3, months: 12, budget_usd: 60000, can_pause: true, sensitive: false, can_buy: false };
  const block = "Here you go:\n```yaml\ncompute:\n  running: tune70   # LoRA\n  gpu: \"NVIDIA H100 SXM5 80GB\"\n  gpu_count: 8\n  busy_percent: 30%\n  months: 12\n  budget_usd: $60,000\n  can_pause: yes\n  sensitive: no\n  can_buy: false\n```\nLink: https://x.org/#fill&running=api";
  assert.deepEqual(read(block).values, want);
  assert.deepEqual(read("https://x.org/#fill&running=tune70&gpu=H100&gpu_count=8&busy_percent=30&months=12&budget_usd=60k&can_pause=yes&sensitive=no&can_buy=no").values, want);
});
test("  answers it can't use are reported, never guessed", () => {
  const r = read("running: training\ngpu: GB200\ngpu_count: 4-8\nbusy_percent: 0.3\nmonths: 0\nbudget_usd: lots\ncan_pause: maybe\nsensitive:\ncan_buy: unknown");
  assert.deepEqual(r.values, {});
  assert.deepEqual(r.bad.map(([key]) => key), L.FIELDS.slice(0, 7));
  assert.deepEqual(r.blank, ["sensitive", "can_buy"]);
  assert.equal(read("busy_percent: 42").values.busy_percent, 0.42);
  assert.deepEqual(read("busy_percent: 140").bad, [["busy_percent", "140"]]);
  assert.equal(read("hello there").found, false);
});
test("  GPU names are matched exactly", () => {
  const gpu = (name) => read(`gpu: ${name}`).values.gpu;
  for (const [id, g] of Object.entries(DATA.GPUS)) for (const name of [id, g.name, `NVIDIA ${g.name} ${g.mem}GB`, `8x ${g.name}`]) assert.equal(gpu(name), id, name);
  assert.equal(gpu("GeForce RTX 4090"), "RTX4090");
  assert.equal(gpu("4090"), "RTX4090");
  for (const name of ["A100 40GB", "L40", "GH200", "RTX 6000 Ada", "H1000", "TPU v5"]) assert.equal(gpu(name), undefined, name);
});

test("spot machines: repeated work raises the cost and the walk-away price by the same share", () => {
  const q = { count: 8, busy: 0.3, months: 12, budget: null }, p = { rent: 1.5, lease: LEASE, margin: 0.9, own: null };
  const plain = L.decide(q, p), spot = L.decide(q, { ...p, repeat: 1.1 });
  near(spot.rent.total, plain.rent.total * 1.1, 0.01);
  near(spot.rentWalkAway, plain.rentWalkAway * 1.1, 1e-9);
  assert.equal(plain.rent.repeat, 1);
  assert.deepEqual(L.middle([{ perGpu: 1, spot: true }, { perGpu: 3 }, { perGpu: 2 }]), { rent: 2, spot: false });
  assert.deepEqual(L.middle([{ perGpu: 1, spot: true }, { perGpu: 3 }]), { rent: 2, spot: true });
});
test("hourly price: the lower of our middle offer and GetDeploying's typical price", () => {
  const five = [4, 5, 6].map((perGpu) => ({ perGpu })), wide = { demand: { price: 3.835, providers: 48 }, spot: { price: 3.6, providers: 14 } };
  const v = L.hourly(five, wide, false, 1.1);
  assert.deepEqual([v.used.from, v.used.rent, v.used.spot, v.other.rent], ["market", 3.84, false, 5]);
  assert.equal(L.hourly(five, wide, true, 1).used.rent, 3.6); // spot counts only if jobs can pause
  assert.equal(L.hourly(five, wide, true, 1.1).used.rent, 3.84); // and only if it's cheaper after repeated work
  assert.deepEqual([L.hourly([{ perGpu: 3 }], wide, false, 1).used.from, L.hourly([{ perGpu: 3 }], wide, false, 1).other.rent], ["offers", 3.84]);
  const thin = L.hourly(five, { demand: { price: 1, providers: 4 } }, false, 1);
  assert.deepEqual([thin.used.rent, thin.other, thin.wide], [5, null, null]); // too few providers to rely on
});
test("a lower hourly price never makes the advice riskier", () => {
  const rank = { rent: 0, ask: 1, quotes: 2 };
  for (const busy of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const at = (rent) => rank[L.decide({ count: 8, busy, months: 12, budget: null }, { rent, lease: LEASE, margin: 0.9, own: null }).answer];
    assert.ok(at(3.84) <= at(5.67));
  }
});
test("every GPU has a typical hourly price and a page that names the providers", () => {
  for (const [id, g] of Object.entries(window.PRICES.gpus)) {
    assert.ok(g.market.demand.price > 0 && g.market.demand.providers >= 5, id);
    assert.match(g.market.page, /^https:\/\/getdeploying\.com\/gpus\/nvidia-/);
  }
});
test("hours of jobs in a week become a busy share", () => {
  assert.deepEqual(L.busyFromWeek(40, 1, 1), { used: 40, have: 168, share: 40 / 168, busy: 0.24, need: 1 });
  assert.equal(L.busyFromWeek(100, 4, 8).busy, 0.3);
  assert.equal(L.busyFromWeek(1, 1, 64).busy, 0.01);
  assert.equal(L.busyFromWeek(300, 8, 8).need, 15);
});
test("a shared link carries changed assumptions, a lease quote, and the price date", () => {
  const hash = "#result&running=big&gpu=H100&gpu_count=64&busy_percent=90&months=36&budget_usd=5000000&can_pause=no&sensitive=no&can_buy=yes&rent=2.79&yearlyLoss=0.4&kw=-3&bogus=9&quote_price=2.1&quote_unit=hour&quote_months=12&prices=2026-12-28";
  assert.deepEqual(read(hash).values, { running: "big", gpu: "H100", gpu_count: 64, busy_percent: 0.9, months: 36, budget_usd: 5000000, can_pause: false, sensitive: false, can_buy: true });
  assert.deepEqual(L.readShared(hash, ["rent", "yearlyLoss", "kw", "staffHours"]), { edits: { rent: 2.79, yearlyLoss: 0.4 }, prices: "2026-12-28", quotePrice: 2.1, quoteUnit: "hour", quoteTerm: 12 });
});

console.log(`\n${passed} checks passed`);
