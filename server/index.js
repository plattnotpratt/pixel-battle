// Pixel Battle with Socket.IO for real-time updates
const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");
const path = require("path");
const http = require("http");
require('dotenv').config()

const app = express();
const server = http.createServer(app);
const { Server } = require("socket.io");
const io = new Server(server, {
  cors: {
    origin: "*", // in production, lock this down to your domain
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3001;

// grid config
const GRID_W = 50;
const GRID_H = 50;
const DEFAULT_COLOR = "#ffffff";

app.use(cors());
app.use(express.json());
app.use(express.static(path.resolve(__dirname, "public"))); // serve frontend

// DB setup
const db = new Database(path.resolve(__dirname, "pixels.db"));
db.pragma("journal_mode = WAL");

db.prepare(`
  CREATE TABLE IF NOT EXISTS pixels (
    x INTEGER NOT NULL,
    y INTEGER NOT NULL,
    color TEXT NOT NULL,
    PRIMARY KEY (x, y)
  )
`).run();

// seed if empty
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

// helper: get all pixels
function getAllPixels() {
  return db.prepare("SELECT x,y,color FROM pixels").all();
}

// REST endpoints remain available (fallback)
app.get("/pixels", (req, res) => {
  res.json({ width: GRID_W, height: GRID_H, pixels: getAllPixels() });
});

app.post("/pixel", (req, res) => {
  const { x, y, color } = req.body;
  try {
    const validated = validatePixel(x, y, color);
    applyPixel(validated.x, validated.y, validated.color);
    // broadcast update to all sockets
    io.emit("pixel_update", { x: validated.x, y: validated.y, color: validated.color });
    res.json({ ok: true, x: validated.x, y: validated.y, color: validated.color });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// validation helper
function validatePixel(x, y, color) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || typeof color !== "string") {
    throw new Error("Invalid payload. Expect { x, y, color }");
  }
  if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) {
    throw new Error("Coordinates out of bounds");
  }
  if (!/^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})$/.test(color)) {
    throw new Error("Color must be a hex string like #rrggbb");
  }
  return { x, y, color };
}

// apply to DB
const updateStmt = db.prepare("UPDATE pixels SET color = ? WHERE x = ? AND y = ?");
const insertStmt = db.prepare("INSERT OR REPLACE INTO pixels (x,y,color) VALUES (?, ?, ?)");
function applyPixel(x, y, color) {
  const info = updateStmt.run(color, x, y);
  if (info.changes === 0) {
    insertStmt.run(x, y, color);
  }
}

// Socket.IO logic
io.on("connection", (socket) => {
  console.log("socket connected:", socket.id);

  // send the initial grid to client
  socket.emit("init", { width: GRID_W, height: GRID_H, pixels: getAllPixels() });

  // client paints a pixel
  socket.on("paint", (payload) => {
    try {
      const { x, y, color } = payload;
      const validated = validatePixel(x, y, color);
      applyPixel(validated.x, validated.y, validated.color);
      // broadcast updated pixel to everyone
      io.emit("pixel_update", { x: validated.x, y: validated.y, color: validated.color });
    } catch (err) {
      // notify the origin client of validation error
      socket.emit("error_msg", { message: err.message });
    }
  });

  // reset canvas (client asked)
  socket.on("reset_canvas", async () => {
    console.log("reset requested by", socket.id);
    const trx = db.transaction(() => {
      const stmt = db.prepare("UPDATE pixels SET color = ? WHERE 1=1");
      stmt.run(DEFAULT_COLOR);
    });
    trx();
    // notify everyone: clients can then fetch /pixels or rely on this event to redraw
    io.emit("canvas_reset", { defaultColor: DEFAULT_COLOR });
  });

  socket.on("disconnect", () => {
    console.log("socket disconnected:", socket.id);
  });
});

server.listen(PORT, () => {
  console.log(`Pixel Battle backend + sockets listening on http://localhost:${PORT}`);
});
