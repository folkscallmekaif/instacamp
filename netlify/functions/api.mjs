// InstaCamp API as a Netlify Function (storage: Netlify Blobs)
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

// Economy settings (keep in sync with server.js for local dev)
const WELCOME_CREDITS = 6;
const EARN_PER_TASK = 2;
const COST_PER_TYPE = {
  instagram_follow: 2,
  instagram_like: 1.5,
};

const TASK_TYPES = {
  instagram_follow: { label: "Follow on Instagram", hosts: ["instagram.com", "www.instagram.com"] },
  instagram_like: { label: "Like Instagram post", hosts: ["instagram.com", "www.instagram.com"] },
  telegram_join: { label: "Join Telegram channel", hosts: ["t.me", "telegram.me"] },
};
const USER_PROMOTE_TYPES = ["instagram_follow", "instagram_like"];

const ADMIN_KEY = process.env.ADMIN_KEY || "";

function json(code, obj) {
  return new Response(JSON.stringify(obj), {
    status: code,
    headers: { "Content-Type": "application/json" },
  });
}

function validLink(type, link) {
  try {
    const u = new URL(link);
    if (u.protocol !== "https:") return false;
    return TASK_TYPES[type].hosts.includes(u.hostname);
  } catch (e) {
    return false;
  }
}

async function loadDb(store) {
  const db = (await store.get("db", { type: "json" })) || {};
  if (!db.users) db.users = {};
  if (!db.tasks) db.tasks = [];
  if (!db.codes) db.codes = {};
  if (db.broadcast === undefined) db.broadcast = "";
  return db;
}

