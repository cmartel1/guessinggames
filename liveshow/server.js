"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const QRCode = require("qrcode");
const { Server } = require("socket.io");
const { Game } = require("./lib/game");

const ROOT = __dirname;
const SITE_ROOT = path.join(ROOT, "..");
const config = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
const questions = JSON.parse(fs.readFileSync(path.join(ROOT, "questions.json"), "utf8"));

const PORT = Number(process.env.PORT) || config.port || 3000;
const HOST_PASSWORD = process.env.ADMIN_PASSWORD || process.env.HOST_PASSWORD || "";

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: true,
    methods: ["GET", "POST"],
  },
});

const game = new Game({ config, questions });
const hostTokens = new Set();
const socketsByPlayer = new Map();

app.use(express.json({ limit: "32kb" }));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});
function noStore(_req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

app.use("/css", noStore, express.static(path.join(ROOT, "css")));
app.use("/js", noStore, express.static(path.join(ROOT, "js")));
app.use("/liveshow/css", noStore, express.static(path.join(ROOT, "css")));
app.use("/liveshow/js", noStore, express.static(path.join(ROOT, "js")));
app.use("/liveshow/categories", noStore, express.static(path.join(ROOT, "categories")));
app.use("/images", express.static(path.join(SITE_ROOT, "images"), { maxAge: "1d" }));
app.use("/liveshow/images", express.static(path.join(SITE_ROOT, "images"), { maxAge: "1d" }));
app.use("/logos", express.static(path.join(SITE_ROOT, "logos"), { maxAge: "1d" }));
app.use("/liveshow/logos", express.static(path.join(SITE_ROOT, "logos"), { maxAge: "1d" }));
app.use("/liveshow/rounds", noStore, express.static(path.join(ROOT, "rounds")));
app.get(["/og.jpg", "/liveshow/og.jpg"], (_req, res) => {
  res.sendFile(path.join(ROOT, "og.jpg"));
});
app.get(["/questions.json", "/liveshow/questions.json"], noStore, (_req, res) => {
  res.sendFile(path.join(ROOT, "questions.json"));
});

function isIPv4(net) {
  return net && (net.family === "IPv4" || net.family === 4) && !net.internal;
}

function isPrivateLan(ip) {
  return (
    ip.startsWith("192.168.") ||
    ip.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)
  );
}

function lanIPv4() {
  const nets = os.networkInterfaces();
  const wifi = [];
  const other = [];
  for (const [name, entries] of Object.entries(nets)) {
    for (const net of entries || []) {
      if (!isIPv4(net)) continue;
      if (/^(en|eth|wlan)\d*$/i.test(name) || name === "en0") wifi.push(net.address);
      else other.push(net.address);
    }
  }
  return wifi.find(isPrivateLan) || other.find(isPrivateLan) || wifi[0] || other[0] || "127.0.0.1";
}

function isLoopbackHost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function isSafeJoinUrl(value) {
  try {
    const url = new URL(String(value || ""));
    const allowed = new Set([
      "/play",
      "/play.html",
      "/liveshow/play",
      "/liveshow/play.html",
      "/liveshow/round2-play",
      "/liveshow/round2-play.html",
      "/liveshow/round3-play",
      "/liveshow/round3-play.html",
      "/liveshow/round4-play",
      "/liveshow/round4-play.html",
    ]);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      allowed.has(url.pathname) &&
      !isLoopbackHost(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch (_error) {
    return false;
  }
}

function publicBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");

  const protoHeader = req.headers["x-forwarded-proto"];
  const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || "http")
    .split(",")[0]
    .trim();
  const hostHeader = req.headers["x-forwarded-host"] || req.headers.host || "";
  const host = String(hostHeader).split(",")[0].trim();
  const hostname = host.split(":")[0];
  if (hostname && !isLoopbackHost(hostname) && hostname !== "0.0.0.0") {
    return `${proto}://${host.includes(":") ? host : `${hostname}:${PORT}`}`;
  }
  return `http://${lanIPv4()}:${PORT}`;
}

function joinUrl(req) {
  const requested = req.query && req.query.u;
  if (isSafeJoinUrl(requested)) return String(requested);
  const round = Number(req.query && req.query.round);
  if (round === 2 || round === 3 || round === 4) {
    return `${publicBaseUrl(req)}/liveshow/round${round}-play.html`;
  }
  return `${publicBaseUrl(req)}/liveshow/play.html`;
}

app.get("/api/info", (req, res) => {
  res.json({
    joinUrl: joinUrl(req),
    playerCount: game.connectedPlayers().length,
    phase: game.phase,
    questionTimeSeconds: config.questionTimeSeconds,
  });
});

app.get("/api/qr", async (req, res) => {
  try {
    const png = await QRCode.toBuffer(joinUrl(req), {
      type: "png",
      width: 360,
      margin: 1,
      color: { dark: "#0f0f0f", light: "#ffffff" },
    });
    res.set("Cache-Control", "no-store");
    res.type("png").send(png);
  } catch (error) {
    res.status(500).json({ error: "Could not create QR code." });
  }
});

