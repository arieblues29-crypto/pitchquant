import express from "express";
import cors from "cors";

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(express.json());

const API_KEY =
  process.env.SPORTMING_API_KEY ||
  process.env.FOOTBALL_API_KEY ||
  process.env.API_KEY ||
  "";

const BASE_URL = (
  process.env.SPORTMING_BASE_URL || "https://api.sportming.com"
).replace(/\/+$/, "");

const FIXTURES_PATH = process.env.SPORTMING_FIXTURES_PATH || "/fixtures";
const AUTH_HEADER = process.env.SPORTMING_AUTH_HEADER || "x-api-key";
const AUTH_PREFIX = process.env.SPORTMING_AUTH_PREFIX || "";

function buildAuthHeaders() {
  const headers = { Accept: "application/json" };
  if (!API_KEY) return headers;

  if (AUTH_HEADER.toLowerCase() === "authorization") {
    headers.Authorization = AUTH_PREFIX
      ? `${AUTH_PREFIX} ${API_KEY}`
      : `Bearer ${API_KEY}`;
  } else {
    headers[AUTH_HEADER] = AUTH_PREFIX ? `${AUTH_PREFIX} ${API_KEY}` : API_KEY;
  }
  return headers;
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.fixtures)) return payload.fixtures;
  if (Array.isArray(payload?.response)) return payload.response;
  if (Array.isArray(payload?.events)) return payload.events;
  return [];
}

function normalizeFixture(item, index) {
  const home =
    item?.homeTeam?.name ||
    item?.teams?.home?.name ||
    item?.home_team ||
    item?.home ||
    "Home";
  const away =
    item?.awayTeam?.name ||
    item?.teams?.away?.name ||
    item?.away_team ||
    item?.away ||
    "Away";
  const league =
    item?.league?.name || item?.competition?.name || item?.league || "League";
  const kickoff =
    item?.kickoff ||
    item?.date ||
    item?.fixture?.date ||
    item?.start_time ||
    null;

  const lineups = item?.lineups || item?.starting_xi || null;
  const hasOfficialLineup = Boolean(
    Array.isArray(lineups) ? lineups.length >= 2 : lineups && Object.keys(lineups).length >= 2
  );

  return {
    id: String(item?.id ?? item?.fixture?.id ?? `match-${index}`),
    league,
    home,
    away,
    kickoff,
    status: hasOfficialLineup ? "XI_READY" : "WAITING_XI",
    hasOfficialLineup,
    raw: item,
  };
}

app.get("/", (req, res) => {
  res.json({
    service: "pitchquant-backend",
    status: "ok",
    endpoints: ["/api/health", "/api/fixtures?date=YYYY-MM-DD"],
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    provider: "sportming",
    hasKey: Boolean(API_KEY),
    baseUrl: BASE_URL,
    fixturesPath: FIXTURES_PATH,
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/fixtures", async (req, res) => {
  const date =
    String(req.query.date || "").trim() ||
    new Date().toISOString().slice(0, 10);

  if (!API_KEY) {
    return res.status(400).json({
      ok: false,
      error: "MISSING_API_KEY",
      message: "Set SPORTMING_API_KEY di Railway Variables.",
      fixtures: [],
    });
  }

  const url = new URL(`${BASE_URL}${FIXTURES_PATH.startsWith("/") ? "" : "/"}${FIXTURES_PATH}`);
  url.searchParams.set("date", date);

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: buildAuthHeaders(),
    });

    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }

    if (!response.ok) {
      console.error("[sportming error]", response.status, text.slice(0, 500));
      return res.status(response.status).json({
        ok: false,
        error: "UPSTREAM_ERROR",
        upstreamStatus: response.status,
        url: url.toString(),
        detail: typeof json === "string" ? json.slice(0, 300) : json,
        fixtures: [],
      });
    }

    const rawList = extractList(json);
    const fixtures = rawList.map(normalizeFixture);

    return res.json({
      ok: true,
      date,
      count: fixtures.length,
      fixtures,
    });
  } catch (err) {
    console.error("[fetch failed]", err);
    return res.status(502).json({
      ok: false,
      error: "FETCH_FAILED",
      message: err?.message || "Gagal menghubungi sportming",
      url: url.toString(),
      fixtures: [],
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`PitchQuant backend listening on port ${PORT}`);
});
