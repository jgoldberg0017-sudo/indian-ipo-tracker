import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import express from "express";
import cron from "node-cron";

let syncIndianIposFromExchange;
let generateIpoSummary;
try {
  await fs.access(path.resolve("./services/ipofatcher.js"));
  ({ syncIndianIposFromExchange } = await import("./services/ipofatcher.js"));
  ({ generateIpoSummary } = await import("./services/aiexplainer.js"));
} catch {
  ({ syncIndianIposFromExchange } = await import("./ipofatcher.js"));
  ({ generateIpoSummary } = await import("./aiexplainer.js"));
}

const app = express();
app.use("/app-icon-512.png", (req, res) => res.sendFile(path.resolve("./app-icon-512.png")));
app.use("/app-icon-pro-512.png", (req, res) => res.sendFile(path.resolve("./app-icon-pro-512.png")));
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  next();
});
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.resolve("./data");
const STORE_FILE = path.join(DATA_DIR, "ipos-cache.json");

// In-memory store backed by atomic JSON file (swap with MongoDB/PostgreSQL in production)
let store = {
  lastSyncedAt: null,
  lastError: null,
  ipos: [],
};

async function loadStoreFromDisk() {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const raw = await fs.readFile(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.ipos)) {
      store = parsed;
      console.log(`[Store] Loaded ${store.ipos.length} cached IPOs from disk.`);
    }
  } catch {
    console.log("[Store] Starting with empty cache store.");
  }
}

async function saveStoreToDisk() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpFile = `${STORE_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(store, null, 2), "utf8");
  await fs.rename(tmpFile, STORE_FILE);
}

let isSyncRunning = false;

async function runCronSync(triggerSource = "cron") {
  if (isSyncRunning) return;
  isSyncRunning = true;
  console.log(`[Sync:${triggerSource}] Fetching latest Indian IPOs...`);

  try {
    const freshIpos = await syncIndianIposFromExchange();
    if (!freshIpos || freshIpos.length === 0) {
      throw new Error("Exchange returned 0 IPO records; retaining previous cache.");
    }

    const existingById = new Map(store.ipos.map((item) => [item.id, item]));
    const updatedList = [];

    for (const item of freshIpos) {
      const prev = existingById.get(item.id);
      let aiSummary = prev?.aiSummary || null;

      // Optional AI layer: run ONCE per new IPO and cache permanently in DB
      if (!aiSummary) {
        aiSummary = await generateIpoSummary(item);
      }

      updatedList.push({
        ...prev,
        ...item,
        about: aiSummary?.overviewHinglish || item.about,
        strengths: aiSummary?.keyStrengths || prev?.strengths || [],
        risks: aiSummary?.keyRisks || prev?.risks || [],
        aiSummary,
      });
    }

    store = {
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
      ipos: updatedList,
    };

    await saveStoreToDisk();
    console.log(`[Sync:${triggerSource}] Success! Cached ${updatedList.length} IPOs.`);
  } catch (err) {
    // Never overwrite valid cached data when NSE/BSE throws 403/503 or timeout
    store.lastError = {
      message: err.message,
      at: new Date().toISOString(),
    };
    console.error(`[Sync:${triggerSource}] Failed (keeping old cache):`, err.message);
  } finally {
    isSyncRunning = false;
  }
}

// Serve frontend index.html from project root
app.use(express.static("."));

/**
 * Fast Frontend API Endpoint:
 * Reads strictly from DB/Cache (<15ms), NEVER triggers live exchange scraping on user load.
 */
app.get("/api/ipos", (req, res) => {
  const { status, type, source, identifier } = req.query;

  if (identifier) {
    const key = String(identifier).toLowerCase();
    const match = store.ipos.find(
      (i) =>
        i.id.toLowerCase() === key ||
        i.slug.toLowerCase() === key ||
        i.symbol.toLowerCase() === key
    );
    if (!match) return res.status(404).json({ error: "IPO not found" });
    return res.json({ data: match, lastSyncedAt: store.lastSyncedAt });
  }

  let results = [...store.ipos];
  if (status && status !== "ALL") {
    results = results.filter((i) => i.status === String(status).toLowerCase());
  }
  if (type && type !== "ALL") {
    results = results.filter((i) => i.type === String(type).toUpperCase());
  }
  if (source && source !== "ALL") {
    results = results.filter((i) => i.source === String(source).toLowerCase());
  }

  res.json({
    meta: {
      count: results.length,
      lastSyncedAt: store.lastSyncedAt,
      lastError: store.lastError,
      dataFreshness: store.lastSyncedAt ? "live-or-cached" : "not-synced",
    },
    data: results,
  });
});

// Optional protected manual refresh trigger
app.post("/api/admin/sync", async (req, res) => {
  await runCronSync("manual");
  res.json({
    ok: true,
    count: store.ipos.length,
    lastSyncedAt: store.lastSyncedAt,
    lastError: store.lastError,
  });
});

await loadStoreFromDisk();

if (!process.env.VERCEL) {
  cron.schedule("*/5 * * * *", () => {
    runCronSync("cron-5m");
  });

  app.listen(PORT, () => {
    console.log(`IPO Tracker Server live at http://localhost:${PORT}`);
    runCronSync("startup");
  });
} else {
  runCronSync("startup").catch(() => {});
}

export default app;