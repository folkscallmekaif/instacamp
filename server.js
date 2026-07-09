// InstaCamp - follow/like exchange with browser-based credits (no login)
// Run with: node server.js
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, "data", "db.json");

// Economy settings
const WELCOME_CREDITS = 6; // free credits for every new browser
const EARN_PER_TASK = 2;   // credits earned per completed task
const COST_PER_TYPE = {    // credits it costs per action requested
  instagram_follow: 2,
  instagram_like: 1.5,
};

// ---------- tiny JSON database ----------
let db = { users: {}, tasks: [], codes: {}, broadcast: "" };
try {
  db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  if (!db.codes) db.codes = {};
  if (db.broadcast === undefined) db.broadcast = "";
} catch (e) {
  /* first run - empty db */
}

// ---------- admin key (printed at startup, saved in data/admin-key.txt) ----------
const KEY_FILE = path.join(__dirname, "data", "admin-key.txt");
let ADMIN_KEY;
try {
  ADMIN_KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
} catch (e) {
  ADMIN_KEY = crypto.randomBytes(8).toString("hex");
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, ADMIN_KEY);
}
function saveDb() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---------- helpers ----------
function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 100000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}
function getUser(uid) {
  return uid && db.users[uid] ? db.users[uid] : null;
}
function publicTask(t) {
  return {
    id: t.id,
    type: t.type,
    link: t.link,
    reward: EARN_PER_TASK,
    remaining: t.remaining,
    target: t.target,
  };
}

const TASK_TYPES = {
  instagram_follow: { label: "Follow on Instagram", hosts: ["instagram.com", "www.instagram.com"] },
  instagram_like: { label: "Like Instagram post", hosts: ["instagram.com", "www.instagram.com"] },
  telegram_join: { label: "Join Telegram channel", hosts: ["t.me", "telegram.me"] },
};
// Users can only promote Instagram; Telegram tasks are created by the admin
const USER_PROMOTE_TYPES = ["instagram_follow", "instagram_like"];

