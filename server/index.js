// Simple Express backend with SQLite persistence for a pixel grid
const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3001;

// change these for a different grid size
const GRID_W = 50;
const GRID_H = 50;
const DEFAULT_COLOR = "#ffffff";

app.use(cors());
app.use(express.json());

// DB setup
const db = new Database(path.resolve(__dirname, "pixels.db"));
db.pragma("journal_mode = WAL");

// Create table if missing
db.prepare(`
  CREATE TABLE IF NOT EXISTS pixels (
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    color TEXT NOT NULL,
    PRIMARY KEY (x, y)
  )
`).run();

// Helper: seed missing pixels with default color (only runs once if empty)
const count = db.prepare("SELECT COUNT(*) as c FROM pixels").get().c;
if (count === 0) {
  const insert = db.prepare("INSERT INTO pixels (x, y, color) VALUES (?, ?, ?)");
  const insertMany = db.transaction((cells) => {
    for (const c of cells) insert.run(c.x, c.y, c.color);
  });
  const cells = [];
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      cells.push({ x, y, color: DEFAULT_COLOR });
    }
  }
  insertMany(cells);
  console.log(`Seeded ${cells.length} pixels`);
}

// GET /pixels -> returns all pixels (as flat array)
app.get("/pixels", (req, res) => {
  const stmt = db.prepare("SELECT x,y,color FROM pixels");
  const rows = stmt.all();
  res.json({ width: GRID_W, height: GRID_H, pixels: rows });
});

// POST /pixel -> { x, y, color } - updates a single pixel
app.post("/pixel", (req, res) => {
  const { x, y, color } = req.body;
  if (!Number.isInteger(x) || !Number.isInteger(y) || typeof color !== "string") {
    return res.status(400).json({ error: "Invalid payload. Expect { x, y, color }" });
  }
  if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) {
    return res.status(400).json({ error: "Coordinates out of bounds" });
  }
  // Basic validation for color hex (#RRGGBB or #RGB)
  if (!/^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})$/.test(color)) {
    return res.status(400).json({ error: "Color must be a hex string like #rrggbb" });
  }
  const update = db.prepare("UPDATE pixels SET color = ? WHERE x = ? AND y = ?");
  const info = update.run(color, x, y);
  if (info.changes === 0) {
    // fallback: insert (shouldn't happen because we seeded)
    db.prepare("INSERT INTO pixels (x, y, color) VALUES (?, ?, ?)").run(x, y, color);
  }
  res.json({ ok: true, x, y, color });
});

// Serve frontend static if you put index.html in the same folder and want a single-server approach
app.use("/", express.static(path.resolve(__dirname, "public"))); // optional

app.listen(PORT, () => {
  console.log(`Pixel Battle backend listening on http://localhost:${PORT}`);
});