function sendShowFile(filePath) {
  return (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.sendFile(filePath);
  };
}

function redirectTo(target) {
  return (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.redirect(302, target);
  };
}

app.get(["/", "/livegame.html", "/liveshow", "/liveshow.html", "/liveshow/", "/liveshow/livegame.html", "/liveshow/liveshow.html"], sendShowFile(path.join(ROOT, "liveshow.html")));

app.get(["/host", "/host.html"], redirectTo("/liveshow/host.html"));
app.get(["/play", "/play.html"], redirectTo("/liveshow/play.html"));
app.get(["/category", "/category.html", "/categories.html"], redirectTo("/liveshow/category.html"));
app.get(["/person", "/person.html"], redirectTo("/liveshow/categories/person.html"));
app.get(["/place", "/place.html"], redirectTo("/liveshow/categories/place.html"));
app.get(["/thing", "/thing.html"], redirectTo("/liveshow/categories/thing.html"));
app.get(["/character", "/character.html"], redirectTo("/liveshow/categories/character.html"));
app.get(["/action", "/action.html"], redirectTo("/liveshow/categories/action.html"));

app.get(["/liveshow/host", "/liveshow/host.html"], sendShowFile(path.join(ROOT, "host.html")));
app.get(["/liveshow/play", "/liveshow/play.html"], sendShowFile(path.join(ROOT, "play.html")));
app.get(["/liveshow/category", "/liveshow/category.html", "/liveshow/categories.html"], sendShowFile(path.join(ROOT, "category.html")));
app.get(["/liveshow/round2", "/liveshow/round2.html"], sendShowFile(path.join(ROOT, "round2.html")));
app.get(["/liveshow/round3", "/liveshow/round3.html"], sendShowFile(path.join(ROOT, "round3.html")));
app.get(["/liveshow/round4", "/liveshow/round4.html"], sendShowFile(path.join(ROOT, "round4.html")));
app.get(["/liveshow/superheroes", "/liveshow/superheroes.html"], sendShowFile(path.join(ROOT, "superheroes.html")));
app.get(["/liveshow/boardgames", "/liveshow/boardgames.html"], sendShowFile(path.join(ROOT, "boardgames.html")));
app.get(["/liveshow/fastfood", "/liveshow/fastfood.html"], sendShowFile(path.join(ROOT, "fastfood.html")));
app.get(["/liveshow/round2-play", "/liveshow/round2-play.html"], sendShowFile(path.join(ROOT, "round2-play.html")));
app.get(["/liveshow/round3-play", "/liveshow/round3-play.html"], sendShowFile(path.join(ROOT, "round3-play.html")));
app.get(["/liveshow/round4-play", "/liveshow/round4-play.html"], sendShowFile(path.join(ROOT, "round4-play.html")));
app.get(["/categoryselector", "/categoryselector.html"], redirectTo("/liveshow/categoryselector.html"));
app.get(["/liveshow/categoryselector", "/liveshow/categoryselector.html"], sendShowFile(path.join(ROOT, "categoryselector.html")));
app.get(["/liveshow/categories/person", "/liveshow/categories/person.html"], sendShowFile(path.join(ROOT, "categories", "person.html")));
app.get(["/liveshow/categories/place", "/liveshow/categories/place.html"], sendShowFile(path.join(ROOT, "categories", "place.html")));
app.get(["/liveshow/categories/thing", "/liveshow/categories/thing.html"], sendShowFile(path.join(ROOT, "categories", "thing.html")));
app.get(["/liveshow/categories/character", "/liveshow/categories/character.html"], sendShowFile(path.join(ROOT, "categories", "character.html")));
app.get(["/liveshow/categories/action", "/liveshow/categories/action.html"], sendShowFile(path.join(ROOT, "categories", "action.html")));
app.get(["/liveshow/categories/superheroes", "/liveshow/categories/superheroes.html"], sendShowFile(path.join(ROOT, "categories", "superheroes.html")));
app.get(["/liveshow/categories/boardgames", "/liveshow/categories/boardgames.html"], sendShowFile(path.join(ROOT, "categories", "boardgames.html")));
app.get(["/liveshow/categories/fastfood", "/liveshow/categories/fastfood.html"], sendShowFile(path.join(ROOT, "categories", "fastfood.html")));

function isHost(socket) {
  return socket.data.role === "host" && hostTokens.has(socket.data.hostToken);
}

function emitHostState() {
  io.to("hosts").emit("state", game.hostState());
}

function emitPlayerState(playerId) {
  const socketId = socketsByPlayer.get(playerId);
  if (!socketId) return;
  io.to(socketId).emit("state", game.playerState(playerId));
}

function emitAllPlayers() {
  for (const playerId of game.players.keys()) {
    emitPlayerState(playerId);
  }
}

function broadcast() {
  emitHostState();
  emitAllPlayers();
}

