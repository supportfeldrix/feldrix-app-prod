/**
 * Feldrix — automatic South African market price import (server side).
 *
 * Sources (public weekly PDF reports, found through each site's public
 * WordPress media list):
 *   SAGIS weekly bulletin  → white/yellow maize, wheat, sunflower, soybeans
 *                            (SAFEX nearby contract, R/t)
 *   RPO weekly price sheet → beef A2, lamb A2 (avg purchase price, R/kg
 *                            carcass), pork porker band 56–64,99 kg (R/kg)
 *   AMT weekly livestock   → weaner calves 200–249 kg (live R/kg)
 *
 * Parsers are pure functions of the extracted page text so they can be
 * tested offline. Each returns { reportDate, items: [{ commodity_key, price, detail }] }
 * and throws a clear Error when the expected table is not found, so a
 * layout change shows up as a failed import instead of wrong numbers.
 */

const UA = "FeldrixMarketPrices/1.0 (+https://app.feldrix.com)";
const MAX_PDF_BYTES = 20 * 1024 * 1024;

// ── Number / date helpers ─────────────────────────────────
// "3 490,00" / "10 005,00" / "R51,17" / "1 051,17" → number
const NUM = String.raw`\d{1,3}(?:[ \u00a0]\d{3})*,\d{2}`;
export const parseZaNumber = (s) => Number(String(s).replace(/[R\s\u00a0]/g, "").replace(",", "."));
const isoFromYmd = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Plausible ranges (ZAR). Anything outside is rejected, not published. */
export const BOUNDS = {
  maize_white: [1000, 12000],
  maize_yellow: [1000, 12000],
  wheat: [2000, 15000],
  sunflower: [3000, 25000],
  soybeans: [3000, 25000],
  beef_class_a: [20, 200],
  lamb_a2a3: [40, 350],
  pork_porker: [10, 120],
  weaner_calves: [10, 150],
  chicken_fresh: [15, 90],
  chicken_frozen: [15, 90],
  eggs_large: [25, 150], // per tray of 30
};

const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Last calendar day of a month as YYYY-MM-DD. */
const monthEnd = (y, m) => new Date(Date.UTC(Number(y), Number(m), 0)).toISOString().slice(0, 10);

// ── SAGIS ─────────────────────────────────────────────────
export function parseSagis(pages) {
  const page = pages.find((p) => /DOMESTIC PRICES PER SAFEX/i.test(p));
  if (!page) throw new Error("SAGIS: 'Domestic prices per SAFEX' table not found.");
  const dateMatch = page.match(/Termynpryse\s*\((\d{4})\/(\d{2})\/(\d{2})\)/i);
  if (!dateMatch) throw new Error("SAGIS: price date not found.");
  const rows = [
    ["maize_white", /^\s*White maize\s+(NUM)/im],
    ["maize_yellow", /^\s*Yellow maize\s+(NUM)/im],
    ["wheat", /^\s*Wheat\s+(NUM)/im],
    ["sunflower", /^\s*Sunflower\s+(NUM)/im],
    ["soybeans", /^\s*Soybeans\*?\s+(NUM)/im],
  ];
  const items = [];
  for (const [key, re] of rows) {
    const m = page.match(new RegExp(re.source.replace("NUM", NUM), re.flags));
    if (m) items.push({ commodity_key: key, price: parseZaNumber(m[1]), detail: "SAFEX nearby contract" });
  }
  if (items.length === 0) throw new Error("SAGIS: no grain prices found in the SAFEX table.");
  return { reportDate: isoFromYmd(dateMatch[1], dateMatch[2], dateMatch[3]), items };
}

