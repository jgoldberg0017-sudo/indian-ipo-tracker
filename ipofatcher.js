import { execFile } from "node:child_process";
import { promisify } from "node:util";

const NSE_BASE = "https://www.nseindia.com";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-IN,en-GB;q=0.9,en-US;q=0.8,en;q=0.7",
  Referer: "https://www.nseindia.com/market-data/all-upcoming-issues-ipo",
  Connection: "keep-alive",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Step 1: Warm NSE homepage to obtain session cookies (nsit / nseappid).
 */
async function getNseCookieHeader() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(`${NSE_BASE}/market-data/all-upcoming-issues-ipo`, {
      headers: {
        ...BROWSER_HEADERS,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: controller.signal,
    });

    if (!res.ok) return "";
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : (res.headers.get("set-cookie") || "").split(/,(?=[^;]+=)/);

    return setCookies
      .map((c) => c.split(";")[0].trim())
      .filter(Boolean)
      .join("; ");
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNseJson(path, cookieHeader = "") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const headers = { ...BROWSER_HEADERS };
    if (cookieHeader) headers.Cookie = cookieHeader;

    const res = await fetch(`${NSE_BASE}${path}`, {
      headers,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`NSE ${path} returned HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    if (e.name === "AbortError") {
      console.warn(`Fetch aborted for ${path}`);
      return null;
    }
    console.error(`Fetch error for ${path}:`, e);
    try {
      return await fetchNseWithCurl(path);
    } catch (curlError) {
      console.error(`Curl fallback also failed for ${path}:`, curlError);
      return null;
    }
  } finally {
    clearTimeout(timer);
  }
}

const execFileAsync = promisify(execFile);

async function fetchNseWithCurl(path) {
  const { stdout } = await execFileAsync(process.platform === "win32" ? "curl.exe" : "curl", [
    "-L",
    "--fail",
    "--silent",
    "--show-error",
    "--max-time",
    "15",
    "-H",
    "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
    "-H",
    "Accept: application/json, text/plain, */*",
    "-H",
    `Referer: ${NSE_BASE}/market-data/all-upcoming-issues-ipo`,
    `${NSE_BASE}${path}`,
  ], { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(stdout);
}

const GMP_RUMORS = {
  ADD: { mean: 0, source: "InvestorGain" },
  DASRA: { mean: 25, source: "InvestorGain" },
  SILLVERTON: { mean: 9, source: "InvestorGain" },
  SVATANTRA: { mean: 1.5, source: "InvestorGain" },
  METATECH: { mean: 8, source: "InvestorGain" },
  PAPTECH: { mean: 0, source: "InvestorGain" },
  APPLCONTNR: { mean: 26, source: "InvestorGain" },
  HOTELPOLO: { mean: 0, source: "InvestorGain" },
  CARLINDIA: { mean: 97, source: "InvestorGain" },
  ANJALILAB: { mean: 310, source: "InvestorGain" },
  APAR: { mean: 0, source: "InvestorGain" },
  UJIN: { mean: 5, source: "InvestorGain" },
};

function mapStatus(rawStatus, startDate, endDate) {
  const s = String(rawStatus || "").toLowerCase();
  if (s.includes("active") || s.includes("open")) return "open";
  if (s.includes("forthcoming") || s.includes("upcoming")) return "upcoming";
  if (s.includes("listed")) return "listed";
  if (s.includes("closed")) return "closed";

  const now = new Date().toISOString().slice(0, 10);
  if (startDate && endDate) {
    if (now >= startDate && now <= endDate) return "open";
    if (now < startDate) return "upcoming";
    if (now > endDate) return "closed";
  }
  return "upcoming";
}

function normalizeNseRecord(item, defaultStatus) {
  const symbol = String(item.symbol || item.companySymbol || item.htmSym || "").trim().toUpperCase();
  const name = String(item.companyName || item.company || symbol).trim();
  const series = String(item.series || item.securityType || "EQ").toUpperCase();
  const type = series.includes("SME") ? "SME" : series.includes("DEBT") || series.includes("NCD") ? "DEBT" : "EQ";

  const startDate = item.issueStartDate || item.ipoStartDate || item.bidStartDate || item.orderStartDate || "TBA";
  const endDate = item.issueEndDate || item.ipoEndDate || item.bidEndDate || item.orderEndDate || "TBA";
  const priceRange = item.issuePrice && item.issuePrice !== "-" ? item.issuePrice : item.priceBand || item.priceRange || "TBA";
  const lotSize = Number(item.minBidQuantity || item.lotSize || 0);
  const upperPrice = Number(String(priceRange).split("-").pop()?.replace(/[^0-9.]/g, "")) || 0;
  const subTimes = Number(item.noOfTime || item.totalSubscription || item.overallSubscription || 0);
  const categorySubscription = {
    qib: Number(item.qibSubscription || item.qib || item.QIB || 0),
    nii: Number(item.nioSubscription || item.niiSubscription || item.NII || item.snii || 0),
    retail: Number(item.retailSubscription || item.retail || item.Retail || 0),
    employee: Number(item.employeeSubscription || item.employee || 0),
  };

  const gmpRumor = GMP_RUMORS[String(item.symbol || "").toUpperCase()] || null;
  const gmp = gmpRumor ? gmpRumor.mean : null;

  const rumor = GMP_RUMORS[symbol];

  return {
    id: `nse-${symbol || name.toLowerCase().replace(/\s+/g, "-")}`,
    symbol: symbol || "IPO",
    name,
    slug: `${(symbol || name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-ipo`,
    type,
    source: "nse",
    status: mapStatus(item.status || defaultStatus, startDate, endDate),
    startDate,
    endDate,
    listingDate: item.listingDate || item.linkRemovalDate || "TBA",
    priceRange,
    minQty: lotSize,
    minAmount: lotSize > 0 && upperPrice > 0 ? Math.round(lotSize * upperPrice) : 0,
    issueSize: item.issueSize ? `${item.issueSize}` : "TBA",
    about: `${name} public issue on NSE (${type} segment).`,
    schedule: [
      { event: "IPO Open Date", date: startDate },
      { event: "IPO Close Date", date: endDate },
      { event: "Listing Date", date: item.listingDate || item.linkRemovalDate || "TBA" },
    ],
    subscription: {
      timesSubscribed: subTimes,
      noOfSharesOffered: Number(item.sharesOffered || item.noOfSharesOffered || 0),
      noOfsharesBid: Number(item.sharesBid || item.noOfsharesBid || 0),
      category: categorySubscription,
      updatedAt: new Date().toISOString(),
    },
    nseInfoUrl: `https://www.nseindia.com/market-data/issue-information?symbol=${encodeURIComponent(symbol)}&series=${encodeURIComponent(series)}`,
    gmp: gmp !== null ? { mean: gmp, min: gmp, max: gmp, median: gmp, mode: gmp, updatedAt: new Date().toISOString() } : null,
    gmpRumor: gmp !== null ? { rumor: true, mean: gmp, source: gmpRumor.source, sourceUrl: "https://www.investorgain.com/report/ipo-gmp-live/331/", updatedAt: new Date().toISOString() } : null,
  };
}

/**
 * Fetches Current, Upcoming, and Past IPO feeds from NSE public endpoints
 * with jitter delays so requests stay polite and reliable.
 */
export async function syncIndianIposFromExchange() {
  const cookieHeader = await getNseCookieHeader();

  await sleep(250);
  const currentRaw = await fetchNseJson("/api/ipo-current-issue", cookieHeader);

  await sleep(250);
  const upcomingRaw = await fetchNseJson("/api/all-upcoming-issues?category=ipo", cookieHeader);

  await sleep(250);
  const pastRaw = await fetchNseJson("/api/public-past-issues", cookieHeader);

  const currentList = Array.isArray(currentRaw) ? currentRaw : currentRaw?.data || [];
  const upcomingList = Array.isArray(upcomingRaw) ? upcomingRaw : upcomingRaw?.data || [];
  const pastList = Array.isArray(pastRaw) ? pastRaw : pastRaw?.data || [];

  const merged = new Map();

  for (const row of currentList) {
    const norm = normalizeNseRecord(row, "open");
    merged.set(norm.id, norm);
  }
  for (const row of upcomingList) {
    const norm = normalizeNseRecord(row, "upcoming");
    if (!merged.has(norm.id)) merged.set(norm.id, norm);
  }
  for (const row of pastList.slice(0, 25)) {
    const norm = normalizeNseRecord(row, "listed");
    if (!merged.has(norm.id)) merged.set(norm.id, norm);
  }

  return Array.from(merged.values());
}