function scheduleReveal() {
  game.clearTimer();
  const wait = Math.max(0, game.questionEndsAt - Date.now());
  game.timer = setTimeout(() => {
    if (game.phase === "question") {
      game.reveal();
      broadcast();
    }
  }, wait + 30);
}

function maybeRevealEarly() {
  if (game.phase === "question" && game.allConnectedAnswered()) {
    game.reveal();
    broadcast();
  }
}

io.on("connection", (socket) => {
  socket.on("host:auth", (payload, cb) => {
    const password = payload && payload.password;
    const existing = payload && payload.token;
    const okPassword =
      Boolean(HOST_PASSWORD) && typeof password === "string" && password === HOST_PASSWORD;
    const okToken = typeof existing === "string" && hostTokens.has(existing);

    if (!okPassword && !okToken) {
      if (typeof cb === "function") cb({ ok: false, error: "Wrong host password." });
      return;
    }

    const token = okToken ? existing : crypto.randomBytes(24).toString("hex");
    hostTokens.add(token);
    socket.data.role = "host";
    socket.data.hostToken = token;
    socket.join("hosts");
    if (typeof cb === "function") {
      cb({
        ok: true,
        token,
        joinUrl: null,
        state: game.hostState(),
      });
    }
  });

  socket.on("host:start", (_payload, cb) => {
    if (!isHost(socket)) return;
    const result = game.start();
    if (result.ok) {
      scheduleReveal();
      broadcast();
    }
    if (typeof cb === "function") cb(result);
  });

  socket.on("host:show-correct", (_payload, cb) => {
    if (!isHost(socket)) return;
    const result = game.showCorrectAnswer();
    if (result.ok) broadcast();
    if (typeof cb === "function") cb(result);
  });

  socket.on("host:leaderboard", (_payload, cb) => {
    if (!isHost(socket)) return;
    const result = game.showLeaderboard();
    if (result.ok) broadcast();
    if (typeof cb === "function") cb(result);
  });

  socket.on("host:next", (_payload, cb) => {
    if (!isHost(socket)) return;
    let result;
    if (game.phase === "reveal") result = game.continueFromReveal();
    else if (game.phase === "leaderboard") result = game.continueFromLeaderboard();
    else result = { ok: false, error: "Nothing to continue." };

    if (result.ok) {
      if (game.phase === "question") scheduleReveal();
      broadcast();
    }
    if (typeof cb === "function") cb(result);
  });

  socket.on("host:again", (_payload, cb) => {
    if (!isHost(socket)) return;
    const result = game.playAgain();
    broadcast();
    if (typeof cb === "function") cb(result);
  });

  socket.on("player:join", (payload, cb) => {
    const result = game.addPlayer(payload && payload.nickname);
    if (!result.ok) {
      if (typeof cb === "function") cb(result);
      return;
    }
    socket.data.role = "player";
    socket.data.playerId = result.player.id;
    socketsByPlayer.set(result.player.id, socket.id);
    broadcast();
    if (typeof cb === "function") {
      cb({
        ok: true,
        playerId: result.player.id,
        token: result.player.token,
        state: game.playerState(result.player.id),
      });
    }
  });

  socket.on("player:rejoin", (payload, cb) => {
    const result = game.rejoinPlayer(payload && payload.playerId, payload && payload.token);
    if (!result.ok) {
      if (typeof cb === "function") cb(result);
      return;
    }
    socket.data.role = "player";
    socket.data.playerId = result.player.id;
    socketsByPlayer.set(result.player.id, socket.id);
    broadcast();
    if (typeof cb === "function") {
      cb({ ok: true, state: game.playerState(result.player.id) });
    }
  });

  socket.on("player:answer", (payload, cb) => {
    if (socket.data.role !== "player" || !socket.data.playerId) {
      if (typeof cb === "function") cb({ ok: false, error: "Join first." });
      return;
    }
    const result = game.submitAnswer(socket.data.playerId, payload && payload.choice);
    if (result.ok) {
      emitHostState();
      emitPlayerState(socket.data.playerId);
      maybeRevealEarly();
    }
    if (typeof cb === "function") cb(result);
  });

  socket.on("disconnect", () => {
    if (socket.data.role === "player" && socket.data.playerId) {
      const current = socketsByPlayer.get(socket.data.playerId);
      if (current === socket.id) {
        socketsByPlayer.delete(socket.data.playerId);
        game.markDisconnected(socket.data.playerId);
        if (game.phase === "question") maybeRevealEarly();
        broadcast();
      }
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  const lan = lanIPv4();
  console.log(`Guessing Games Live running`);
  console.log(`Show home:    http://localhost:${PORT}/liveshow/liveshow.html`);
  console.log(`Host screen:  http://localhost:${PORT}/liveshow/host.html`);
  console.log(`Player join:  http://localhost:${PORT}/liveshow/play.html`);
  console.log(`Phone join:   http://${lan}:${PORT}/liveshow/play.html`);
});