// ── RPO ───────────────────────────────────────────────────
/** Rows "CLASS units mass v1 v2 …" of the tables, split by their header lines. */
function rpoTables(text) {
  const lines = text.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const tables = [];
  let current = null;
  for (const line of lines) {
    if (/^Class\s+Units\s+Avg Mass\s+Avg Purch/i.test(line)) {
      current = { header: line, rows: [] };
      tables.push(current);
      continue;
    }
    if (!current) continue;
    const m = line.match(new RegExp(String.raw`^([A-Z]{1,2}\d?)\s+(\d[\d ]*)\s+(${NUM})\s+(${NUM})(?:\s+(${NUM}))?`));
    if (m) current.rows.push({ cls: m[1], units: Number(m[2].replace(/\s/g, "")), mass: parseZaNumber(m[3]), purch: parseZaNumber(m[4]) });
  }
  return tables;
}

export function parseRpo(pages) {
  const text = pages.join("\n");
  const dateMatch = text.match(/\bTo\s+(\d{4})\/(\d{2})\/(\d{2})/);
  if (!dateMatch) throw new Error("RPO: week end date ('To yyyy/mm/dd') not found.");
  const tables = rpoTables(text);
  // Order on the sheet: cattle, lamb/sheep (both with "Avg Selling"), pigs ("Purch Min").
  const withSelling = tables.filter((t) => /Avg Selling/i.test(t.header));
  const pigs = tables.find((t) => /Purch Min/i.test(t.header));
  if (withSelling.length < 2 || !pigs) throw new Error("RPO: cattle / lamb / pig tables not found.");
  const [cattle, lamb] = withSelling;
  const items = [];
  const beef = cattle.rows.find((r) => r.cls === "A2");
  if (beef) items.push({ commodity_key: "beef_class_a", price: beef.purch, detail: "A2 avg purchase price, carcass" });
  const lambA2 = lamb.rows.find((r) => r.cls === "A2");
  if (lambA2) items.push({ commodity_key: "lamb_a2a3", price: lambA2.purch, detail: "A2 avg purchase price, carcass" });
  // Porker: P class in the 56 – 64,99 kg carcass band (identified by its average mass).
  const porker = pigs.rows.find((r) => r.cls === "P" && r.mass >= 56 && r.mass < 65);
  if (porker) items.push({ commodity_key: "pork_porker", price: porker.purch, detail: "P class 56–64,99 kg, avg purchase price" });
  if (items.length === 0) throw new Error("RPO: no A2 / porker rows found.");
  return { reportDate: isoFromYmd(dateMatch[1], dateMatch[2], dateMatch[3]), items };
}

// ── AMT ───────────────────────────────────────────────────
export function parseAmt(pages, fileUrl = "") {
  const page = pages.find((p) => /Weaners/.test(p) && /Average live mass of between 200\s*-\s*249\s*kg/i.test(p));
  if (!page) throw new Error("AMT: weaner summary page not found.");
  const m = page.match(new RegExp(String.raw`Price \(R\/kg\) - Live\s*R\s?(${NUM})`));
  if (!m) throw new Error("AMT: weaner live price not found.");
  // Date from the file name (…-2026.11.20.pdf), else the "23 Oct 2026" title.
  let reportDate = null;
  const fm = String(fileUrl).match(/(\d{4})\.(\d{2})\.(\d{2})\.pdf$/i);
  if (fm) reportDate = isoFromYmd(fm[1], fm[2], fm[3]);
  if (!reportDate) {
    const tm = pages.join("\n").match(/WEEKLY LIVESTOCK REPORT\s+(\d{1,2})\s+([A-Za-z]{3,4})\s+(\d{4})/i);
    if (tm && MONTHS[tm[2].toLowerCase()]) reportDate = isoFromYmd(tm[3], MONTHS[tm[2].toLowerCase()], tm[1]);
  }
  if (!reportDate) throw new Error("AMT: report date not found.");
  return { reportDate, items: [{ commodity_key: "weaner_calves", price: parseZaNumber(m[1]), detail: "Weaners 200–249 kg, live" }] };
}

