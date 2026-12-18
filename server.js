import express from "express";
import cors from "cors";

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors());
app.use(express.json());

const API_TOKEN =
  process.env.SPORTMONKS_API_TOKEN ||
  process.env.SPORTMONKS_API_KEY ||
  process.env.FOOTBALL_API_KEY ||
  "";

const BASE_URL = "https://api.sportmonks.com/v3/football";

function normalizeFixture(item) {
  const participants = Array.isArray(item?.participants) ? item.participants : [];
  const homeObj =
    participants.find((p) => p?.meta?.location === "home") || participants[0];
  const awayObj =
    participants.find((p) => p?.meta?.location === "away") || participants[1];

  const lineups = Array.isArray(item?.lineups) ? item.lineups : [];
  // Sportmonks: type_id 11 umumnya Starting XI (minimal 22 pemain untuk 2 tim)
  const startingXI = lineups.filter((l) => l?.type_id === 11);
  const hasOfficialLineup = startingXI.length >= 22 || lineups.length >= 22;

  return {
    id: String(item?.id ?? ""),
    league: item?.league?.name || item?.name || "Football",
    home: homeObj?.name || item?.name?.split(" vs ")?.[0] || "Home",
    away: awayObj?.name || item?.name?.split(" vs ")?.[1] || "Away",
    kickoff: (() => {
  const raw = item?.starting_at;
  if (!raw) return null;
  const iso = String(raw).includes("T") ? String(raw) : String(raw).replace(" ", "T") + "Z";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
})(),
kickoffLabel: item?.starting_at || null,

    status: hasOfficialLineup ? "XI_READY" : "WAITING_XI",
    hasOfficialLineup,
    lineupCount: startingXI.length || lineups.length,
    raw: item,
  };
}

app.get("/", (req, res) => {
  res.json({
    service: "pitchquant-backend",
    provider: "sportmonks-v3",
    status: "ok",
    endpoints: ["/api/health", "/api/fixtures?date=YYYY-MM-DD"],
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    provider: "sportmonks-v3",
    hasKey: Boolean(API_TOKEN),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/fixtures", async (req, res) => {
  const date =
    String(req.query.date || "").trim() ||
    new Date().toISOString().slice(0, 10);

  if (!API_TOKEN) {
    return res.status(400).json({
      ok: false,
      error: "MISSING_API_TOKEN",
      message: "Isi SPORTMONKS_API_TOKEN di Railway Variables.",
      fixtures: [],
    });
  }

  const url = `${BASE_URL}/fixtures/date/${encodeURIComponent(
    date
  )}?api_token=${encodeURIComponent(
    API_TOKEN
  )}&include=participants;league;lineups`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    const json = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("[sportmonks error]", response.status, json);
      return res.status(response.status).json({
        ok: false,
        error: "SPORTMONKS_ERROR",
        upstreamStatus: response.status,
        message: json?.message || "Gagal mengambil data dari Sportmonks",
        fixtures: [],
      });
    }

    const list = Array.isArray(json?.data) ? json.data : [];
    const fixtures = list.map(normalizeFixture);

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
      message: err?.message || "Gagal menghubungi Sportmonks",
      fixtures: [],
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`PitchQuant Sportmonks backend listening on port ${PORT}`);
});