export default async (req) => {
  const url = new URL(req.url);
  const pathname = url.pathname;
  const q = url.searchParams;
  const store = getStore("instacamp");
  const db = await loadDb(store);
  const save = () => store.setJSON("db", db);

  let body = {};
  if (req.method === "POST") {
    try {
      body = await req.json();
    } catch (e) {
      body = {};
    }
  }
  const getUser = (uid) => (uid && db.users[uid] ? db.users[uid] : null);

  // ---- register ----
  if (pathname === "/api/register" && req.method === "POST") {
    const id = crypto.randomBytes(12).toString("hex");
    db.users[id] = { credits: WELCOME_CREDITS, completed: {}, createdAt: Date.now() };
    await save();
    return json(200, { uid: id, credits: WELCOME_CREDITS });
  }

  // ---- me ----
  if (pathname === "/api/me" && req.method === "GET") {
    const user = getUser(q.get("uid"));
    if (!user) return json(401, { error: "unknown user" });
    return json(200, { credits: user.credits });
  }

  // ---- list tasks ----
  if (pathname === "/api/tasks" && req.method === "GET") {
    const uid = q.get("uid");
    const user = getUser(uid);
    if (!user) return json(401, { error: "unknown user" });
    const tasks = db.tasks
      .filter((t) => t.remaining > 0 && t.createdBy !== uid && !user.completed[t.id])
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => ({
        id: t.id,
        type: t.type,
        link: t.link,
        reward: EARN_PER_TASK,
        remaining: t.remaining,
        target: t.target,
      }));
    return json(200, { tasks });
  }

  // ---- my promotions ----
  if (pathname === "/api/promotions" && req.method === "GET") {
    const uid = q.get("uid");
    if (!getUser(uid)) return json(401, { error: "unknown user" });
    const mine = db.tasks
      .filter((t) => t.createdBy === uid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => ({ id: t.id, type: t.type, link: t.link, target: t.target, done: t.target - t.remaining }));
    return json(200, { promotions: mine });
  }

  // ---- claim ----
  if (pathname === "/api/claim" && req.method === "POST") {
    const user = getUser(body.uid);
    if (!user) return json(401, { error: "unknown user" });
    const task = db.tasks.find((t) => t.id === body.taskId);
    if (!task || task.remaining <= 0) return json(400, { error: "Task is no longer available" });
    if (task.createdBy === body.uid) return json(400, { error: "You cannot claim your own promotion" });
    if (user.completed[task.id]) return json(400, { error: "You already completed this task" });
    if (user.lastClaimAt && Date.now() - user.lastClaimAt < 15000) {
      return json(429, { error: "Slow down — wait a few seconds between tasks" });
    }
    task.remaining -= 1;
    user.completed[task.id] = Date.now();
    user.lastClaimAt = Date.now();
    user.credits = Math.round((user.credits + EARN_PER_TASK) * 10) / 10;
    await save();
    return json(200, { credits: user.credits, earned: EARN_PER_TASK });
  }

  // ---- promote ----
  if (pathname === "/api/promote" && req.method === "POST") {
    const user = getUser(body.uid);
    if (!user) return json(401, { error: "unknown user" });
    const type = body.type;
    if (!USER_PROMOTE_TYPES.includes(type)) return json(400, { error: "Invalid task type" });
    if (!validLink(type, String(body.link || ""))) {
      const hosts = TASK_TYPES[type].hosts.join(" or ");
      return json(400, { error: "Link must be a valid https link on " + hosts });
    }
    const target = Math.floor(Number(body.target));
    if (!Number.isFinite(target) || target < 1 || target > 1000) {
      return json(400, { error: "Amount must be between 1 and 1000" });
    }
    const cost = Math.round(target * COST_PER_TYPE[type] * 10) / 10;
    if (user.credits < cost) {
      return json(400, { error: "Not enough credits. You need " + cost + " but have " + user.credits });
    }
    user.credits = Math.round((user.credits - cost) * 10) / 10;
    db.tasks.push({
      id: crypto.randomBytes(8).toString("hex"),
      type,
      link: String(body.link),
      target,
      remaining: target,
      createdBy: body.uid,
      createdAt: Date.now(),
    });
    await save();
    return json(200, { credits: user.credits, promotion: {} });
  }

  // ---- redeem ----
  if (pathname === "/api/redeem" && req.method === "POST") {
    const user = getUser(body.uid);
    if (!user) return json(401, { error: "unknown user" });
    const code = String(body.code || "").trim().toUpperCase();
    const entry = db.codes[code];
    if (!entry) return json(400, { error: "Invalid code" });
    if (entry.usedBy[body.uid]) return json(400, { error: "You already used this code" });
    if (entry.maxUses > 0 && entry.uses >= entry.maxUses) {
      return json(400, { error: "This code has reached its usage limit" });
    }
    entry.uses += 1;
    entry.usedBy[body.uid] = Date.now();
    user.credits = Math.round((user.credits + entry.credits) * 10) / 10;
    await save();
    return json(200, { credits: user.credits, earned: entry.credits });
  }

  // ---- admin: create code ----
  if (pathname === "/api/admin/codes" && req.method === "POST") {
    if (!ADMIN_KEY || body.key !== ADMIN_KEY) return json(403, { error: "Wrong admin key" });
    let code = String(body.code || "").trim().toUpperCase();
    if (!code) code = "CAMP-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    if (!/^[A-Z0-9-]{3,32}$/.test(code)) return json(400, { error: "Code must be 3-32 letters/numbers/dashes" });
    if (db.codes[code]) return json(400, { error: "Code already exists" });
    const credits = Math.floor(Number(body.credits));
    if (!Number.isFinite(credits) || credits < 1 || credits > 100000) {
      return json(400, { error: "Credits must be between 1 and 100000" });
    }
    const maxUses = Math.floor(Number(body.maxUses || 0));
    db.codes[code] = { credits, maxUses: maxUses > 0 ? maxUses : 0, uses: 0, usedBy: {}, createdAt: Date.now() };
    await save();
    return json(200, { ok: true, code });
  }

  // ---- admin: list codes ----
  if (pathname === "/api/admin/codes" && req.method === "GET") {
    if (!ADMIN_KEY || q.get("key") !== ADMIN_KEY) return json(403, { error: "Wrong admin key" });
    const codes = Object.entries(db.codes).map(([code, c]) => ({
      code,
      credits: c.credits,
      uses: c.uses,
      maxUses: c.maxUses,
    }));
    return json(200, { codes });
  }

  // ---- admin: broadcast ----
  if (pathname === "/api/admin/broadcast" && req.method === "POST") {
    if (!ADMIN_KEY || body.key !== ADMIN_KEY) return json(403, { error: "Wrong admin key" });
    db.broadcast = String(body.text || "").slice(0, 300);
    await save();
    return json(200, { ok: true, broadcast: db.broadcast });
  }

  // ---- admin: create task ----
  if (pathname === "/api/admin/task" && req.method === "POST") {
    if (!ADMIN_KEY || body.key !== ADMIN_KEY) return json(403, { error: "Wrong admin key" });
    const type = body.type;
    if (!TASK_TYPES[type]) return json(400, { error: "Invalid task type" });
    if (!validLink(type, String(body.link || ""))) {
      const hosts = TASK_TYPES[type].hosts.join(" or ");
      return json(400, { error: "Link must be a valid https link on " + hosts });
    }
    const target = Math.floor(Number(body.target));
    if (!Number.isFinite(target) || target < 1 || target > 1000000) {
      return json(400, { error: "Amount must be between 1 and 1000000" });
    }
    db.tasks.push({
      id: crypto.randomBytes(8).toString("hex"),
      type,
      link: String(body.link),
      target,
      remaining: target,
      createdBy: "admin",
      createdAt: Date.now(),
    });
    await save();
    return json(200, { ok: true });
  }

  // ---- config ----
  if (pathname === "/api/config" && req.method === "GET") {
    return json(200, {
      earnPerTask: EARN_PER_TASK,
      costPerType: COST_PER_TYPE,
      welcomeCredits: WELCOME_CREDITS,
      broadcast: db.broadcast,
      types: Object.fromEntries(Object.entries(TASK_TYPES).map(([k, v]) => [k, v.label])),
    });
  }

  return json(404, { error: "not found" });
};

export const config = { path: "/api/*" };