function validLink(type, link) {
  try {
    const u = new URL(link);
    if (u.protocol !== "https:") return false;
    return TASK_TYPES[type].hosts.includes(u.hostname);
  } catch (e) {
    return false;
  }
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://x").pathname;

  try {
    if (pathname.startsWith("/api/")) {
      // ---- register ----
      if (pathname === "/api/register" && req.method === "POST") {
        const id = crypto.randomBytes(12).toString("hex");
        db.users[id] = { credits: WELCOME_CREDITS, completed: {}, createdAt: Date.now() };
        saveDb();
        return json(res, 200, { uid: id, credits: WELCOME_CREDITS });
      }

      const q = new URL(req.url, "http://x").searchParams;

      // ---- me ----
      if (pathname === "/api/me" && req.method === "GET") {
        const user = getUser(q.get("uid"));
        if (!user) return json(res, 401, { error: "unknown user" });
        return json(res, 200, { credits: user.credits });
      }

      // ---- list tasks to earn from ----
      if (pathname === "/api/tasks" && req.method === "GET") {
        const uid = q.get("uid");
        const user = getUser(uid);
        if (!user) return json(res, 401, { error: "unknown user" });
        const tasks = db.tasks
          .filter((t) => t.remaining > 0 && t.createdBy !== uid && !user.completed[t.id])
          .sort((a, b) => b.createdAt - a.createdAt)
          .map(publicTask);
        return json(res, 200, { tasks });
      }

      // ---- my promotions ----
      if (pathname === "/api/promotions" && req.method === "GET") {
        const uid = q.get("uid");
        if (!getUser(uid)) return json(res, 401, { error: "unknown user" });
        const mine = db.tasks
          .filter((t) => t.createdBy === uid)
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((t) => ({
            id: t.id,
            type: t.type,
            link: t.link,
            target: t.target,
            done: t.target - t.remaining,
          }));
        return json(res, 200, { promotions: mine });
      }

      // ---- claim a task ----
      if (pathname === "/api/claim" && req.method === "POST") {
        const body = await readBody(req);
        const user = getUser(body.uid);
        if (!user) return json(res, 401, { error: "unknown user" });
        const task = db.tasks.find((t) => t.id === body.taskId);
        if (!task || task.remaining <= 0) return json(res, 400, { error: "Task is no longer available" });
        if (task.createdBy === body.uid) return json(res, 400, { error: "You cannot claim your own promotion" });
        if (user.completed[task.id]) return json(res, 400, { error: "You already completed this task" });
        if (user.lastClaimAt && Date.now() - user.lastClaimAt < 15000) {
          return json(res, 429, { error: "Slow down — wait a few seconds between tasks" });
        }
        task.remaining -= 1;
        user.completed[task.id] = Date.now();
        user.lastClaimAt = Date.now();
        user.credits = Math.round((user.credits + EARN_PER_TASK) * 10) / 10;
        saveDb();
        return json(res, 200, { credits: user.credits, earned: EARN_PER_TASK });
      }

      // ---- create promotion ----
      if (pathname === "/api/promote" && req.method === "POST") {
        const body = await readBody(req);
        const user = getUser(body.uid);
        if (!user) return json(res, 401, { error: "unknown user" });
        const type = body.type;
        if (!USER_PROMOTE_TYPES.includes(type)) return json(res, 400, { error: "Invalid task type" });
        if (!validLink(type, String(body.link || ""))) {
          const hosts = TASK_TYPES[type].hosts.join(" or ");
          return json(res, 400, { error: "Link must be a valid https link on " + hosts });
        }
        const target = Math.floor(Number(body.target));
        if (!Number.isFinite(target) || target < 1 || target > 1000) {
          return json(res, 400, { error: "Amount must be between 1 and 1000" });
        }
        const cost = Math.round(target * COST_PER_TYPE[type] * 10) / 10;
        if (user.credits < cost) {
          return json(res, 400, { error: "Not enough credits. You need " + cost + " but have " + user.credits });
        }
        user.credits = Math.round((user.credits - cost) * 10) / 10;
        const task = {
          id: crypto.randomBytes(8).toString("hex"),
          type,
          link: String(body.link),
          target,
          remaining: target,
          createdBy: body.uid,
          createdAt: Date.now(),
        };
        db.tasks.push(task);
        saveDb();
        return json(res, 200, { credits: user.credits, promotion: { id: task.id } });
      }

      // ---- redeem a code ----
      if (pathname === "/api/redeem" && req.method === "POST") {
        const body = await readBody(req);
        const user = getUser(body.uid);
        if (!user) return json(res, 401, { error: "unknown user" });
        const code = String(body.code || "").trim().toUpperCase();
        const entry = db.codes[code];
        if (!entry) return json(res, 400, { error: "Invalid code" });
        if (entry.usedBy[body.uid]) return json(res, 400, { error: "You already used this code" });
        if (entry.maxUses > 0 && entry.uses >= entry.maxUses) {
          return json(res, 400, { error: "This code has reached its usage limit" });
        }
        entry.uses += 1;
        entry.usedBy[body.uid] = Date.now();
        user.credits += entry.credits;
        saveDb();
        return json(res, 200, { credits: user.credits, earned: entry.credits });
      }

      // ---- admin: create a redeem code ----
      if (pathname === "/api/admin/codes" && req.method === "POST") {
        const body = await readBody(req);
        if (body.key !== ADMIN_KEY) return json(res, 403, { error: "Wrong admin key" });
        let code = String(body.code || "").trim().toUpperCase();
        if (!code) code = "CAMP-" + crypto.randomBytes(4).toString("hex").toUpperCase();
        if (!/^[A-Z0-9-]{3,32}$/.test(code)) {
          return json(res, 400, { error: "Code must be 3-32 letters/numbers/dashes" });
        }
        if (db.codes[code]) return json(res, 400, { error: "Code already exists" });
        const credits = Math.floor(Number(body.credits));
        if (!Number.isFinite(credits) || credits < 1 || credits > 100000) {
          return json(res, 400, { error: "Credits must be between 1 and 100000" });
        }
        const maxUses = Math.floor(Number(body.maxUses || 0)); // 0 = unlimited
        db.codes[code] = { credits, maxUses: maxUses > 0 ? maxUses : 0, uses: 0, usedBy: {}, createdAt: Date.now() };
        saveDb();
        return json(res, 200, { ok: true, code });
      }

      // ---- admin: list codes ----
      if (pathname === "/api/admin/codes" && req.method === "GET") {
        if (q.get("key") !== ADMIN_KEY) return json(res, 403, { error: "Wrong admin key" });
        const codes = Object.entries(db.codes).map(([code, c]) => ({
          code,
          credits: c.credits,
          uses: c.uses,
          maxUses: c.maxUses,
        }));
        return json(res, 200, { codes });
      }

      // ---- admin: set/clear broadcast message ----
      if (pathname === "/api/admin/broadcast" && req.method === "POST") {
        const body = await readBody(req);
        if (body.key !== ADMIN_KEY) return json(res, 403, { error: "Wrong admin key" });
        db.broadcast = String(body.text || "").slice(0, 300);
        saveDb();
        return json(res, 200, { ok: true, broadcast: db.broadcast });
      }

      // ---- admin: create a task (no cost, e.g. your own Telegram channel) ----
      if (pathname === "/api/admin/task" && req.method === "POST") {
        const body = await readBody(req);
        if (body.key !== ADMIN_KEY) return json(res, 403, { error: "Wrong admin key" });
        const type = body.type;
        if (!TASK_TYPES[type]) return json(res, 400, { error: "Invalid task type" });
        if (!validLink(type, String(body.link || ""))) {
          const hosts = TASK_TYPES[type].hosts.join(" or ");
          return json(res, 400, { error: "Link must be a valid https link on " + hosts });
        }
        const target = Math.floor(Number(body.target));
        if (!Number.isFinite(target) || target < 1 || target > 1000000) {
          return json(res, 400, { error: "Amount must be between 1 and 1000000" });
        }
        const task = {
          id: crypto.randomBytes(8).toString("hex"),
          type,
          link: String(body.link),
          target,
          remaining: target,
          createdBy: "admin",
          createdAt: Date.now(),
        };
        db.tasks.push(task);
        saveDb();
        return json(res, 200, { ok: true, id: task.id });
      }

      // ---- config for the frontend ----
      if (pathname === "/api/config" && req.method === "GET") {
        return json(res, 200, {
          earnPerTask: EARN_PER_TASK,
          costPerType: COST_PER_TYPE,
          welcomeCredits: WELCOME_CREDITS,
          broadcast: db.broadcast,
          types: Object.fromEntries(Object.entries(TASK_TYPES).map(([k, v]) => [k, v.label])),
        });
      }

      return json(res, 404, { error: "not found" });
    }

    // ---------- static files ----------
    let file = pathname === "/" ? "/index.html" : pathname;
    file = path.normalize(file).replace(/^(\.\.[\/\\])+/, "");
    const full = path.join(__dirname, "public", file);
    if (!full.startsWith(path.join(__dirname, "public"))) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    fs.readFile(full, (err, data) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        return res.end("Not found");
      }
      const types = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css",
        ".js": "text/javascript",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
      };
      res.writeHead(200, { "Content-Type": types[path.extname(full)] || "application/octet-stream" });
      res.end(data);
    });
  } catch (e) {
    json(res, 500, { error: "server error" });
  }
});

server.listen(PORT, () => {
  console.log("InstaCamp running at http://localhost:" + PORT);
  console.log("Admin page:       http://localhost:" + PORT + "/admin.html");
  console.log("Admin key:        " + ADMIN_KEY + "  (also saved in data/admin-key.txt)");
});