// ── Elsenburg (Western Cape Agriculture) monthly poultry ──
// Table 1 row for the issue month ("Oct-26  frozen  fresh  IQF", R/kg) must
// agree with the report's own sentences ("…Fresh poultry was R35,26…").
export function parseElsenburgPoultry(pages) {
  const text = pages.join("\n");
  const issue = text.match(/Issue:\s*(\d{4})\/(\d{2})/);
  if (!issue) throw new Error("Elsenburg: report issue month not found.");
  const [y, m] = [Number(issue[1]), Number(issue[2])];
  const mon = MONTH_ABBR[m - 1];
  const row = text.match(new RegExp(`\\b${mon}[a-z]*-${String(y).slice(2)}\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})`, "i"));
  if (!row) throw new Error("Elsenburg: Table 1 row for the issue month not found.");
  const [frozen, fresh] = [parseZaNumber(row[1]), parseZaNumber(row[2])];
  const said = {};
  for (const s2 of text.matchAll(new RegExp(`average\\s+price\\s+for\\s+(Frozen|Fresh|IQF)\\s+poultry\\s+was\\s+R\\s?(${NUM})`, "gi"))) {
    said[s2[1].toLowerCase()] = parseZaNumber(s2[2]);
  }
  for (const [k, v] of [["frozen", frozen], ["fresh", fresh]]) {
    if (said[k] !== undefined && Math.abs(said[k] - v) > 0.005) {
      throw new Error(`Elsenburg: table and text disagree for ${k} (${v} vs ${said[k]}).`);
    }
  }
  return {
    reportDate: monthEnd(y, m),
    items: [
      { commodity_key: "chicken_fresh", price: fresh, detail: "fresh, average producer selling price excl. VAT" },
      { commodity_key: "chicken_frozen", price: frozen, detail: "frozen, average producer selling price excl. VAT" },
    ],
  };
}

// ── SAPA monthly egg producer price ──────────────────────
// Table 1 row for the report month: [cage] [free range] all graded ungraded %repr
// (R/dozen). Graded R/dozen × 2.5 = per tray of 30.
export function parseSapaEggs(pages, fileUrl = "") {
  const text = pages.join("\n");
  const fm = String(fileUrl).match(/\/(\d{4})-(\d{2})-Egg-producer-price-report\.pdf$/i);
  if (!fm) throw new Error("SAPA: report month not found in the file name.");
  const [y, m] = [Number(fm[1]), Number(fm[2])];
  if (!/Monthly egg producer prices \(R\/doz\)/i.test(text)) throw new Error("SAPA: monthly egg price table not found.");
  const label = new RegExp(`^\\s*${MONTH_ABBR[m - 1]}[a-z]*\\s+${String(y).slice(2)}\\b(.*)$`, "im");
  const row = text.match(label);
  if (!row) throw new Error("SAPA: table row for the report month not found.");
  const nums = (row[1].match(/\d+[.,]\d+/g) || []).map((n) => Number(n.replace(",", ".")));
  if (nums.length < 4) throw new Error("SAPA: unexpected egg table layout.");
  const graded = nums[nums.length - 3];
  return {
    reportDate: monthEnd(y, m),
    items: [{
      commodity_key: "eggs_large",
      price: Math.round(graded * 2.5 * 100) / 100,
      detail: `graded eggs R${graded.toFixed(2).replace(".", ",")}/dozen, shown per tray of 30`,
    }],
  };
}

