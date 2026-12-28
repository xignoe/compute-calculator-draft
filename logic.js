// The whole decision, with no page code in it. test.js runs this same file.
(function (root) {
  "use strict";

  const HOURS_PER_MONTH = 730; // 8,760 hours in a year / 12
  const HOURS_PER_WEEK = 168;
  const PER_MACHINE = 8; // the largest common GPU machine
  const DESK_MAX = 4; // up to here "own" means an office workstation
  const OWN_MUST_SAVE = 0.1;
  const ENOUGH = 5; // providers GetDeploying's typical price needs behind it before we use it
  const MUCH_CHEAPER = 0.75; // an older GPU is worth mentioning below this ratio

  function median(values) {
    const v = [...values].sort((a, b) => a - b);
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  // The middle price of a list of offers, and whether it comes from a spot machine.
  function middle(offers) {
    const v = [...offers].sort((a, b) => a.perGpu - b.perGpu);
    const mids = v.slice(Math.floor((v.length - 1) / 2), Math.floor(v.length / 2) + 1);
    return { rent: median(v.map((o) => o.perGpu)), spot: mids.some((o) => o.spot) };
  }

  // Two hourly prices: the middle of the offers that fit, and GetDeploying's typical
  // price, which covers far more providers but mixes machine sizes. Advice uses the
  // lower one. If that is wrong people keep renting, which is easier to undo than a lease.
  // repeat: hours a spot machine takes for each hour of work, 1 or a little more.
  function hourly(offers, market, canPause, repeat) {
    const cost = (v) => v.rent * (v.spot ? repeat : 1);
    const cheaper = (list) => list.filter(Boolean).sort((a, b) => cost(a) - cost(b))[0] || null;
    const cents = (n) => Math.round(n * 100 + 1e-6) / 100;
    const from = (kind) => market[kind] && market[kind].providers >= ENOUGH && { from: "market", rent: cents(market[kind].price), spot: kind === "spot", providers: market[kind].providers };
    const m = offers.length && middle(offers);
    const ours = m && { from: "offers", rent: cents(m.rent), spot: m.spot };
    const wide = cheaper([from("demand"), canPause && from("spot")]);
    const used = cheaper([ours, wide]);
    return { used, other: used === wide ? ours || null : wide, wide };
  }

  // How busy the GPUs are, from the hours of jobs in a week and the GPUs each job uses.
  function busyFromWeek(hours, each, count) {
    const used = hours * each, have = count * HOURS_PER_WEEK;
    return { used, have, share: used / have, busy: Math.min(100, Math.max(1, Math.round((used / have) * 100))) / 100, need: Math.ceil(used / HOURS_PER_WEEK) };
  }

  // The five cheapest offers that fit, each provider once. Jobs of up to 8 GPUs
  // must fit in one machine; bigger jobs use whole 8-GPU machines. If a machine
  // has more GPUs than needed, the spare ones are still paid for.
  function pickOffers(offers, need, providers) {
    const size = Math.min(need.count, PER_MACHINE);
    const best = {};
    for (const offer of offers) {
      if (offer.gpus < size) continue;
      if (offer.spot && !need.canPause) continue;
      if (need.sensitive && (providers[offer.by] || {}).p2p) continue;
      const machines = Math.ceil(need.count / offer.gpus);
      const perGpu = (offer.hourly * machines) / need.count;
      if (!best[offer.by] || perGpu < best[offer.by].perGpu) best[offer.by] = { ...offer, machines, perGpu };
    }
    return Object.values(best).sort((a, b) => a.perGpu - b.perGpu).slice(0, 5);
  }

  // The 12-month prices, or the longest listed term the funding covers.
  function pickTerm(terms, months) {
    const longest = Math.min(12, Math.max(1, Math.floor(months)));
    const term = Object.keys(terms).map(Number).filter((t) => t <= longest).sort((a, b) => b - a)[0];
    return term ? { months: term, ...terms[term] } : null;
  }

  // Sourced starting values for buying. The page lets people edit any of them.
  function ownDefaults(gpuId, count, data) {
    const gpu = data.GPUS[gpuId];
    const c = data.COSTS;
    const shared = {
      powerPerKwh: c.powerPerKwh.value, staffRate: c.staffRate.value, yearlyLoss: c.yearlyLoss.value,
    };
    if (count <= DESK_MAX) {
      const card = data.CARDS[gpu.desk];
      return {
        ...shared, kind: "desk", units: 1, card: card || null,
        unitPrice: card ? data.DESK_BASE + count * (card.price + data.DESK_PER_GPU) : null,
        network: 0, hostingPerKw: 0,
        kw: card ? (count * card.watts + 400) / 1000 : 1, // 400 W for the rest of the machine
        staffHours: c.staffHoursDesk,
      };
    }
    const units = Math.ceil(count / PER_MACHINE);
    return {
      ...shared, kind: "servers", units, card: null,
      unitPrice: gpu.server || null,
      network: units > 1 ? c.networkPerServer.value : 0,
      hostingPerKw: c.hostingPerKw.value,
      kw: gpu.kw || 7,
      staffHours: c.staffHoursServers + units * c.staffHoursPerServer,
    };
  }

  // Turns those values into the monthly and upfront costs decide() needs.
  function ownInputs(a) {
    if (!a.unitPrice) return null;
    return {
      kind: a.kind, units: a.units, yearlyLoss: a.yearlyLoss,
      upfront: a.units * (a.unitPrice + a.network),
      // Whole dollars, so the sums on the page add up when checked by hand.
      hosting: Math.round(a.units * a.kw * a.hostingPerKw),
      power: Math.round(a.units * a.kw * HOURS_PER_MONTH * a.powerPerKwh), // full draw, all hours
      staff: Math.round(a.staffHours * a.staffRate),
    };
  }

  function resaleShare(yearlyLoss, months) {
    return Math.pow(1 - yearlyLoss, months / 12);
  }

  function ownCost(o, months, yearlyLoss) {
    const running = o.hosting + o.power + o.staff;
    const resale = Math.round(o.upfront * resaleShare(yearlyLoss, months));
    return { running, resale, total: o.upfront + running * months - resale };
  }

  // q: count, busy (0 to 1), months, budget (or null), canBuy
  // p: rent, lease {months, low, median} or null, margin, own {...} or null,
  //    repeat (1 unless spot machines make some work run twice)
  function decide(q, p) {
    const hours = HOURS_PER_MONTH * q.months;
    const repeat = p.repeat || 1;
    const rentMonthly = q.count * p.rent * q.busy * HOURS_PER_MONTH * repeat;
    const rentTotal = rentMonthly * q.months;
    const rentWalkAway = p.rent * q.busy * repeat * p.margin;

    let zone = "rent";
    if (p.lease && rentWalkAway >= p.lease.low) zone = "ask";
    if (p.lease && rentWalkAway > p.lease.median) zone = "quotes";

    const leaseTotal = (price) => q.count * price * hours;
    const lease = p.lease && { ...p.lease, lowTotal: leaseTotal(p.lease.low), medianTotal: leaseTotal(p.lease.median) };

    let own = null;
    if (p.own) {
      const cost = ownCost(p.own, q.months, p.own.yearlyLoss);
      // Listed lease prices are patchy, so owning is compared with a typical
      // lease (the median), not with the single cheapest listing.
      const nextBest = Math.min(rentTotal, lease ? lease.medianTotal : Infinity);
      const beats = (total) => total <= nextBest * (1 - OWN_MUST_SAVE);
      const fits = q.budget != null && p.own.upfront <= q.budget;
      const eligible = q.canBuy && fits;
      const wins = eligible && beats(cost.total);
      own = {
        ...p.own, ...cost, fits, eligible, wins, nextBest,
        nextBestName: nextBest === rentTotal ? "renting" : "a typical lease",
        saves: 1 - cost.total / nextBest,
        perGpuHour: cost.total / (q.count * hours),
        // Would a slower or a total loss of value have changed the verdict?
        flipsIfHoldsValue: eligible && !wins && beats(ownCost(p.own, q.months, p.own.yearlyLoss / 2).total),
        flipsIfWorthless: wins && !beats(ownCost(p.own, q.months, 1).total),
      };
    }

    const answer = own && own.wins ? "own" : zone;
    const walkAway = answer === "own" ? Math.min(rentWalkAway, own.perGpuHour) : rentWalkAway;

    const lasts = (monthly, upfront) =>
      q.budget == null ? null : Math.max(0, (q.budget - (upfront || 0)) / monthly);
    return {
      answer, zone, walkAway, rentWalkAway, lease, own, hours,
      rent: { price: p.rent, repeat, monthly: rentMonthly, total: rentTotal, lasts: lasts(rentMonthly) },
      leaseLasts: lease && { low: lasts(lease.lowTotal / q.months), median: lasts(lease.medianTotal / q.months) },
      ownLasts: own && (own.fits ? lasts(own.running, own.upfront) : q.budget == null ? null : 0),
    };
  }

  // How far busy could move before the answer changes, and to what.
  function holds(q, p) {
    const { answer } = decide(q, p);
    const scan = (step) => {
      for (let s = Math.round(q.busy * 100) + step; s >= 1 && s <= 100; s += step) {
        const next = decide({ ...q, busy: s / 100 }, p).answer;
        if (next !== answer) return { edge: (s - step) / 100, next };
      }
      return null;
    };
    return { below: scan(-1), above: scan(1) };
  }

  // A real quote, in dollars per GPU-hour for a fixed number of months.
  function judgeQuote(price, term, q, d) {
    const commitment = price * q.count * HOURS_PER_MONTH * term;
    let reason = "good";
    if (price >= d.walkAway) reason = d.answer === "own" && price < d.rentWalkAway ? "buying" : "price";
    else if (term > q.months) reason = "funding";
    else if (q.budget != null && commitment > q.budget) reason = "budget";
    return { sign: reason === "good", reason, commitment };
  }

  function parseBudget(text) {
    const m = text.toLowerCase().replace(/[$,\s]|usd/g, "").match(/^(\d*\.?\d+)(k|m)?$/);
    return m ? Number(m[1]) * (m[2] === "k" ? 1e3 : m[2] === "m" ? 1e6 : 1) : null;
  }

  // ---------- Answers written by the reader's own AI ----------
  // They arrive as "key: value" lines pasted into the page, or as a link ending in #fill&key=value.
  // "Copy link to this result" makes the same kind of link, ending in #result.
  const FIELDS = ["running", "gpu", "gpu_count", "busy_percent", "months", "budget_usd", "can_pause", "sensitive", "can_buy"];

  function readPairs(text) {
    const found = {};
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^[\s>*`"'-]*([a-z_]+)[`"'*]*\s*:(.*)$/i);
      const key = m && m[1].toLowerCase();
      if (!FIELDS.includes(key)) continue;
      const value = m[2].replace(/(^|\s)#.*$/, "").trim().replace(/,$/, "").replace(/^[`"'*\s]+|[`"'*\s]+$/g, "");
      if (value || !(key in found)) found[key] = value;
    }
    const url = !Object.keys(found).length && text.match(/#(?:fill|result)&(\S+)/);
    if (url) for (const [key, value] of new URLSearchParams(url[1])) if (FIELDS.includes(key)) found[key] = value.trim();
    return found;
  }

  function matchGpu(text, GPUS) {
    const name = text.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^\d{1,4}X/, "").replace(/^NVIDIA/, "").replace(/^(GEFORCE|TESLA)/, "");
    return Object.keys(GPUS).find((id) => [id, GPUS[id].name.toUpperCase().replace(/[^A-Z0-9]/g, "")].some((n) => {
      const m = name.match(new RegExp(`^(?:${n}|${n.replace(/^RTX/, "")})(?:SXM\\d?|PCIE)?(?:(\\d+)GB)?$`));
      return m && (!m[1] || Number(m[1]) === GPUS[id].mem); // a 40 GB A100 is not an 80 GB one
    }));
  }

  // Returns the answers the page can use, the ones it can't, and the ones left blank.
  function readAnswers(text, DATA) {
    const pairs = readPairs(text);
    const values = {}, bad = [], blank = [];
    const number = (v) => { const n = Number(v.replace(/[,%~]|months?$|gpus?$/gi, "").trim()); return Number.isFinite(n) && n > 0 ? n : undefined; };
    const yesNo = (v) => ({ yes: true, true: true, y: true, no: false, false: false, n: false })[v.toLowerCase()];
    const read = {
      running: (v) => { const p = DATA.PRESETS.find((x) => x.id === v.toLowerCase()); return p && p.id; },
      gpu: (v) => matchGpu(v, DATA.GPUS),
      gpu_count: (v) => { const n = number(v); return n >= 1 && n <= 4096 ? Math.ceil(n) : undefined; },
      busy_percent: (v) => { const n = number(v); return n >= 1 && n <= 100 ? Math.round(n) / 100 : undefined; }, // 0.3 could mean 30% or 0.3%, so ask
      months: (v) => { const n = number(v); return n >= 1 && n <= 60 ? Math.floor(n) : undefined; },
      budget_usd: (v) => parseBudget(v) ?? undefined,
      can_pause: yesNo, sensitive: yesNo, can_buy: yesNo,
    };
    for (const key of FIELDS) {
      const v = pairs[key];
      if (v == null || /^(|unknown|not sure|n\/a|none|null|blank|empty|\?|~)$/i.test(v)) { blank.push(key); continue; }
      const value = read[key](v);
      if (value === undefined) bad.push([key, v]);
      else values[key] = value;
    }
    return { values, bad, blank, found: Object.keys(pairs).length > 0 };
  }

  // What a shared result carries besides the answers: changed assumptions, a lease quote, and the price date.
  function readShared(hash, assumptionKeys) {
    const params = new URLSearchParams(hash.replace(/^#result&?/, ""));
    const number = (key, max) => { const n = Number(params.get(key) || NaN); return n >= 0 && n <= (max || Infinity) ? n : null; };
    const edits = {};
    for (const key of assumptionKeys) {
      const n = number(key, key === "yearlyLoss" ? 1 : 0);
      if (n != null) edits[key] = n;
    }
    const term = number("quote_months", 60);
    return {
      edits, prices: params.get("prices"),
      quotePrice: number("quote_price"), quoteUnit: params.get("quote_unit") === "month" ? "month" : "hour", quoteTerm: term ? Math.floor(term) : null,
    };
  }

  const api = { FIELDS, parseBudget, readAnswers, readShared, HOURS_PER_MONTH, HOURS_PER_WEEK, PER_MACHINE, DESK_MAX, MUCH_CHEAPER, median, middle, hourly, busyFromWeek, pickOffers, pickTerm, resaleShare, ownDefaults, ownInputs, decide, holds, judgeQuote };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LOGIC = api;
})(typeof window !== "undefined" ? window : globalThis);
