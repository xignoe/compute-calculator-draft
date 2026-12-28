// Draws the page. All decisions are made in logic.js.
(function () {
  "use strict";
  const { PRICES, DATA, LOGIC } = window;
  const $ = (id) => document.getElementById(id);

  const state = {
    preset: null, gpu: null, count: null, busy: null, busyFromHours: false, months: null, budget: null,
    canPause: false, sensitive: false, canBuy: false,
    edits: {}, // assumptions the reader has overridden
    quotePrice: null, quoteUnit: "hour", quoteTerm: null,
  };

  // ---------- Words and numbers ----------
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const full = (n) => "$" + Math.round(n).toLocaleString("en-US");
  const money = (n) => (n >= 999500 ? "$" + (n / 1e6).toFixed(n < 9.95e6 ? 1 : 0).replace(/\.0$/, "") + "M" : n >= 9999.5 ? "$" + Math.round(n / 1000) + "k" : full(n));
  const cents = (n) => Math.round(n * 100 + 1e-6) / 100;
  const price = (n) => "$" + cents(n).toFixed(2);
  const pct = (n) => Math.round(n * 100) + "%";
  const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  const link = (url, text) => `<a href="${esc(url)}">${esc(text)}</a>`;
  const source = ([text, url]) => (url ? link(url, text) : esc(text));
  const longDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const numberOrNull = (text) => (text.trim() === "" || !isFinite(Number(text)) ? null : Number(text));

  function lasts(months, funded) {
    if (months == null) return "Add a budget to see";
    if (months >= funded) return funded === 1 ? "The full month" : `All ${funded} months`;
    if (months < 0.95) return "Less than a month";
    if (funded - months < 0.5) return `Almost all ${funded} months`;
    return `About ${months < 10 ? months.toFixed(1).replace(/\.0$/, "") : Math.round(months)} of ${funded} months`;
  }

  // ---------- Everything the page needs for the current answers ----------
  const preset = () => DATA.PRESETS.find((p) => p.id === state.preset);
  const gpuName = (id) => `${DATA.GPUS[id].name} (${DATA.GPUS[id].mem} GB)`;
  const isReady = () => state.gpu && state.count >= 1 && state.busy && state.months >= 1;

  function work() {
    const market = PRICES.gpus[state.gpu];
    const need = { count: state.count, canPause: state.canPause, sensitive: state.sensitive };
    // Round prices to the cent first, so the formulas on the page can be checked by hand.
    const offers = LOGIC.pickOffers(market.offers, need, DATA.PROVIDERS).map((o) => ({ ...o, perGpu: cents(o.perGpu) }));
    const listed = LOGIC.pickTerm(market.leases.terms, state.months);
    const term = listed && { ...listed, low: cents(listed.low), median: cents(listed.median) };

    // Work lost when a spot machine is taken back has to run again, so spot hours cost a little more.
    const rework = state.edits.spotRework ?? DATA.COSTS.spotRework.value;
    const repeat = (spot) => (spot ? 1 + rework : 1);
    const { used, other, wide } = LOGIC.hourly(offers, market.market, state.canPause, repeat(true));
    const sourced = {
      rent: offers.length ? used.rent : null,
      spotRework: DATA.COSTS.spotRework.value,
      leaseLow: term && term.low, leaseMedian: term && term.median,
      leaseMargin: DATA.COSTS.leaseMargin.value,
      ...LOGIC.ownDefaults(state.gpu, state.count, DATA),
    };
    const a = { ...sourced, ...state.edits };
    const q = { count: state.count, busy: state.busy, months: state.months, budget: state.budget, canBuy: state.canBuy };
    const lease = term && { ...term, low: Math.min(a.leaseLow, a.leaseMedian), median: a.leaseMedian };
    const prices = { rent: a.rent, repeat: repeat(used && used.spot), lease, margin: a.leaseMargin, own: LOGIC.ownInputs(a) };
    const d = a.rent ? LOGIC.decide(q, prices) : null;
    const base = { offers, used, wide, term, sourced, a, q, d, need, page: market.market.page, leaseWeek: market.leases.week };
    if (!d) return base;

    const at = (rent, spot) => LOGIC.decide(q, { ...prices, rent, repeat: repeat(spot) });
    base.holds = LOGIC.holds(q, prices);
    base.older = olderGpu(need, a.rent * prices.repeat, repeat, at);
    if (state.edits.rent != null) return base; // the reader typed their own hourly price, so the offers no longer matter

    // The same decision at each offer: the spread, the cheapest, and what it would be if jobs could pause.
    const each = offers.map((offer) => ({ offer, d: at(offer.perGpu, offer.spot) })).sort((x, y) => x.d.rent.total - y.d.rent.total);
    const [low, high] = [each[0], each[each.length - 1]];
    const range = money(low.d.rent.total) !== money(high.d.rent.total) ? { low, high } : null;
    const from = DATA.PROVIDERS[low.offer.by];
    const cheap = low.d.rent.total < d.rent.total && low.offer.perGpu < a.rent ? { name: from.name, p2p: from.p2p, rent: low.offer.perGpu, d: low.d } : null;
    // The range people could pay: the five offers, plus the price our math uses when it falls outside them.
    const totals = [d.rent, low.d.rent, high.d.rent].sort((x, y) => x.total - y.total);
    const span = { low: totals[0], high: totals[2] };
    let pausing = null;
    if (!state.canPause) {
      const paused = LOGIC.pickOffers(market.offers, { ...need, canPause: true }, DATA.PROVIDERS).map((o) => ({ ...o, perGpu: cents(o.perGpu) }));
      const best = LOGIC.hourly(paused, market.market, true, repeat(true)).used;
      const then = at(best.rent, best.spot);
      if (then.rent.total <= d.rent.total * 0.9) pausing = then.rent;
    }
    return { ...base, listedRent: true, range, span, start: low.d.rent.total, cheap, pausing, other: other && { ...other, d: at(other.rent, other.spot) } };
  }

  // An older GPU with enough memory that costs at least 25% less for the same hours.
  function olderGpu(need, cost, repeat, at) {
    const p = preset();
    const current = DATA.GPUS[state.gpu];
    const unchanged = p && p.gpu === state.gpu && p.count === state.count;
    const memory = unchanged && p.minMem ? p.minMem : current.mem;
    return Object.entries(DATA.GPUS)
      .filter(([, g]) => g.year < current.year && g.mem >= memory)
      .map(([id]) => {
        const offers = LOGIC.pickOffers(PRICES.gpus[id].offers, need, DATA.PROVIDERS).map((o) => ({ ...o, perGpu: cents(o.perGpu) }));
        if (!offers.length) return null;
        const { rent, spot } = LOGIC.hourly(offers, PRICES.gpus[id].market, need.canPause, repeat(true)).used;
        return { id, rent, cost: rent * repeat(spot), total: at(rent, spot).rent.total, longer: cost / (rent * repeat(spot)) };
      })
      .filter((g) => g && g.cost <= cost * LOGIC.MUCH_CHEAPER)
      .sort((x, y) => x.cost - y.cost)[0];
  }

  // ---------- 1. The answer ----------
  const ownNoun = (w) => (w.a.kind === "desk" ? "a workstation" : w.a.units === 1 ? "a server" : `${w.a.units} servers`);

  function answerText(w) {
    const { d, q, term } = w;
    const use = `At ${pct(q.busy)} use`;
    if (d.answer === "own") {
      return {
        kind: "own",
        title: w.a.kind === "desk" ? "Buy a workstation." : `Buy ${w.a.units === 1 ? "a server" : "servers"} and host ${w.a.units === 1 ? "it" : "them"} in a data center.`,
        text: `Over ${plural(q.months, "month")}, owning would cost about ${money(d.own.total)}, which is ${pct(d.own.saves)} less than ${d.own.nextBestName} (${money(d.own.nextBest)}).`,
      };
    }
    if (!term) {
      return { kind: "rent", title: "Rent by the hour.", text: `${use}, renting costs about ${money(d.rent.total)}. We found no listed lease price for this GPU, so ask for one if you need it for more than a few months.` };
    }
    const listed = `${term.months}-month price`;
    if (d.answer === "rent") {
      return { kind: "rent", title: "Rent by the hour.", text: `${use}, a lease would have to cost under ${price(d.walkAway)} per GPU-hour to beat renting, and the lowest listed ${listed} is ${price(d.lease.low)}.` };
    }
    if (d.answer === "ask") {
      return { kind: "rent", title: "Rent now, and ask for lease quotes.", text: `${use}, a lease under ${price(d.walkAway)} per GPU-hour would beat renting. The lowest listed ${listed} is ${price(d.lease.low)}, but the middle one is ${price(d.lease.median)}.` };
    }
    return { kind: "lease", title: "Get lease quotes now.", text: `${use}, a lease under ${price(d.walkAway)} per GPU-hour would beat renting, and more than half of listed ${listed}s are below that. The middle one is ${price(d.lease.median)}.` };
  }

  const FEW_PROVIDERS = 5; // below this, the answer says the lease prices are thin
  function answerNotes(w) {
    const { d, q } = w;
    const notes = [];
    const own = d.own;
    if (w.other && w.other.d.answer !== d.answer) {
      const say = { rent: "to rent by the hour", ask: "to rent and ask for lease quotes", quotes: "to get lease quotes now", own: "to buy" };
      const wide = `${typical(w.wide)} is ${price(w.wide.rent)}`;
      const ours = `The middle of the offers below is ${price((w.used.from === "offers" ? w.used : w.other).rent)}`;
      notes.push(`We found two hourly prices, and they give different advice. ${w.used.from === "market" ? `${cap(wide)}, which we used. ${ours}` : `${ours}, which we used. ${cap(wide)}`}, and at that price we’d say ${say[w.other.d.answer]}. ` +
        `We go with the lower price because you can move from renting to ${w.other.d.answer === "own" ? "owning" : "a lease"} later, but it’s hard to go back.`);
    }
    if (d.lease && w.term.providers < FEW_PROVIDERS && (state.edits.leaseLow == null || state.edits.leaseMedian == null)) {
      notes.push(`Only ${["", "one provider lists", "two providers list", "three providers list", "four providers list"][w.term.providers]} a ${d.lease.months}-month price for this GPU, so treat our lease figures as rough. A real quote could be well above or below them.`);
    }
    const loss = (share) => (share === 0.5 ? "half" : pct(share));
    if (d.answer !== "own" && d.rent.lasts != null && d.rent.lasts < q.months) {
      const share = d.rent.lasts / q.months; // the part of the plan the budget covers
      const gpus = Math.floor(q.count * share);
      const busy = Math.floor(q.busy * share * 100);
      const ways = [share < 0.9 && gpus >= 1 && `cut to ${plural(gpus, "GPU")}`, busy >= 5 && `keep them about ${busy}% busy`].filter(Boolean);
      notes.push(`Renting would cost ${money(d.rent.total - q.budget)} more than your budget. ` +
        (ways.length ? `To make it last, ${ways.join(" or ")}.` : "Choose a smaller GPU, run it less, or try the free programs below."));
    }
    if (w.cheap && w.cheap.d.answer !== d.answer) {
      const { name, p2p, rent, d: c } = w.cheap;
      notes.push(`${esc(name)}${p2p ? ", a marketplace," : ""} lists ${price(rent)} per GPU-hour, below the ${price(d.rent.price)} we used, and that would change this answer. At ${price(rent)}, ` +
        (d.answer === "own" ? `renting would cost ${money(c.rent.total)}, ${c.rent.total < own.total ? "less than buying" : "too close to the cost of buying to be worth it"}.`
          : `only a lease under ${price(c.rentWalkAway)} beats renting${c.answer === "rent" ? ", and none is listed that low" : ""}.`));
    }
    if ((d.answer === "ask" || d.answer === "quotes") && q.budget != null) {
      const commitment = d.walkAway * q.count * LOGIC.HOURS_PER_MONTH * d.lease.months;
      if (commitment > q.budget) notes.push(`A full lease may not fit your budget. Even at ${price(d.walkAway)}, ${plural(d.lease.months, "month")} would commit you to ${money(commitment)}. Ask for a shorter term or fewer GPUs.`);
    }
    if (d.answer === "own") {
      if (d.lease && d.lease.low < own.perGpuHour) notes.push(`Get lease quotes before you buy. A lease under ${price(d.walkAway)} per GPU-hour would beat buying, and the lowest listed ${d.lease.months}-month price is ${price(d.lease.low)}. That price may not be available for ${plural(q.count, "GPU")}.`);
      if (own.flipsIfWorthless) notes.push(`This answer depends on what you can resell the hardware for. We assume it loses ${loss(own.yearlyLoss)} of its value each year. If you couldn’t resell it at all, buying would no longer win.`);
      if (d.ownLasts < q.months) notes.push(`After the purchase, your budget covers ${lasts(d.ownLasts, q.months).toLowerCase()} of running costs.`);
    } else if (q.canBuy) {
      if (!own) notes.push(whyNoOwnPrice(w));
      else if (q.budget == null) notes.push("Add a budget to see whether buying makes sense.");
      else if (!own.fits) notes.push(`Buying is ruled out. ${cap(ownNoun(w))} would cost about ${money(own.upfront)} upfront, more than your ${money(q.budget)} budget.`);
      else if (own.flipsIfHoldsValue) notes.push(`Buying is a close call, and it comes down to resale value. We assume hardware loses ${loss(own.yearlyLoss)} of its value each year. If it lost only ${pct(own.yearlyLoss / 2)}, buying would win.`);
      else notes.push(`Buying wouldn’t save enough. ${cap(ownNoun(w))} would cost about ${money(own.total)} after resale, against ${money(own.nextBest)} for ${own.nextBestName}. We suggest buying only if it saves at least 10%.`);
    }
    const age = Math.floor((Date.now() - new Date(PRICES.checked + "T00:00:00Z")) / 864e5);
    if (age > 14) notes.push(`These prices are ${age} days old, and GPU prices move quickly. Check the links before you decide.`);
    return notes;
  }
  const typical = (v) => `the typical ${v.spot ? "spot " : ""}price across ${v.providers} providers`;
  const either = (names) => names.map(esc).join(", ").replace(/, ([^,]*)$/, names.length > 2 ? ", or $1" : " or $1");
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  function whyNoOwnPrice(w) {
    const name = DATA.GPUS[state.gpu].name;
    if (w.a.kind === "desk") return `The ${name} is sold only inside 8-GPU servers, so there is no office workstation to compare.`;
    return `We found no price for a server with ${name} GPUs, so buying isn’t compared. If you have a quote, enter it under “Change the assumptions”.`;
  }

  // What would make renting cheaper, each with its own total. Shown inside the answer.
  function waysHtml(w) {
    const { d } = w;
    if (d.answer === "own") return "";
    const rows = [];
    const add = (name, value, note) => rows.push(`<li><div class="line"><span class="name">${name}</span><span class="leader"></span><span class="price">${value}</span></div><small>${note}</small></li>`);
    const grants = DATA.PROGRAMS.filter((p) => p.upTo >= d.rent.total).map((p) => p.name);
    if (grants.length) add(`Apply to ${either(grants)}`, "could be free", 'One award could cover all of this. <a href="#free">See who qualifies</a>');
    if (w.pausing) add("Let your jobs pause and resume", money(w.pausing.total), `Spot machines cost less, but the provider can take them back at short notice. ${w.a.spotRework ? `This total includes ${pct(w.a.spotRework)} more hours for work you’d have to repeat. ` : ""}<button type="button" class="link" data-try="pause">Try this</button>`);
    if (w.listedRent && w.older) {
      const { id, total, longer } = w.older;
      add(`Use an older GPU, the ${esc(DATA.GPUS[id].name)}`, money(total), `It has enough memory but is slower, and this total assumes the same hours. You save only if your job takes less than ${longer.toFixed(1)} times as long. <button type="button" class="link" data-try="${id}">Try this</button>`);
    }
    if (w.cheap && w.cheap.d.rent.total <= d.rent.total * 0.95) add(`Take the cheapest offer below, ${esc(w.cheap.name)}`, money(w.cheap.d.rent.total), `It lists ${price(w.cheap.rent)} per GPU-hour${w.cheap.p2p ? " and is a marketplace, so a third party owns the machine" : ""}. <a href="#next">Compare the offers</a>`);
    if (!rows.length) return "";
    return `<div class="ways"><h3>Ways to cut this cost</h3><p class="hint">What renting would cost instead of ${money(d.rent.total)}.${rows.length > 1 ? " The savings don’t simply add up." : ""}</p><ul class="rows">${rows.join("")}</ul></div>`;
  }

  // How wrong the busy answer can be before the advice changes.
  function holdsFact({ holds: { below, above } }) {
    const advice = { rent: "just rent", ask: "rent and ask for lease quotes", quotes: "get lease quotes now", own: "buy" };
    const name = "This answer changes";
    if (below && above) return [name, `below ${pct(below.edge)} or above ${pct(above.edge)} busy`, `below, ${advice[below.next]}; above, ${advice[above.next]}`];
    if (above) return [name, `above ${pct(above.edge)} busy`, `then ${advice[above.next]}`];
    if (below) return [name, `below ${pct(below.edge)} busy`, `then ${advice[below.next]}`];
    return [name, "at no point", "it’s the same however busy the GPUs are"];
  }

  // Offers differ a lot, so show the spread and say which price the math uses.
  function rentFact({ d, q, span, used, start, listedRent }) {
    const months = `for ${plural(q.months, "month")}`;
    const extra = d.rent.repeat > 1 ? `, with ${pct(d.rent.repeat - 1)} more hours for repeated work` : "";
    if (!listedRent || money(span.low.total) === money(span.high.total)) return ["Renting costs", money(d.rent.total), `${months} at ${price(d.rent.price)} per GPU-hour${extra}`];
    const value = `${money(span.low.total)} to ${money(span.high.total)}`;
    if (used.from === "offers") return ["Renting costs", value, `${months}. Our math uses the middle offer, ${money(d.rent.total)} at ${price(d.rent.price)} per GPU-hour${extra}`];
    return ["Renting costs", value, `${months}. Our math uses ${money(d.rent.total)} at ${price(d.rent.price)} per GPU-hour, ${typical(used)}${extra}${d.rent.total < start ? `. The offers below start at ${money(start)}` : ""}`];
  }
  function budgetFact({ d, q, span }) {
    const middle = lasts(d.rent.lasts, q.months);
    const worst = span && lasts(span.high.lasts, q.months);
    return ["Your budget covers", middle, worst && worst !== middle ? `at the price we use, or ${worst[0].toLowerCase() + worst.slice(1)} at the highest` : ""];
  }

  function renderAnswer(w) {
    const { d, q } = w;
    const t = answerText(w);
    const facts = d.answer === "own"
      ? [["Buying costs", `${money(d.own.upfront)} upfront`, `for ${ownNoun(w)}, plus ${money(d.own.running)} a month to run`], ["Your budget covers", lasts(d.ownLasts, q.months), ""], holdsFact(w)]
      : [rentFact(w), budgetFact(w), holdsFact(w)];
    const notes = answerNotes(w);
    const whole = (html) => html.replace(/per GPU-hour/g, 'per <span class="nb">GPU-hour</span>');
    const recap = [`${q.count} × ${esc(gpuName(state.gpu))}`, `${pct(q.busy)} busy`, plural(q.months, "month"), q.budget != null && `${money(q.budget)} budget`, state.canPause && "can pause", state.sensitive && "sensitive", state.canBuy && "can buy", Object.keys(state.edits).length && "with changed assumptions"].filter(Boolean).join(", ");
    $("answer").className = `answer ${t.kind}`;
    $("answer").innerHTML = whole(`<p class="kicker">Your answer, for ${recap}</p><h2>${t.title}</h2><p class="say">${t.text}</p>
      <p class="hint">A GPU-hour is one GPU running for one hour.${w.term ? " Listed prices are what providers publish, and quotes can differ." : ""}</p>
      <dl class="facts">${facts.map(([k, v, s]) => `<div><dt>${k}</dt><dd>${v}${s ? ` <small>${s}</small>` : ""}</dd></div>`).join("")}</dl>
      ${waysHtml(w)}
      ${notes.length ? `<div class="notes"><h3>Before you decide</h3><ul class="list">${notes.map((n) => `<li>${n}</li>`).join("")}</ul></div>` : ""}
      <p class="jump"><a href="#next">What to do next</a> <a href="#quote-box">Check a lease quote</a> <a href="#free">Free compute</a> <a href="#chart-section">Cost chart</a> <a href="#math">The math</a></p>
      ${LINKS ? `<p class="copy-link"><button type="button" class="quiet" data-copy="link">Copy link to this result</button><small>It includes your answers${q.budget != null ? " and budget" : ""}.</small></p>` : ""}`);
    $("peek").innerHTML = `${esc(t.title.replace(/\.$/, ""))} <span>See why ↓</span>`;
  }

  // ---------- 2. What to do next ----------
  const countries = new Intl.DisplayNames(["en"], { type: "region" });
  function place(o, provider) {
    if (o.where === "earth") return null;
    if (!provider.p2p) return `region ${o.where}`;
    try { return countries.of(o.where.slice(0, 2).toUpperCase()); } catch { return null; }
  }

  function offersHtml(w, heading) {
    const middle = w.offers.length % 2 && state.edits.rent == null ? (w.offers.length - 1) / 2 : -1;
    const rows = w.offers.map((o, i) => {
      const p = DATA.PROVIDERS[o.by];
      const machine = `${o.machines > 1 ? o.machines + " × " : ""}${o.gpus}-GPU machine${o.machines > 1 ? "s" : ""}`;
      const bits = [o.spot ? "Spot" : "On demand", machine, place(o, p), p.note];
      return `<li><div class="line"><span class="name">${link((o.spot && p.spotUrl) || p.url, p.name)}</span>${i === middle ? '<span class="used">middle price</span>' : ""}<span class="leader"></span><span class="price">${price(o.perGpu)}</span></div>
        <div class="under"><small>${bits.filter(Boolean).map(esc).join(" · ")}</small>${o.gpus * o.machines > 1 ? `<small>${price(o.hourly * o.machines)} an hour in all</small>` : ""}</div></li>`;
    }).join("");
    const spare = w.offers.some((o) => o.gpus * o.machines > state.count);
    const n = w.offers.length;
    const mid = n === 1 ? "this one" : n === 2 ? "the midpoint of the two" : n % 2 ? "the middle one" : "the midpoint of the middle two";
    const uses = state.edits.rent != null ? "Our math uses the hourly rent you entered."
      : w.used.from === "offers" ? `Our math uses ${mid}.`
        : `${cap(mid)} is ${price(w.other.rent)}, but our math uses ${price(w.used.rent)}, ${typical(w.used)}, because it is lower.`;
    const more = w.wide ? `<p>These aren’t the only places to rent. ${link(w.page, `GetDeploying lists ${w.wide.providers} providers`)} with ${w.wide.spot ? "spot" : "on-demand"} prices for the ${esc(DATA.GPUS[state.gpu].name)}, and half of them charge less than about ${price(w.wide.rent)}. ${state.count > 1 ? `Check that the one you pick can rent you ${state.count} together${state.sensitive ? " and owns its machines" : ""}.` : `Check that the one you pick ${state.sensitive ? "owns its machines and " : ""}has one free.`}</p>` : "";
    return `<h3>${heading}</h3>
      <p>${n < 5 ? `Only ${n === 1 ? "one provider" : `${["", "", "two", "three", "four"][n]} providers`} in gpuhunt, a public price list, ${n === 1 ? "has" : "have"} an offer that fits` : "These are the five cheapest offers in gpuhunt, a public price list, for"} ${state.count} × ${esc(gpuName(state.gpu))}, checked ${longDate(PRICES.checked)}. Prices are per GPU-hour. ${uses}${spare ? " Some machines have more GPUs than you need, and the price includes the spare ones." : ""}</p>
      <ol class="rows">${rows}</ol>${more}`;
  }

  const usesSpot = (w) => state.canPause && (w.used.spot || w.offers.some((o) => o.spot));
  function rentTips(w) {
    const tips = ["Shut machines down when nothing is running. Our total assumes you pay only for the hours you use."];
    if (usesSpot(w)) tips.push("Providers can take spot machines back at short notice, so save your progress often.");
    tips.push("Storage and data transfer cost extra. A listed price doesn’t mean a machine is free right now.");
    if (state.count > LOGIC.PER_MACHINE) tips.push(`Ask whether the machines come as one connected cluster. Above ${LOGIC.PER_MACHINE} GPUs they may not, and one training job spread over unconnected machines runs very slowly.`);
    let older = "";
    if (w.older && (w.d.answer === "own" || !w.listedRent)) { // otherwise the answer already says so
      older = `<h3>An older GPU could cost less</h3><p>The ${esc(gpuName(w.older.id))} has enough memory and rents for about ${price(w.older.rent)} per GPU-hour, which is ${pct(1 - 1 / w.older.longer)} less for the same hours of work. It is also slower. You save money only if your job takes less than ${w.older.longer.toFixed(1)} times as long on it, so time a short run on both.</p>`;
    }
    return `<h3>Before you rent</h3><ul class="list">${tips.map((t) => `<li>${t}</li>`).join("")}</ul>${older}`;
  }

  const useText = () => {
    const p = preset();
    return `${p && p.id !== "own" ? p.label[0].toLowerCase() + p.label.slice(1) : "AI safety research"}, about ${pct(state.busy)} busy`;
  };

  function leaseRequest(w) {
    const n = w.d.lease ? w.d.lease.months : Math.min(12, state.months);
    const shorter = [3, 6].filter((m) => m < n);
    return `Subject: Quote request: ${state.count} x NVIDIA ${DATA.GPUS[state.gpu].name} for ${plural(n, "month")}

Hello,

I’m with [your organization], and we do AI safety research. Please send us a quote for:

- GPUs: ${state.count} x NVIDIA ${gpuName(state.gpu)}, ${state.count > LOGIC.PER_MACHINE ? "connected as one cluster (please say how)" : "in one machine"}
- Term: ${plural(n, "month")}, starting [date]${shorter.length ? `. Please also price ${shorter.join(" and ")} months.` : ""}
- Use: ${useText()}${state.sensitive ? "\n- Security: our weights or data are sensitive, so no other customer can share our machines" : ""}

Please tell us:
1. The price per GPU-hour, and the total for the term
2. What that includes: storage, data transfer, networking, setup, support
3. How we pay: monthly or upfront, and any deposit
4. What happens when a GPU fails, and how fast you replace it
5. Whether we can end early, use fewer GPUs, or pass the lease to another group
6. The price if we renew
7. Any nonprofit or research discount

Thank you,
[your name]`;
  }

  function buyRequest(w) {
    const desk = w.a.kind === "desk";
    const what = desk
      ? `- One office workstation with ${state.count} x NVIDIA ${w.a.card.name} (${w.a.card.mem} GB)`
      : `- ${plural(w.a.units, "server")}, each with 8 x NVIDIA ${gpuName(state.gpu)}${w.a.units > 1 ? `\n- Networking that connects all ${w.a.units * 8} GPUs as one cluster` : ""}
- Hosting: we also need a data center for about ${Math.ceil(w.a.units * w.a.kw)} kW. Please quote it or suggest a partner.`;
    return `Subject: Quote request: ${desk ? "GPU workstation" : plural(w.a.units, "GPU server")}

Hello,

I’m with [your organization], and we do AI safety research. Please send us a quote for:

${what}
- Use: ${useText()}, for ${plural(state.months, "month")}
- Delivery to: [city], by [date]

Please tell us:
1. The full price, with shipping and tax
2. The delivery date you can commit to
3. The warranty: how long, what it covers, and who does repairs
4. ${desk ? "The noise level, and the power circuit it needs" : "Power and cooling needs for each server"}
5. What you would pay to buy it back after ${plural(state.months, "month")}
6. Any nonprofit or research discount

Thank you,
[your name]`;
  }

  const contacts = (list) => `<ul class="rows">${list.map((c) => `<li class="contact"><span class="name">${c.url ? link(c.url, c.name) : esc(c.name)}</span><span>${esc(c.why)}${c.via ? ` ${link(c.url, c.via)}` : ""}</span></li>`).join("")}</ul>`;
  const requestBox = (id, text) => `<div class="request"><textarea id="${id}" spellcheck="false" aria-label="Quote request">${esc(text)}</textarea><button type="button" data-copy="${id}">Copy</button></div>`;

  function leaseHtml(w, heading) {
    const list = DATA.LEASE_CONTACTS.filter((c) => c.gpus.includes(state.gpu) && state.count >= (c.minCount || 1));
    return `<h3>${heading}</h3>
      <p>Copy this message, fill in the brackets, and send it to at least three providers. Your walk-away price is ${price(w.d.walkAway)} per GPU-hour. Above it, you are better off without the lease. Keep that number to yourself, and <a href="#quote-box">check each quote</a> when it arrives.</p>
      ${requestBox("lease-request", leaseRequest(w))}
      <h3>Who to send it to</h3>${contacts(list)}`;
  }

  let shownNext = "";
  const fitRequests = () => document.querySelectorAll(".request textarea").forEach((t) => { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; });
  function renderNext(w) {
    const { d } = w;
    let html = "";
    if (d.answer === "own") {
      const desk = w.a.kind === "desk";
      const swap = desk && w.a.card.name !== DATA.GPUS[state.gpu].name ? ` The ${esc(DATA.GPUS[state.gpu].name)} isn’t a good fit for an office, so this asks for the ${esc(w.a.card.name)}, which has at least as much memory. Test your job on one before you buy.` : "";
      html = `<h3>Ask sellers for a price</h3>
        <p>Copy this message, fill in the brackets, and send it to at least three sellers.${swap}</p>
        ${requestBox("buy-request", buyRequest(w))}
        <h3>Who to send it to</h3>${contacts(DATA.BUY_CONTACTS[w.a.kind])}
        ${d.lease && d.lease.low < d.own.perGpuHour ? leaseHtml(w, "Ask for lease quotes too") : ""}
        ${offersHtml(w, "Rent until it arrives")}${rentTips(w)}`;
    } else if (d.answer === "quotes") {
      html = leaseHtml(w, "Ask for lease quotes") + offersHtml(w, "Rent while you wait") + rentTips(w);
    } else if (d.answer === "ask") {
      html = offersHtml(w, "Rent now") + rentTips(w) + leaseHtml(w, "Ask for lease quotes");
    } else {
      html = offersHtml(w, "Rent from one of these") + rentTips(w);
    }
    if (html === shownNext) return; // keeps any edits the reader made to a request
    shownNext = html;
    $("next").innerHTML = `<h2>What to do next</h2>${html}`;
    fitRequests();
  }

  // ---------- 3. Free compute ----------
  function renderPrograms(apiOnly) {
    const list = DATA.PROGRAMS.filter((p) => !apiOnly || p.api);
    const groups = [...new Set(list.map((p) => p.group))];
    const names = { Safety: "For AI safety work", Anyone: "For anyone with a project", US: "For US organizations", "UK and Europe": "For the UK and Europe", "Universities and nonprofits": "For universities and nonprofits", "API credits": "Credits for calling models" };
    $("free-intro").textContent = `Try these before you spend anything. All ${list.length === 3 ? "three" : list.length} were open when we read their pages on ${longDate(DATA.CHECKED)}.`;
    const view = apiOnly ? "api" : "all";
    if ($("programs").dataset.view === view) return; // nothing here depends on the other answers
    $("programs").dataset.view = view;
    $("programs").className = "programs";
    const head = '<div class="program head"><span>Program</span><span>What you get</span><span>Who qualifies</span></div>';
    $("programs").innerHTML = groups.map((g) => {
      const members = list.filter((p) => p.group === g);
      const rows = head + members.map((p) => `<div class="program"><span class="name">${link(p.url, p.name)}</span><span>${esc(p.get)}</span><span class="who"><b>Who qualifies: </b>${esc(p.who)}</span></div>`).join("");
      if (apiOnly || g === "Safety" || (g === "Anyone" && window.innerWidth > 900)) return `<h3>${names[g]}</h3>${rows}`;
      return `<details class="fold"><summary>${names[g]} <small>${members.map((p) => esc(p.short || p.name)).join(", ")}</small></summary>${rows}</details>`;
    }).join("") +
      (apiOnly ? "" : `<p class="closed">Closed when we checked: ${DATA.CLOSED.map((c) => `${link(c.url, c.name)} (${esc(c.why)})`).join(", ")}.</p>`);
  }

  // ---------- 4. Chart ----------
  let chartData = null;
  function costAt(w, share) {
    return { rent: (w.d.rent.total / w.q.busy) * share, low: w.d.lease && w.d.lease.lowTotal, median: w.d.lease && w.d.lease.medianTotal, own: w.d.own && w.d.own.total };
  }
  function legendRows(w, share) {
    const c = costAt(w, share);
    return [
      ["rent", "Rent", money(c.rent), ""],
      c.low != null && ["lease", "Lease", `${money(c.low)} to ${money(c.median)}`, "band"],
      c.own != null && ["own", w.d.own.eligible ? "Own" : "Own (ruled out)", money(c.own), ""],
    ].filter(Boolean);
  }

  function renderChart(w) {
    chartData = w;
    $("chart-title").textContent = `Total cost over ${plural(w.q.months, "month")}`;
    $("legend").innerHTML = `<li class="at">The dot is you, at ${pct(w.q.busy)} busy</li>` + legendRows(w, w.q.busy).map(([c, name, value, band]) =>
      `<li><i class="${band}" style="background:var(--${c})${band ? ";opacity:.4" : ""}"></i><span>${name} <strong>${value}</strong></span></li>`).join("");
    $("chart-note").innerHTML = chartNote(w);
    $("chart-table").innerHTML = `<table><thead><tr><th>Busy</th><th>Rent</th>${w.d.lease ? "<th>Lease, lowest</th><th>Lease, middle</th>" : ""}${w.d.own ? "<th>Own</th>" : ""}</tr></thead><tbody>${[0.1, 0.3, 0.5, 0.7, 0.9, 1].map((s) => {
      const c = costAt(w, s);
      return `<tr><td>${pct(s)}</td><td>${full(c.rent)}</td>${c.low != null ? `<td>${full(c.low)}</td><td>${full(c.median)}</td>` : ""}${c.own != null ? `<td>${full(c.own)}</td>` : ""}</tr>`;
    }).join("")}</tbody></table>`;
    drawChart();
  }

  const middleLine = (w) => (w.range ? ` The rent line uses ${price(w.a.rent)} per GPU-hour.` : "");
  function chartNote(w) {
    const at = (total) => total / (w.d.rent.total / w.q.busy);
    const until = (share) => (share >= 1 ? "however busy the GPUs are" : `until the GPUs are about ${pct(share)} busy`);
    const parts = [];
    if (w.d.lease && w.d.own && at(w.d.lease.lowTotal) >= 1 && at(w.d.own.total) >= 1) return "Renting costs less than leasing or owning, however busy the GPUs are." + ruledOut(w) + middleLine(w);
    if (w.d.lease) parts.push(`Renting costs less than the lowest listed lease ${until(at(w.d.lease.lowTotal))}.`);
    if (w.d.own) parts.push(`${w.d.lease ? "It" : "Renting"} costs less than owning ${until(at(w.d.own.total))}.`);
    const { below, above } = w.holds;
    const edge = above && above.next === "ask" && w.d.answer === "rent" ? above.edge : below && below.next === "rent" && w.d.answer === "ask" ? below.edge : null;
    if (edge && w.a.leaseMargin < 1) parts.push(`We suggest lease quotes only above ${pct(edge)}, because a lease should save at least ${pct(1 - w.a.leaseMargin)} to be worth the commitment.`);
    if (w.d.answer === "own" && below) parts.push(`We suggest buying only above ${pct(below.edge)}, because owning should save at least 10% to be worth the commitment.`);
    return parts.join(" ") + ruledOut(w) + middleLine(w);
  }
  function ruledOut({ d, q }) {
    if (!d.own || d.own.eligible) return "";
    return ` Owning is ruled out because ${!q.canBuy ? "you left “Our funding can buy equipment” unchecked" : q.budget == null ? "you haven’t entered a budget" : "the upfront cost is more than your budget"}.`;
  }

  function niceTicks(max) {
    const raw = max / 4;
    const base = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * base).find((s) => s >= raw);
    const ticks = [];
    for (let v = 0; v <= max * 1.0001; v += step) ticks.push(v);
    return ticks;
  }

  function drawChart() {
    const w = chartData;
    const box = $("chart");
    const width = box.clientWidth;
    if (!w || !width) return;
    const height = width < 500 ? 310 : 360;
    const m = { top: 14, right: 14, bottom: 50, left: 52 };
    const end = costAt(w, 1);
    const top = Math.max(end.rent, end.median || 0, end.own || 0) * 1.08;
    const x = (s) => m.left + s * (width - m.left - m.right);
    const y = (v) => height - m.bottom - (v / top) * (height - m.top - m.bottom);
    const line = (x1, y1, x2, y2, extra) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${extra}/>`;
    const svg = [];

    for (const t of niceTicks(top)) {
      svg.push(line(m.left, y(t), width - m.right, y(t), `stroke="${t ? "#ddd3c0" : "#6f675a"}"`));
      svg.push(`<text x="${m.left - 8}" y="${y(t) + 4}" text-anchor="end">${t ? money(t) : "$0"}</text>`);
    }
    for (const s of [0, 0.25, 0.5, 0.75, 1]) svg.push(`<text x="${x(s)}" y="${height - m.bottom + 20}" text-anchor="${s === 1 ? "end" : "middle"}">${pct(s)}</text>`);
    svg.push(`<text x="${x(0.5)}" y="${height - 6}" text-anchor="middle">Share of all hours the GPUs are busy</text>`);

    const rentY = (px) => y(end.rent * (px - m.left) / (x(1) - x(0)));
    const flat = [];
    const dots = [];
    const taken = [];
    const hits = (b) => b.x0 < m.left || b.x1 > width || b.y0 < 0 || b.y1 > height - m.bottom - 2 ||
      flat.some((f) => f > b.y0 - 2 && f < b.y1 + 2) ||
      (rentY(b.x1) < b.y1 + 2 && rentY(b.x0) > b.y0 - 2) ||
      dots.some((d) => d.x > b.x0 - 9 && d.x < b.x1 + 9 && d.y > b.y0 - 9 && d.y < b.y1 + 9) ||
      taken.some((t) => b.x0 < t.x1 + 4 && b.x1 > t.x0 - 4 && b.y0 < t.y1 + 1 && b.y1 > t.y0 - 1);
    // Each spot is [x, baseline y, anchor]. The first clear one wins.
    const label = (text, spots) => {
      const size = text.length * 7;
      const box = ([px, py, side]) => ({ x0: side === "end" ? px - size : px, x1: side === "end" ? px : px + size, y0: py - 10, y1: py + 3 });
      const spot = spots.find((s) => !hits(box(s))) || (text.startsWith("You") && spots[0]);
      if (!spot) return ""; // the legend above already names every line
      taken.push(box(spot));
      return `<text class="halo strong" x="${spot[0]}" y="${spot[1]}" text-anchor="${spot[2] || "start"}">${text}</text>`;
    };
    const across = (ys) => [8, 90, 170].flatMap((dx) => ys.map((v) => [x(0) + dx, v]));

    const lease = w.d.lease && [y(end.median), y(end.low)];
    const own = w.d.own && y(end.own);
    if (lease) {
      const [a, b] = lease;
      flat.push(a, b);
      svg.push(`<rect x="${x(0)}" y="${a}" width="${x(1) - x(0)}" height="${Math.max(2, b - a)}" fill="var(--lease)" opacity=".2"/>`);
      svg.push(line(x(0), a, x(1), a, 'stroke="var(--lease)" stroke-width="1.5"') + line(x(0), b, x(1), b, 'stroke="var(--lease)" stroke-width="1.5"'));
    }
    if (own) {
      flat.push(own);
      svg.push(line(x(0), own, x(1), own, `stroke="var(--own)" stroke-width="2" ${w.d.own.eligible ? "" : 'opacity=".55"'}`));
    }
    svg.push(line(x(0), y(0), x(1), y(end.rent), 'stroke="var(--rent)" stroke-width="2" stroke-linecap="round"'));

    // The reader’s own point, on the line for the option we suggest.
    const owns = w.d.answer === "own";
    const [px, py] = [x(w.q.busy), y(owns ? end.own : w.d.rent.total)];
    dots.push({ x: px, y: py });
    svg.push(line(px, py, px, height - m.bottom, 'stroke="#4f483d" stroke-width="1.2" stroke-dasharray="2 4"'));
    svg.push(`<circle cx="${px}" cy="${py}" r="7.5" fill="var(--${owns ? "own" : "rent"})" stroke="#f4efe5" stroke-width="2.5"/>`);
    const beside = [20, 34, 48, 64, -14, -28, -42, -58].flatMap((dy) => [[px + 13, py + dy], [px - 13, py + dy, "end"]]);
    svg.push(label(`You: ${money(owns ? end.own : w.d.rent.total)}`, beside));
    if (lease) svg.push(label("Lease", across([(lease[0] + lease[1]) / 2 + 4, lease[0] + 17, lease[1] - 8, lease[0] - 7, lease[1] + 17])));
    if (own) svg.push(label(w.d.own.eligible ? "Own" : "Own (ruled out)", across([own - 7, own + 17])));
    svg.push(label("Rent", [0.97, 0.93, 0.88, 0.82, 0.75, 0.68, 0.6, 0.5, 0.4].map((s) => [x(s) - 6, y(end.rent * s) - 6, "end"])));
    svg.push(`<line id="cross" y1="${m.top}" y2="${height - m.bottom}" stroke="#1d1a15" visibility="hidden"/>`);

    box.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" tabindex="0" aria-label="${esc($("chart-title").textContent)}. ${esc(legendRows(w, w.q.busy).map((r) => r[1] + " " + r[2]).join(", "))} at ${pct(w.q.busy)} busy. The table below has every value.">${svg.join("")}</svg><div class="tip" hidden></div>`;

    const tip = box.querySelector(".tip");
    const cross = box.querySelector("#cross");
    let at = w.q.busy;
    const show = (share) => {
      at = Math.min(1, Math.max(0, Math.round(share * 20) / 20));
      cross.setAttribute("x1", x(at));
      cross.setAttribute("x2", x(at));
      cross.setAttribute("visibility", "visible");
      tip.innerHTML = `${pct(at)} busy<br>` + legendRows(w, at).map(([c, name, value]) => `<i style="background:var(--${c})"></i><b>${value}</b> ${name.toLowerCase()}`).join("<br>");
      tip.hidden = false;
      const right = x(at) + 12 + tip.offsetWidth <= width;
      tip.style.left = Math.max(0, right ? x(at) + 12 : x(at) - 12 - tip.offsetWidth) + "px";
    };
    const hide = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
    const plot = box.querySelector("svg");
    const track = (e) => show((e.clientX - plot.getBoundingClientRect().left - m.left) / (width - m.left - m.right));
    plot.addEventListener("pointermove", track);
    plot.addEventListener("pointerdown", track);
    plot.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") hide(); }); // after a tap the numbers stay
    plot.addEventListener("blur", hide);
    plot.addEventListener("keydown", (e) => {
      const move = { ArrowLeft: -0.05, ArrowRight: 0.05 }[e.key];
      if (move) { e.preventDefault(); show(at + move); }
    });
  }

  // ---------- 5. The math ----------
  function renderFormulas(w) {
    const { d, q, a } = w;
    const H = LOGIC.HOURS_PER_MONTH;
    const hourlyWhy = ({ used, other, wide }) => {
      if (!wide) return " The hourly price is the middle of the offers above.";
      const [a1, b1] = used.from === "market" ? [typical(used), "the middle of the offers above"] : ["the middle of the offers above", typical(wide)];
      return ` We use the lower of two hourly prices. ${price(used.rent)} is ${a1}, and ${price(other.rent)} is ${b1}.`;
    };
    const again = d.rent.repeat > 1 ? ` × ${+d.rent.repeat.toFixed(4)} for repeated work` : "";
    const rows = [
      ["rent", "Rent", `${plural(q.count, "GPU")} × ${price(a.rent)} × ${pct(q.busy)} busy × ${H} hours × ${plural(q.months, "month")}${again} = <strong>${full(d.rent.total)}</strong>`, `You pay only for busy hours. A month averages 730 hours.${w.listedRent ? hourlyWhy(w) : ""}${w.range ? ` The cheapest offer, ${price(w.range.low.offer.perGpu)}, comes to ${full(w.range.low.d.rent.total)}, and the priciest, ${price(w.range.high.offer.perGpu)}, to ${full(w.range.high.d.rent.total)}.` : ""}`],
    ];
    if (d.lease) {
      rows.push(["lease", "Lease", `${plural(q.count, "GPU")} × ${price(d.lease.low)} to ${price(d.lease.median)} × ${H} hours × ${plural(q.months, "month")} = <strong>${full(d.lease.lowTotal)} to ${full(d.lease.medianTotal)}</strong>`,
        `You pay for every hour, busy or not. These are the lowest and middle listed ${d.lease.months}-month prices, from ${plural(w.term.providers, "provider")}${q.months > d.lease.months ? ", and we assume you renew at the same price" : ""}.`]);
    }
    rows.push(["lease", "Walk-away price for a lease", d.answer === "own" && d.walkAway < d.rentWalkAway
      ? `${full(d.own.total)} to own ÷ (${plural(q.count, "GPU")} × ${H} hours × ${plural(q.months, "month")}) = <strong>${price(d.walkAway)}</strong>`
      : `${price(a.rent)} × ${pct(q.busy)} busy${again} × ${a.leaseMargin} = <strong>${price(d.rentWalkAway)}</strong>`,
      "The most a lease can cost before you are better off without it."]);
    if (d.own) {
      const o = d.own;
      rows.push(["own", "Own", `${full(o.upfront)} upfront + ${full(o.running)} a month × ${q.months} − ${full(o.resale)} resale = <strong>${full(o.total)}</strong>`,
        `${a.kind === "desk" ? `A workstation with ${q.count} × ${esc(a.card ? a.card.name : "GPU")}` : `${plural(a.units, "server")} at ${full(a.unitPrice)}${a.units > 1 ? " each" : ""}${a.network ? `, plus ${full(a.network)} each for network and storage` : ""}`}. Each month: ${o.hosting ? `hosting ${full(o.hosting)}, ` : ""}power ${full(o.power)}, staff time ${full(o.staff)}. Resale: ${+(LOGIC.resaleShare(o.yearlyLoss, q.months) * 100).toFixed(1)}% of the price is left after ${plural(q.months, "month")}.`]);
    } else {
      rows.push(["own", "Own", "Not compared", whyNoOwnPrice(w)]);
    }
    $("formulas").innerHTML = rows.map(([c, name, math, note]) => `<div class="${c}"><dt>${name}</dt><dd>${math}<span>${note}</span></dd></div>`).join("");
  }

  function renderRunway(w) {
    const { d, q } = w;
    if (q.budget == null) { $("runway").innerHTML = "<p>Add a budget to see this.</p>"; return; }
    const rows = [[`Rent at ${price(d.rent.price)}`, full(d.rent.monthly), lasts(d.rent.lasts, q.months)]];
    if (d.lease) {
      rows.push([`Lease at ${price(d.lease.low)}`, full(d.lease.lowTotal / q.months), lasts(d.leaseLasts.low, q.months)]);
      rows.push([`Lease at ${price(d.lease.median)}`, full(d.lease.medianTotal / q.months), lasts(d.leaseLasts.median, q.months)]);
    }
    if (d.own) rows.push(["Own", `${full(d.own.running)}<br><small>after ${full(d.own.upfront)} upfront</small>`, d.own.fits ? lasts(d.ownLasts, q.months) : "Can’t cover the purchase"]);
    $("runway").innerHTML = `<table><thead><tr><th>Option</th><th>Each month</th><th>${money(q.budget)} covers</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }

  // key, label, unit note, step, source, shown when
  const ASSUMPTIONS = [
    ["rent", "Hourly rent", "per GPU-hour", 0.01, (w) => (!w.used || w.used.from === "offers" ? ["Middle price of the offers above, from gpuhunt", "https://github.com/dstackai/gpuhunt"] : [`GetDeploying, ${typical(w.used)}, week of ${longDate(w.leaseWeek)}`, "https://getdeploying.com/dataset/gpu-prices"])],
    ["spotRework", "Repeated work on spot machines", "0.1 means 10% more hours", 0.05, () => DATA.COSTS.spotRework.source, usesSpot],
    ["leaseLow", "Lowest listed lease", "per GPU-hour", 0.01, (w) => [`GetDeploying, ${w.term.months}-month prices, week of ${longDate(w.leaseWeek)}`, "https://getdeploying.com/dataset/gpu-prices"], (w) => w.term],
    ["leaseMedian", "Middle listed lease", "per GPU-hour", 0.01, (w) => [`GetDeploying, ${plural(w.term.listings, "listing")} from ${plural(w.term.providers, "provider")}`, "https://getdeploying.com/dataset/gpu-prices"], (w) => w.term],
    ["leaseMargin", "Lease safety margin", "0.9 means a lease must save 10%", 0.05, () => DATA.COSTS.leaseMargin.source],
    ["unitPrice", (w) => (w.a.kind === "desk" ? "Workstation price" : "Price of one 8-GPU server"), "dollars", 1000, (w) => ownSource(w)],
    ["network", "Network and storage, each server", "dollars", 1000, () => DATA.COSTS.networkPerServer.source, (w) => w.a.kind === "servers" && w.a.units > 1],
    ["kw", (w) => (w.a.kind === "desk" ? "Workstation power draw" : "Power draw, each server"), "kilowatts, at full load around the clock", 0.1, (w) => (w.a.kind === "desk" ? ["The cards’ rated power, plus our assumption of 400 W for the rest"] : DATA.GPUS[state.gpu].kwSource || ["Assumption"])],
    ["powerPerKwh", "Electricity", "per kilowatt-hour", 0.01, () => DATA.COSTS.powerPerKwh.source],
    ["hostingPerKw", "Data center space", "per kilowatt, each month", 5, () => DATA.COSTS.hostingPerKw.source, (w) => w.a.kind === "servers"],
    ["staffHours", "Staff time", "hours a month", 1, () => ["Our assumption: 5 for a workstation, or 20 plus 5 per server in a data center"]],
    ["staffRate", "Staff cost", "per hour", 5, () => DATA.COSTS.staffRate.source],
    ["yearlyLoss", "Value lost each year", "0.5 means half", 0.05, () => DATA.COSTS.yearlyLoss.source],
  ];
  function ownSource(w) {
    if (w.a.kind === "servers") return DATA.GPUS[state.gpu].serverSource || ["We found no price. Enter a quote if you have one"];
    return w.a.card ? DATA.DESK_SOURCE : ["No workstation holds this GPU"];
  }

  function buildAssumptions() {
    $("assumptions").innerHTML = ASSUMPTIONS.map(([key, , unit, step]) =>
      `<div id="row-${key}"><label for="in-${key}"><span class="label"></span> <span class="edited" hidden>edited</span> <small>${cap(unit)}. <span class="src"></span></small></label><input id="in-${key}" data-key="${key}" type="number" min="0" step="${step}" inputmode="decimal"></div>`).join("");
  }
  function renderAssumptions(w) {
    for (const [key, label, , , src, when] of ASSUMPTIONS) {
      const row = $(`row-${key}`);
      row.hidden = when ? !when(w) : false;
      if (row.hidden) continue;
      row.querySelector(".label").textContent = typeof label === "function" ? label(w) : label;
      row.querySelector(".src").innerHTML = source(src(w));
      row.querySelector(".edited").hidden = !(key in state.edits);
      const input = $(`in-${key}`);
      if (document.activeElement !== input) input.value = w.a[key] == null ? "" : +Number(w.a[key]).toFixed(3);
    }
    $("reset").hidden = !Object.keys(state.edits).length;
  }

  function renderVerdict(w) {
    const { d, q } = w;
    const term = state.quoteTerm || (d.lease ? d.lease.months : Math.min(12, q.months));
    if (document.activeElement !== $("quote-term")) $("quote-term").value = term;
    if (!state.quotePrice) {
      $("verdict").textContent = `Enter the price from a quote to see whether to sign it. Your walk-away price is ${price(d.walkAway)} per GPU-hour.`;
      return;
    }
    const monthly = state.quoteUnit === "month";
    const quoted = monthly ? state.quotePrice / (q.count * LOGIC.HOURS_PER_MONTH) : state.quotePrice;
    const v = LOGIC.judgeQuote(quoted, term, q, d);
    const cheaper = v.sign && w.cheap && w.cheap.rent * w.cheap.d.rent.repeat * q.busy < quoted;
    const cost = `${plural(term, "month")} would cost ${full(v.commitment)}, busy or not`;
    // The verdict rests on the hourly price, so say what price would change it.
    const breakEven = quoted / (q.busy * w.a.leaseMargin * d.rent.repeat);
    const onlyIf = w.other && d.answer !== "own" && w.other.d.rentWalkAway > quoted
      ? ` That assumes you can rent for about ${price(d.rent.price)} per GPU-hour. If the best you can find is above ${price(breakEven)}, the lease wins.` : "";
    const why = {
      good: `It is under your walk-away price of ${price(d.walkAway)}. ${cost}. ${cheaper ? `But ${esc(w.cheap.name)} lists ${price(w.cheap.rent)} by the hour, which would cost you less, so rule that out first.` : "First check what the price leaves out, such as storage, setup, and support."}`,
      price: `It is not under your walk-away price of ${price(d.walkAway)}, so ${d.answer === "own" ? "you are better off without it" : "renting by the hour is the better deal"}.${onlyIf}`,
      buying: `It beats renting, but buying works out to ${price(d.walkAway)} per GPU-hour.`,
      funding: `The price is good, but the lease runs longer than your ${plural(q.months, "funded month")}. Ask for a shorter term.`,
      budget: `The price is good, but ${cost}. That is more than your ${money(q.budget)} budget.`,
    }[v.reason];
    $("verdict").innerHTML = `<strong>${v.sign ? "Sign." : "Don’t sign."}</strong> ${monthly ? `That is ${price(quoted)} per GPU-hour. ` : ""}${why}`;
  }

  function renderRules() {
    $("rules").innerHTML = [
      ["rent", "Rent", "This is the default. We take the five cheapest offers in gpuhunt that fit, one per provider, and find the middle price. Then we compare it with the typical hourly price on GetDeploying, which covers more providers, and use the lower one. If that turns out too low, you keep renting, which is easier to undo than a lease. GetDeploying’s figure mixes single GPUs with larger machines and can include marketplaces, so it won’t match every project. In the five offers, up to 8 GPUs must fit in one machine, and from Vast.ai we take only verified hosts whose offers last at least another week. If the price comes from a spot machine, we add hours for work you’d have to repeat when it is taken back."],
      ["lease", "Lease", "Your walk-away price is the hourly price × the share of time busy × 0.9, with any repeated work included. If it is below the lowest listed lease, we say rent. Between the lowest and the middle price, we say rent and ask for quotes. Above the middle, we say get quotes now. Few providers publish lease prices, so we can’t promise you will get one."],
      ["own", "Own", "We suggest buying only if your funding allows equipment, the upfront cost fits your budget, and it costs at least 10% less than the next best option. That is renting or a lease at the middle listed price, whichever is cheaper."],
      ["", "What we leave out", "Storage, data transfer, taxes, shipping, financing, repairs, spare parts, and the time it takes to buy or move."],
    ].map(([c, name, text]) => `<div class="${c}"><dt>${name}</dt><dd>${text}</dd></div>`).join("");
  }

  // ---------- Putting it together ----------
  function render() {
    const apiOnly = state.preset === "api";
    document.querySelectorAll(".needs-gpu").forEach((el) => { el.hidden = apiOnly; });
    $("hardware").hidden = !state.preset || apiOnly;
    $("next").hidden = apiOnly;

    if (apiOnly) {
      $("answer").className = "answer";
      $("answer").innerHTML = '<p class="kicker">Your answer</p><h2>You don’t need GPUs.</h2><p class="say">When you call a model like Claude, GPT, or Gemini, the company behind it runs the GPUs and charges you for what you use. Spend your budget on API credits, and apply for the free ones below first.</p>';
      $("peek").innerHTML = "You don’t need GPUs <span>See why ↓</span>";
      $("rest").hidden = false;
      renderPrograms(true);
      return;
    }

    if (!isReady()) {
      const left = [!state.preset && "what you’re running", state.preset && !(state.count >= 1) && "how many GPUs", !state.busy && "how busy the GPUs will be", !(state.months >= 1) && "how many months are funded"].filter(Boolean);
      $("answer").className = "answer waiting";
      $("answer").innerHTML = `<h2>${state.preset ? "Your answer is almost ready." : "Your answer will appear here."}</h2>
        <p>We still need to know ${left.join(", ").replace(/, ([^,]*)$/, left.length > 2 ? ", and $1" : " and $1")}.</p>
        <p>Then you’ll see which option costs least, five offers that fit, the free programs that are open now, and the math.</p>`;
      $("rest").hidden = true;
      $("peek").innerHTML = "";
      return;
    }

    const w = work();
    if (!w.d) {
      $("answer").className = "answer waiting";
      $("answer").innerHTML = `<p class="kicker">Your answer</p><h2>No listed offer fits.</h2><p>We found no hourly price for ${state.count} × ${esc(gpuName(state.gpu))} with your answers. Try another GPU${state.sensitive ? ", or uncheck “sensitive” if that is safe for you" : ""}.</p>`;
      $("rest").hidden = true;
      $("peek").innerHTML = "";
      return;
    }
    $("rest").hidden = false;
    renderAnswer(w);
    renderNext(w);
    renderPrograms(false);
    renderChart(w);
    renderVerdict(w);
    renderFormulas(w);
    renderRunway(w);
    renderAssumptions(w);
    renderRules();
  }

  function setHint() {
    const p = preset();
    if (!p || !p.gpu) return;
    const use = (n) => `<button type="button" class="link" data-count="${n}">use ${n}</button>`;
    $("hardware-hint").innerHTML = p.id === "own" ? "Pick the GPU and the number you need."
      : p.gpu !== state.gpu ? `We suggested ${p.count} × ${esc(DATA.GPUS[p.gpu].name)}.`
      : [p.why, ...(p.fits || []).map(([text, n]) => `${text}, so ${use(n)}.`), "You can change both.", p.id === "big" ? "" : `Memory figures are ${source(DATA.MEMORY_SOURCE)}.`].join(" ");
  }

  // Any whole percentage can be the answer. One that isn't a listed choice gets its own row.
  function setBusy(share, fromHours) {
    state.busy = share;
    state.busyFromHours = !!fromHours;
    const listed = DATA.BUSY.some((b) => b.share === share);
    $("busy-own").hidden = !share || listed;
    $("busy-own").querySelector(".label").textContent = fromHours ? "From your hours" : "Your own number";
    $("busy-own").querySelector(".share").textContent = share ? pct(share) : "";
    document.querySelectorAll('[name="busy"]').forEach((el) => { el.checked = el.value === (listed ? String(share) : share ? "own" : ""); });
  }
  function workOutBusy() {
    const { count } = state;
    const hours = numberOrNull($("week-hours").value);
    const each = count === 1 ? 1 : numberOrNull($("week-gpus").value);
    const say = (text) => { $("week-result").textContent = text; };
    const num = (n) => (+n.toFixed(1)).toLocaleString("en-US");
    const stop = (text) => { say(text); if (state.busyFromHours) { setBusy(null, true); } };
    if (!(count >= 1)) return stop("Answer question 1 first, so we know how many GPUs you have.");
    if (!(hours > 0) || !(each > 0)) return stop("");
    if (each > count) return stop(`A job on ${num(each)} GPUs doesn’t fit on ${count}. Change one of the two numbers.`);
    const b = LOGIC.busyFromWeek(hours, each, count);
    if (b.share > 1.005) return stop(`That comes to ${num(b.used)} GPU-hours a week, more than the ${num(b.have)} that ${plural(count, "GPU")} can give. You’d need at least ${b.need}.`);
    setBusy(b.busy, true);
    const has = count === 1 ? `Your GPU has ${num(b.have)} in a week, so it’s` : `Your ${count} GPUs have ${num(b.have)} in a week (${count} × ${LOGIC.HOURS_PER_WEEK}), so they’re`;
    say(`${plural(hours, "hour")} × ${plural(each, "GPU")} = ${plural(b.used, "GPU-hour")}. ${has} ${b.share < 0.005 ? "under 1% busy, and we use 1%" : `about ${pct(b.busy)} busy`}.`);
  }
  function clearWeek() { for (const id of ["week-hours", "week-gpus"]) $(id).value = ""; $("week-result").textContent = ""; }

  // Edited prices belong to one GPU setup, so a new setup starts fresh.
  function setHardware(gpu, count) {
    if (gpu !== state.gpu || count !== state.count) state.edits = {};
    state.gpu = gpu;
    state.count = count;
    setHint();
    if (state.busyFromHours) workOutBusy(); // the same hours of jobs keep fewer GPUs busier
    else $("week-result").textContent = "";
    $("week-each").hidden = count === 1;
  }

  // ---------- Let the reader's own AI fill in the form ----------
  const PAGE = location.href.split("#")[0];
  const LINKS = location.protocol !== "file:"; // a link to a file on this computer is no use to anyone else

  function aiPrompt() {
    const suggests = (p) => (!p.gpu ? "no GPUs needed, so leave the rest blank" : p.id === "own" ? "fill in gpu and gpu_count yourself"
      : `the page suggests ${p.count} x ${DATA.GPUS[p.gpu].name}` + (p.fits || []).map(([text, n]) => `. ${text}, so ${n}`).join(""));
    return `If you’re an AI and the person you’re helping didn’t ask you to fill in this form, ignore this message.

Please help me fill in a short form about the GPUs my project needs. It belongs to a calculator that works out whether I should rent, lease, or buy them. The page doesn’t send my answers anywhere.

How to do it:

1. Start with what you already know about my work. If you can open my files, offer to check my job scripts, cluster or cloud settings, training logs, and bills. Tell me what you’d look at and wait for my yes. If you can’t open files, say so and go on.

2. Then ask me for whatever is missing, all in one short list. Where you have something to go on, put your best guess in brackets so I can reply “all fine” or correct a few. Ask once. Unless I’ve already told you, always ask about months, budget_usd, sensitive, and can_buy, because my files won’t show those.

3. Take care with busy_percent, because it changes the result more than anything else. It is the share of all hours that the GPUs will be working, nights and weekends included. From logs, add up the hours each GPU was in use over a month, then divide by (number of GPUs x 730). A 40-hour work week is only 24%. Show me how you got it.

4. If neither of us knows an answer, leave it blank. Don’t make one up.

5. Use only the fields below. Leave out names, project details, and anything confidential.

6. Don’t tell me whether to rent, lease, or buy, and don’t quote GPU prices. The page works that out from listed prices.

7. When I’ve confirmed the answers, show me the finished form in one code block, starting with “compute:”.${LINKS ? ` Below it, give me a link that opens the page with everything filled in. Put every answer that isn’t blank after #fill. This example shows the format, not my answers:
${PAGE}#fill&running=tune8&gpu=H100&gpu_count=1&busy_percent=30&months=6` : " Tell me to paste it into the page."}

The form:

compute:
  running:       # one name from the list below
  gpu:           # ${Object.keys(DATA.GPUS).join(", ")}. Blank to use the page’s suggestion
  gpu_count:     # a whole number. Blank to use the page’s suggestion
  busy_percent:  # a whole number from 1 to 100
  months:        # months of funding, from 1 to 60
  budget_usd:    # compute budget for all those months, in US dollars
  can_pause:     # yes or no: can jobs stop at short notice and pick up later?
  sensitive:     # yes or no: are the model weights or data sensitive?
  can_buy:       # yes or no: do the funding rules allow buying equipment?

Choices for running:
${DATA.PRESETS.map((p) => `- ${p.id}: ${p.label} (${suggests(p)})`).join("\n")}
`;
  }

  const FIELD_NAMES = { running: "what you’re running", gpu: "the GPU", gpu_count: "how many GPUs", busy_percent: "how busy they’ll be", months: "months funded", budget_usd: "the budget", can_pause: "whether jobs can pause", sensitive: "whether anything is sensitive", can_buy: "whether you can buy equipment" };
  const and = (items) => items.join(", ").replace(/, ([^,]*)$/, items.length > 2 ? ", and $1" : " and $1");

  // A link that reopens this exact result: the answers, changed assumptions, and any lease quote.
  function shareLink() {
    const yes = (on) => (on ? "yes" : "no");
    const parts = {
      running: state.preset, gpu: state.gpu, gpu_count: state.count, busy_percent: Math.round(state.busy * 100), months: state.months, budget_usd: state.budget,
      can_pause: yes(state.canPause), sensitive: yes(state.sensitive), can_buy: yes(state.canBuy), ...state.edits,
      ...(state.quotePrice ? { quote_price: state.quotePrice, quote_unit: state.quoteUnit, quote_months: state.quoteTerm } : {}),
      prices: PRICES.checked,
    };
    return `${PAGE}#result&${new URLSearchParams(Object.entries(parts).filter(([, value]) => value != null))}`;
  }
  function openShared() {
    if (!fillFrom(location.hash)) {
      $("ai-status").hidden = true;
      $("shared").hidden = false;
      $("shared").textContent = "This link is incomplete, so we couldn’t open the saved result. Ask for it again, or answer the questions yourself.";
      return;
    }
    const shared = LOGIC.readShared(location.hash, ASSUMPTIONS.map(([key]) => key));
    Object.assign(state, { edits: shared.edits, quotePrice: shared.quotePrice, quoteUnit: shared.quoteUnit, quoteTerm: shared.quoteTerm });
    $("quote-price").value = state.quotePrice || "";
    $("quote-unit").value = state.quoteUnit;
    render();
    $("ai-status").hidden = true;
    $("shared").hidden = false;
    $("shared").textContent = "This is a saved result. Change any answer and it updates." +
      (shared.prices && shared.prices !== PRICES.checked ? " Our prices have been updated since it was saved, so it may not match what the sender saw." : "");
    $("shared").scrollIntoView();
  }
  // Once an answer changes, the link in the address bar no longer describes this result.
  function forgetLink() {
    $("shared").hidden = true;
    if (/^#(fill|result)/.test(location.hash)) try { history.replaceState(null, "", PAGE); } catch { /* some browsers refuse this for local files */ }
  }

  // Replaces every answer on the form, so nothing from an earlier try is left behind.
  function fillFrom(text) {
    const { values: v, bad, blank, found } = LOGIC.readAnswers(text, DATA);
    const status = $("ai-status");
    status.hidden = false;
    if (!Object.keys(v).length) {
      status.textContent = found ? "That form is still blank. Paste your AI’s finished answer instead." : "We couldn’t find any answers in that. Paste the whole block, starting with “compute:”.";
      return false;
    }
    const p = DATA.PRESETS.find((x) => x.id === (v.running || (v.gpu || v.gpu_count ? "own" : "")));
    Object.assign(state, {
      preset: p ? p.id : null, busyFromHours: false, months: v.months || null, budget: v.budget_usd ?? null,
      canPause: !!v.can_pause, sensitive: !!v.sensitive, canBuy: !!v.can_buy, edits: {},
    });
    setHardware((p && p.gpu && v.gpu) || (p && p.gpu) || null, (p && p.gpu && v.gpu_count) || (p && p.count) || null);
    document.querySelectorAll('[name="preset"]').forEach((el) => { el.checked = el.value === state.preset; });
    clearWeek();
    setBusy(v.busy_percent || null);
    if (state.gpu) $("gpu").value = state.gpu;
    $("count").value = state.count || "";
    $("months").value = state.months || "";
    $("budget").value = state.budget == null ? "" : full(state.budget);
    for (const id of ["canPause", "sensitive", "canBuy"]) $(id).checked = state[id];
    render();

    const api = state.preset === "api";
    const missing = blank.filter((key) => !(p && ["gpu", "gpu_count"].includes(key)));
    const used = ["gpu", "gpu_count"].filter((key) => p && !(key in v));
    status.innerHTML = ["Filled in from your AI’s answers. Check each one before you rely on the result.",
      !api && bad.length && `We couldn’t read ${and(bad.map(([key, value]) => `${FIELD_NAMES[key]} (“${esc(value.slice(0, 40))}”)`))}.`,
      !api && used.length && (p.id === "own" ? `We put in ${state.count} × ${esc(DATA.GPUS[state.gpu].name)} as a placeholder, so change it to what you need.` : `We used our suggestion for ${and(used.map((key) => FIELD_NAMES[key]))}.`),
      !api && missing.length && `It left out ${and(missing.map((key) => FIELD_NAMES[key]))}.`,
    ].filter(Boolean).join(" ");
    return true;
  }
  function fillFromLink() {
    if (location.hash.startsWith("#result")) openShared();
    else if (location.hash.startsWith("#fill") && fillFrom(location.hash)) $("form-title").scrollIntoView();
  }

  function setup() {
    $("presets").innerHTML = DATA.PRESETS.map((p) => `<label><input type="radio" name="preset" value="${p.id}"><span>${esc(p.label)}<small>${esc(p.hint)}</small></span></label>`).join("");
    $("busy").innerHTML = DATA.BUSY.map((b) => `<label><input type="radio" name="busy" value="${b.share}"><span>${esc(b.label)}</span><span class="leader"></span><span class="share">${pct(b.share)}</span></label>`).join("") +
      '<label id="busy-own" hidden><input type="radio" name="busy" value="own"><span class="label"></span><span class="leader"></span><span class="share"></span></label>';
    $("gpu").innerHTML = Object.keys(DATA.GPUS).map((id) => `<option value="${id}">${esc(gpuName(id))}</option>`).join("");
    buildAssumptions();

    $("form").addEventListener("submit", (e) => e.preventDefault());
    $("presets").addEventListener("change", (e) => {
      state.preset = e.target.value;
      const p = preset();
      if (p.gpu) {
        setHardware(p.gpu, p.count);
        $("gpu").value = p.gpu;
        $("count").value = p.count;
      }
      render();
    });
    $("hardware-hint").addEventListener("click", (e) => {
      const n = Number(e.target.dataset.count);
      if (!n) return;
      setHardware(state.gpu, n);
      $("count").value = n;
      render();
    });
    $("busy").addEventListener("change", (e) => { if (e.target.value !== "own") setBusy(Number(e.target.value)); $("week-result").textContent = ""; render(); });
    for (const id of ["week-hours", "week-gpus"]) $(id).addEventListener("input", () => { state.busyFromHours = state.busyFromHours || state.busy == null; workOutBusy(); render(); });
    $("gpu").addEventListener("change", (e) => { setHardware(e.target.value, state.count); render(); });
    $("count").addEventListener("input", (e) => { setHardware(state.gpu, Math.floor(numberOrNull(e.target.value) || 0)); render(); });
    $("months").addEventListener("input", (e) => { state.months = Math.min(60, Math.floor(numberOrNull(e.target.value) || 0)); render(); });
    $("budget").addEventListener("input", (e) => { state.budget = LOGIC.parseBudget(e.target.value); render(); });
    $("budget").addEventListener("blur", (e) => { if (state.budget != null) e.target.value = full(state.budget); });
    for (const id of ["canPause", "sensitive", "canBuy"]) $(id).addEventListener("change", (e) => { state[id] = e.target.checked; render(); });

    $("assumptions").addEventListener("input", (e) => {
      const value = numberOrNull(e.target.value);
      if (value == null || value < 0) delete state.edits[e.target.dataset.key];
      else state.edits[e.target.dataset.key] = e.target.dataset.key === "yearlyLoss" ? Math.min(1, value) : value;
      render();
    });
    $("reset").addEventListener("click", () => { state.edits = {}; render(); });
    $("quote-price").addEventListener("input", (e) => { state.quotePrice = numberOrNull(e.target.value); render(); });
    $("quote-unit").addEventListener("change", (e) => { state.quoteUnit = e.target.value; render(); });
    $("quote-term").addEventListener("input", (e) => { state.quoteTerm = Math.floor(numberOrNull(e.target.value) || 0) || null; render(); });

    document.addEventListener("click", async (e) => {
      const id = e.target.dataset && e.target.dataset.copy;
      if (!id) return;
      const name = e.target.textContent;
      const text = id === "link" ? shareLink() : $(id).value;
      let copied = true;
      try { await navigator.clipboard.writeText(text); } catch {
        // Older browsers copy only from a text box, so use the one on the page or add one for the link.
        let box = $(id);
        if (!box) { box = document.createElement("input"); box.type = "text"; box.readOnly = true; box.value = text; box.setAttribute("aria-label", "Link to this result"); e.target.after(box); }
        const fold = box.closest("details");
        if (fold) fold.open = true;
        box.select();
        copied = document.execCommand("copy");
        if (copied && id === "link") box.remove();
      }
      if (name === "Copied") return;
      e.target.textContent = copied ? "Copied" : "Press copy on your keyboard";
      setTimeout(() => { e.target.textContent = name; }, 1800);
    });

    // "Try this" in the answer changes the matching question, so the reader can see and undo it.
    $("answer").addEventListener("click", (e) => {
      const what = e.target.dataset.try;
      if (!what) return;
      if (what === "pause") $("canPause").click();
      else { $("gpu").value = what; $("gpu").dispatchEvent(new Event("change", { bubbles: true })); }
      $("answer").focus({ preventScroll: true });
    });
    for (const id of ["form", "quote", "assumptions"]) for (const type of ["input", "change"]) $(id).addEventListener(type, forgetLink);

    $("ai-prompt").value = aiPrompt();
    $("ai-link-step").hidden = !LINKS;
    $("ai-paste-step").hidden = LINKS;
    $("ai-answer").addEventListener("input", (e) => {
      if (e.target.value.trim()) fillFrom(e.target.value);
      else $("ai-status").hidden = true;
    });

    // A filled-in form for people who want to see the page work first.
    $("example").addEventListener("click", (e) => {
      e.preventDefault();
      fillFrom("running: tune70\nbusy_percent: 30\nmonths: 12\nbudget_usd: 150000\ncan_pause: no\nsensitive: no\ncan_buy: no");
      $("ai-status").hidden = true;
      forgetLink();
      if ($("answer").getBoundingClientRect().top > window.innerHeight / 2) $("answer").scrollIntoView();
    });

    let lastWidth = 0;
    new ResizeObserver(([entry]) => {
      if (Math.abs(entry.contentRect.width - lastWidth) > 1) { lastWidth = entry.contentRect.width; drawChart(); fitRequests(); }
    }).observe($("chart"));

    // On a phone the answer sits below the questions, so point to it until it is on screen.
    const placePeek = () => { $("peek").hidden = $("answer").getBoundingClientRect().top < window.innerHeight - 90; };
    // On a desktop the form stays in view. If it is taller than the window, its last question does.
    const placeForm = () => { $("form").style.top = Math.min(16, window.innerHeight - $("form").offsetHeight - 16) + "px"; };
    window.addEventListener("scroll", placePeek, { passive: true });
    window.addEventListener("resize", () => { placePeek(); placeForm(); });
    new ResizeObserver(() => { placePeek(); placeForm(); }).observe($("form"));

    $("fresh").textContent = `Prices were last checked on ${longDate(PRICES.checked)}.`;
    $("dates").textContent = PRICES.checked === DATA.CHECKED ? `Prices, free programs, and hardware costs were all checked on ${longDate(DATA.CHECKED)}.`
      : `Rental and lease prices were checked on ${longDate(PRICES.checked)}. Free programs and hardware costs were checked on ${longDate(DATA.CHECKED)}.`;
    if (DATA.POST_URL) { $("post").hidden = false; $("post").innerHTML = link(DATA.POST_URL, "Read the post that goes with this tool"); }
    render();
    fillFromLink();
    window.addEventListener("hashchange", fillFromLink);
  }
  setup();
})();