// ── Sources ───────────────────────────────────────────────
export const SOURCES = [
  {
    key: "sagis",
    name: "SAGIS weekly bulletin",
    host: "www.sagis.org.za",
    search: "SWB",
    pattern: /\/SWB_?[0-9-]+\.pdf$/i,
    label: (url) => `SAGIS weekly bulletin ${(url.match(/SWB_?([0-9-]+)\.pdf$/i) || [])[1] || ""}`.trim(),
    parse: (pages) => parseSagis(pages),
    // Prices are on the first page; stop early.
    maxPages: 2,
  },
  {
    key: "rpo",
    name: "RPO weekly price information",
    host: "rpo.co.za",
    search: "Week",
    pattern: /\/Week-\d+-\d{4}\.pdf$/i,
    label: (url) => {
      const m = url.match(/Week-(\d+)-(\d{4})\.pdf$/i);
      return m ? `RPO price information week ${m[1]} ${m[2]}` : "RPO price information";
    },
    parse: (pages) => parseRpo(pages),
    maxPages: 3,
  },
  {
    key: "amt",
    name: "AMT weekly livestock report",
    host: "amtrends.co.za",
    search: "Weekly-Livestock-Report",
    pattern: /\/AMT-Weekly-Livestock-Report[^/]*\.pdf$/i,
    label: (url) => {
      const m = url.match(/Report-No-(\d+)-(\d{4})/i);
      return m ? `AMT weekly livestock report no. ${m[1]} ${m[2]}` : "AMT weekly livestock report";
    },
    parse: (pages, url) => parseAmt(pages, url),
    maxPages: 6,
  },
  {
    key: "elsenburg",
    name: "Elsenburg monthly poultry report",
    host: "www.elsenburg.com",
    search: "LIVESTOCK-REPORT_POULTRY",
    pattern: /\/LIVESTOCK-REPORT_POULTRY-[A-Z]+-\d{4}\.pdf$/i,
    label: (url) => {
      const mm = url.match(/POULTRY-([A-Z]+)-(\d{4})\.pdf$/i);
      return mm ? `Elsenburg poultry report ${mm[1]} ${mm[2]}` : "Elsenburg poultry report";
    },
    parse: (pages) => parseElsenburgPoultry(pages),
    maxPages: 2,
  },
  {
    key: "sapa",
    name: "SAPA egg producer price report",
    host: "www.sapoultry.co.za",
    search: "Egg-producer-price-report",
    pattern: /\/\d{4}-\d{2}-Egg-producer-price-report\.pdf$/i,
    label: (url) => {
      const mm = url.match(/\/(\d{4})-(\d{2})-Egg/i);
      return mm ? `SAPA egg producer price report ${mm[2]}/${mm[1]}` : "SAPA egg producer price report";
    },
    parse: (pages, url) => parseSapaEggs(pages, url),
    maxPages: 2,
  },
];

// ── Network + PDF text (used by the API route) ───────────
export async function findLatestReport(source) {
  const qs = `search=${encodeURIComponent(source.search)}&mime_type=application/pdf&orderby=date&order=desc&per_page=20&_fields=date,source_url`;
  const res = await fetch(`https://${source.host}/wp-json/wp/v2/media?${qs}`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`${source.name}: report list returned HTTP ${res.status}.`);
  const list = await res.json();
  const hit = (Array.isArray(list) ? list : []).find((x) => source.pattern.test(x?.source_url || ""));
  if (!hit) throw new Error(`${source.name}: no matching report found in the site's file list.`);
  const url = hit.source_url;
  if (new URL(url).hostname !== source.host) throw new Error(`${source.name}: report is on an unexpected host.`);
  return { url, published: hit.date };
}

export async function downloadPdf(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(40000) });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}.`);
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_PDF_BYTES) throw new Error("Report is larger than 20 MB.");
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_PDF_BYTES) throw new Error("Report is larger than 20 MB.");
  if (String.fromCharCode(...buf.slice(0, 5)) !== "%PDF-") throw new Error("Downloaded file is not a PDF.");
  return buf;
}

/** Text of the first `maxPages` pages, one string per page (lines kept). */
export async function pdfPages(buf, maxPages = 5) {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(buf);
  const pages = [];
  const n = Math.min(pdf.numPages, maxPages);
  for (let i = 1; i <= n; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((it) => (it.str || "") + (it.hasEOL ? "\n" : " ")).join("").replace(/[ \t]+\n/g, "\n"));
  }
  return pages;
}
