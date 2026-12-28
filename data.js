// Facts checked by hand. Rental and lease prices live in prices.js instead.
// When you re-check these, update CHECKED and any figure that moved.
window.DATA = {
  CHECKED: "2026-12-28",

  // Fill this in before publishing. If it is empty, the link is not shown.
  POST_URL: "",

  // year: when the GPU launched, used only to suggest an older one.
  // server: price of one new 8-GPU server. kw: its maximum power draw.
  // desk: the card an office workstation would use instead (see CARDS).
  GPUS: {
    RTX4090: { name: "RTX 4090", mem: 24, year: 2022, desk: "RTX5090" },
    RTX5090: { name: "RTX 5090", mem: 32, year: 2025, desk: "RTX5090" },
    A6000: { name: "RTX A6000", mem: 48, year: 2020, desk: "RTXPRO5000" },
    L40S: { name: "L40S", mem: 48, year: 2023, desk: "RTXPRO5000" },
    A100: { name: "A100", mem: 80, year: 2020, desk: "RTXPRO6000" },
    RTXPRO6000: {
      name: "RTX PRO 6000", mem: 96, year: 2025, desk: "RTXPRO6000",
      server: 237500, kw: 6.8,
      serverSource: ["VRLA Tech, midpoint of $233,000 to $242,000", "https://vrlatech.com/how-much-does-an-ai-server-cost-2026/"],
      kwSource: ["Assumption: eight 600 W cards plus 2 kW for the rest"],
    },
    H100: {
      name: "H100", mem: 80, year: 2022, desk: "RTXPRO6000",
      server: 302657, kw: 10.2,
      serverSource: ["Thunder Compute, December 2026: midpoint of two sellers’ starting prices, $296,378 and $308,935", "https://www.thundercompute.com/blog/nvidia-h100-pricing"],
      kwSource: ["NVIDIA DGX H100 guide, maximum draw", "https://docs.nvidia.com/dgx/dgxh100-user-guide/introduction-to-dgxh100.html"],
    },
    H200: {
      name: "H200", mem: 141, year: 2024,
      server: 326634, kw: 10.2,
      serverSource: ["Exxact configurator, base system", "https://configurator.exxactcorp.com/configure/TS4-118380266"],
      kwSource: ["Assumption: same as NVIDIA’s DGX H100", "https://docs.nvidia.com/dgx/dgxh100-user-guide/introduction-to-dgxh100.html"],
    },
    B200: {
      name: "B200", mem: 180, year: 2025,
      server: 462429, kw: 14.3,
      serverSource: ["Exxact configurator, base system", "https://configurator.exxactcorp.com/configure/TS4-154079096"],
      kwSource: ["NVIDIA DGX B200 guide, maximum draw", "https://docs.nvidia.com/dgx/dgxb200-user-guide/introduction-to-dgxb200.html"],
    },
    B300: {
      name: "B300", mem: 270, year: 2025,
      server: 553883, kw: 15,
      serverSource: ["Exxact configurator, base system", "https://configurator.exxactcorp.com/configure/TS4-198437339"],
      kwSource: ["NVIDIA DGX B300 guide, maximum draw", "https://docs.nvidia.com/dgx/dgxb300-user-guide/introduction-to-dgxb300.html"],
    },
  },

  // Workstation price = DESK_BASE + GPUs x (card + DESK_PER_GPU).
  // The two constants reproduce VRLA Tech’s published 1-, 2- and 4-GPU prices.
  DESK_BASE: 8000,
  DESK_PER_GPU: 6000,
  DESK_SOURCE: ["Estimate fitted to VRLA Tech’s workstation prices", "https://vrlatech.com/how-much-does-an-ai-server-cost-2026/"],
  CARDS: {
    RTX5090: { name: "RTX 5090", mem: 32, price: 7000, watts: 575, source: ["card price: GPU Prix", "https://gpuprix.com/us/gpus/geforce-rtx-5090"] },
    RTXPRO5000: { name: "RTX PRO 5000", mem: 48, price: 7700, watts: 300, source: ["card price: GPU Prix", "https://gpuprix.com/us/gpus/rtx-pro-5000-blackwell"] },
    RTXPRO6000: { name: "RTX PRO 6000", mem: 96, price: 16290, watts: 600, source: ["card price: GPU Prix", "https://gpuprix.com/us/gpus/rtx-pro-6000-blackwell"] },
  },

  COSTS: {
    networkPerServer: { value: 35000, source: ["Enzu, midpoint of $20,000 to $50,000 per server", "https://enzu.com/nvidia-h100.php"] },
    hostingPerKw: { value: 205, source: ["CBRE North American average, H1 2026, via Coloprice. Power is extra", "https://coloprice.com/index/"] },
    powerPerKwh: { value: 0.14, source: ["US commercial average for the 12 months to October 2026 (EIA)", "https://www.eia.gov/electricity/monthly/epm_table_grapher.php?t=epmt_5_3"] },
    staffRate: { value: 70, source: ["US median wage for system administrators ($47.66, BLS), plus our assumption for benefits", "https://www.bls.gov/ooh/computer-and-information-technology/network-and-computer-systems-administrators.htm"] },
    staffHoursDesk: 5,
    staffHoursServers: 20,
    staffHoursPerServer: 5,
    yearlyLoss: { value: 0.5, source: ["Our assumption. Used H100s have held their value better than this so far", "https://www.mercatus-ai.com/blog/h100-server-price"] },
    spotRework: { value: 0.1, source: ["Our assumption. It depends on how often machines are taken back and how often you save your progress"] },
    leaseMargin: { value: 0.9, source: ["Our assumption: a lease should save at least 10% to be worth the commitment"] },
  },

  // minMem: GPU memory each GPU needs, in GB. Used to suggest an older GPU.
  // why: the reason for the suggestion. fits: lighter methods and the count that covers them.
  MEMORY_SOURCE: ["Hugging Face’s estimates", "https://huggingface.co/blog/llama31"],
  PRESETS: [
    { id: "api", label: "Only calling APIs", hint: "Claude, GPT, Gemini and similar" },
    { id: "small", label: "Small experiments on models up to 8B", hint: "Interpretability, probing, evals", why: "An 8B model takes about 16 GB of GPU memory. The rest is room for batches and saved activations.", gpu: "L40S", count: 1, minMem: 40 },
    { id: "run70", label: "Running open models up to 70B", hint: "Evals, red-teaming, activations", why: "A 70B model takes about 140 GB of GPU memory, so we suggest 2.", fits: [["Compressed to 4-bit, it takes about 35 GB", 1]], gpu: "RTXPRO6000", count: 2, minMem: 80 },
    { id: "run700", label: "Running the largest open models", hint: "Up to about 700B, compressed to 8-bit", why: "At 8-bit, a 700B model takes about 700 GB of GPU memory. These 8 hold 1,128 GB.", gpu: "H200", count: 8, minMem: 141 },
    { id: "tune8", label: "Fine-tuning up to 8B", hint: "Full fine-tuning or LoRA", why: "Full fine-tuning of an 8B model takes about 60 GB of GPU memory, and LoRA about 16 GB. One GPU covers both.", gpu: "H100", count: 1, minMem: 80 },
    { id: "tune70", label: "Fine-tuning up to 70B", hint: "LoRA needs fewer GPUs than full fine-tuning", why: "Full fine-tuning of a 70B model takes about 500 GB of GPU memory, so we suggest 8.", fits: [["LoRA takes about 160 GB", 4], ["QLoRA takes about 48 GB", 1]], gpu: "H100", count: 8, minMem: 80 },
    { id: "big", label: "A large training run", hint: "Several machines working together", why: "64 is a placeholder. Enter the number in your training plan.", gpu: "H100", count: 64, minMem: 80 },
    { id: "own", label: "Something else", hint: "Choose the GPU yourself", gpu: "H100", count: 1 },
  ],

  BUSY: [
    { share: 0.1, label: "A few runs a week" },
    { share: 0.3, label: "Most working days" },
    { share: 0.5, label: "Working days and many nights" },
    { share: 0.7, label: "Usually a queue of jobs" },
    { share: 0.9, label: "Nearly nonstop" },
  ],

  // p2p: the machine belongs to a third party who lists it on a marketplace.
  PROVIDERS: {
    aws: { name: "AWS", url: "https://aws.amazon.com/ec2/pricing/on-demand/", spotUrl: "https://aws.amazon.com/ec2/spot/pricing/", note: "New accounts usually need to request a GPU quota first" },
    azure: { name: "Microsoft Azure", url: "https://azure.microsoft.com/en-us/pricing/details/virtual-machines/linux/", note: "New accounts usually need to request a GPU quota first" },
    gcp: { name: "Google Cloud", url: "https://cloud.google.com/products/compute/pricing", spotUrl: "https://cloud.google.com/spot-vms/pricing", note: "New accounts usually need to request a GPU quota first" },
    oci: { name: "Oracle Cloud", url: "https://www.oracle.com/cloud/price-list/" },
    lambdalabs: { name: "Lambda", url: "https://lambda.com/pricing" },
    nebius: { name: "Nebius", url: "https://nebius.com/prices" },
    verda: { name: "Verda", url: "https://verda.com/pricing", note: "Formerly DataCrunch" },
    cloudrift: { name: "CloudRift", url: "https://www.cloudrift.ai/gpu-rentals", note: "Machines run by partner data centers" },
    daytona: { name: "Daytona", url: "https://www.daytona.com/pricing", note: "Rents sandboxes, not full machines" },
    vastai: { name: "Vast.ai", url: "https://vast.ai/pricing", p2p: true, note: "Marketplace: the machine belongs to a third party, verified by Vast.ai" },
    lium: { name: "Lium", url: "https://lium.io/pricing", p2p: true, note: "Marketplace: the machine belongs to a third party" },
  },

  // Who to send a lease quote request to. gpus: models their own site covers.
  LEASE_CONTACTS: [
    { name: "Chips for Humanity", url: "mailto:contact@chipsforhumanity.org", via: "contact@chipsforhumanity.org", why: "A nonprofit that secures compute for AI safety groups and passes it on at cost. Ask here first.", minCount: 8, gpus: ["H100", "H200", "B200", "B300"] },
    { name: "Nebius", url: "https://nebius.com/contacts", why: "Discounts on clusters reserved for several months", gpus: ["L40S", "RTXPRO6000", "H100", "H200", "B200", "B300"] },
    { name: "Verda", url: "https://verda.com/contact", why: "Publishes its discount for each term, and quotes on request", gpus: ["A100", "A6000", "L40S", "RTXPRO6000", "H100", "H200", "B200", "B300"] },
    { name: "Civo", url: "https://www.civo.com/contact", why: "Publishes prices for fixed commitments", gpus: ["A100", "L40S", "H100", "H200", "B200", "B300"] },
    { name: "Seeweb", url: "https://www.seeweb.it/en/company/our-contacts", why: "Often the lowest listed 12-month price. Based in Italy.", gpus: ["A6000", "L40S", "A100", "RTXPRO6000", "H100", "H200", "B300"] },
    { name: "Lambda", url: "https://lambda.com/talk-to-our-team", why: "Clusters of 16 GPUs or more, from two weeks to over a year", minCount: 16, gpus: ["H100", "B200"] },
    { name: "Avian", url: "https://avian.io/contact/", why: "Whole 8-GPU machines, prepaid from 12 months", minCount: 8, gpus: ["B200", "B300"] },
    { name: "CloudRift", url: "https://www.cloudrift.ai/gpu-rentals#quote", why: "Lists 1- and 3-month prices", gpus: ["RTX4090", "RTX5090", "RTXPRO6000"] },
    { name: "Database Mart", url: "https://www.databasemart.com/contact-us", why: "Lists 3-, 12- and 24-month prices", gpus: ["RTX4090", "RTX5090", "A6000", "A100"] },
  ],
  BUY_CONTACTS: {
    desk: [
      { name: "Puget Systems", url: "https://www.pugetsystems.com/contact-expert/", why: "Builds and supports workstations" },
      { name: "BIZON", url: "https://bizon-tech.com/contact", why: "Builds multi-GPU workstations" },
      { name: "VRLA Tech", url: "https://vrlatech.com/contact-us/", why: "Publishes price ranges for workstations and servers" },
    ],
    servers: [
      { name: "Exxact", url: "https://www.exxactcorp.com/Contact-Us", why: "Shows server prices online" },
      { name: "VRLA Tech", url: "https://vrlatech.com/contact-us/", why: "Publishes price ranges for workstations and servers" },
      { name: "Dell", url: "https://www.dell.com/en-us/shop/lp/contact-us", why: "A large server maker. Ask about nonprofit pricing." },
      { name: "Two data centers near you", why: "For the hosting quote. Search for “colocation” and your city." },
    ],
  },

  // Each entry was read on its own official page on CHECKED.
  // upTo: the most one award gives, in dollars. Used to say when a grant could cover the whole cost.
  PROGRAMS: [
    { name: "Chips for Humanity", url: "https://survey.chipsforhumanity.org/", get: "High-end GPUs passed on at cost. It plans to give some away as funding grows.", who: "AI safety researchers outside the big labs. Fill in its survey to say what you need. It isn’t an application.", group: "Safety" },
    { name: "Pacific Compute", url: "https://pacificcompute.org/request", get: "H200 GPUs in Singapore, at or below cost for independent safety research. Outside evaluations of leading open models pay $1.55 per GPU-hour.", who: "AI safety researchers, including independent ones.", group: "Safety" },
    { name: "BlueDot Rapid Grants", url: "https://bluedot.org/grants/rapid", get: "Up to $20,000 in cash, which can pay for compute. Decisions take about five days.", who: "People working on AI safety or biosecurity. It can’t pay some countries, including China and India.", group: "Safety", api: true, upTo: 20000 },
    { name: "Modal for Builders", url: "https://modal.com/builders", get: "Usually $1,000 to $5,000 in GPU credits", who: "Anyone with a specific project", group: "Anyone", upTo: 5000 },
    { name: "Lambda Research Grant", url: "https://lambda.com/research", get: "Up to $5,000 in GPU credits", who: "Researchers, at Lambda’s discretion. It has funded interpretability work.", group: "Anyone", upTo: 5000 },
    { name: "CloudRift AI Grant", url: "https://www.cloudrift.ai/ai-grant", get: "$100 to $1,000 in GPU credits, reviewed every two weeks", who: "Anyone, including independent researchers", group: "Anyone", upTo: 1000 },
    { name: "NAIRR Pilot Start-Up", short: "NAIRR Start-Up", url: "https://nairrpilot.org/opportunities/startup-project", get: "Up to 2,000 GPU-hours over three months, decided in two to three weeks", who: "Researchers at US universities and nonprofits, using a work email. Results must be published openly.", group: "US" },
    { name: "NAIRR Pilot Research", short: "NAIRR Research", url: "https://nairrpilot.org/opportunities/allocations", get: "Larger allocations for 12 months, after a three-page proposal", who: "The same people as NAIRR Start-Up", group: "US" },
    { name: "ACCESS", url: "https://allocations.access-ci.org/get-your-first-project", get: "Time on US research supercomputers. Small requests are usually answered in days.", who: "Researchers at US universities and nonprofits, but not independent researchers", group: "US" },
    { name: "UK AI Research Resource", url: "https://www.gov.uk/government/publications/ai-research-resource/airr-gateway-route-ukri-guidance", get: "Up to 10,000 GPU-hours over three months", who: "UK organizations, including charities and nonprofits", group: "UK and Europe" },
    { name: "EuroHPC AI Factories", url: "https://www.eurohpc-ju.europa.eu/ai-factories/ai-factories-access-modes_en", get: "Free time on European AI supercomputers", who: "European startups and small companies. Universities apply through a separate route.", group: "UK and Europe" },
    { name: "Nebius Research Credits", short: "Nebius", url: "https://nebius.com/nebius-research-grants", get: "GPU credits sized to your proposal. Send it by the end of a month for review the next month.", who: "Researchers at universities and nonprofit research organizations", group: "Universities and nonprofits" },
    { name: "Tinker Research Grants", short: "Tinker", url: "https://thinkingmachines.ai/news/tinker-research-and-teaching-grants/", get: "$5,000 or more in credits for a fine-tuning service that runs the GPUs for you", who: "Academic and nonprofit researchers training open models", group: "Universities and nonprofits" },
    { name: "Anthropic External Researcher Access", short: "Anthropic", url: "https://support.claude.com/en/articles/9125743-what-is-the-external-researcher-access-program", get: "$1,000 in Claude API credits, reviewed monthly", who: "AI safety and alignment researchers", group: "API credits", api: true },
    { name: "OpenAI Researcher Access", short: "OpenAI", url: "https://openai.com/form/researcher-access-program/", get: "Up to $1,000 in API credits, reviewed quarterly", who: "Researchers in supported countries, especially those with few resources", group: "API credits", api: true },
  ],
  CLOSED: [
    { name: "CAIS Compute Cluster", url: "https://safe.ai/work/compute-cluster", why: "not accepting new applications" },
    { name: "Google TPU Research Cloud", url: "https://sites.research.google/trc/about/", why: "full, though you can register interest" },
    { name: "Foresight AI Nodes", url: "https://foresight.org/grants/ai-science-safety-nodes-rfp/", why: "applications closed on October 31, 2026" },
  ],
};
