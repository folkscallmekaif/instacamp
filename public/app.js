// InstaCamp frontend — anonymous browser identity kept in localStorage
const TYPE_META = {
  instagram_follow: { icon: "👤", title: "Follow on Instagram", action: "Open & Follow" },
  instagram_like: { icon: "❤️", title: "Like Instagram post", action: "Open & Like" },
  telegram_join: { icon: "✈️", title: "Join Telegram channel", action: "Open & Join" },
};
const CLAIM_WAIT = 12; // seconds the user must actually spend on the other tab

let UID = localStorage.getItem("instacamp_uid");
let CONFIG = { earnPerTask: 2, costPerType: { instagram_follow: 2, instagram_like: 1.5 } };
let PROMO_TYPE = "instagram_follow";

const $ = (id) => document.getElementById(id);

async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function showMsg(text, ok) {
  const el = $("msg");
  el.textContent = text;
  el.className = "msg hidden";
  void el.offsetWidth; // restart the slide-in animation
  el.className = "msg " + (ok ? "ok" : "err");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), 4500);
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function setCredits(n) {
  const el = $("creditsValue");
  const prev = parseFloat(el.textContent);
  const pill = el.closest(".credits-pill");
  if (!Number.isFinite(prev) || prev === n) {
    el.textContent = fmt(n);
    return;
  }
  // smooth count from prev to n
  const start = performance.now();
  const dur = 600;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  (function tick(now) {
    const t = Math.min(1, (now - start) / dur);
    const val = prev + (n - prev) * ease(t);
    el.textContent = fmt(Math.round(val * 10) / 10);
    if (t < 1) requestAnimationFrame(tick);
    else el.textContent = fmt(n);
  })(start);
  if (pill) {
    pill.classList.remove("bump-up", "bump-down");
    void pill.offsetWidth; // restart animation
    pill.classList.add(n > prev ? "bump-up" : "bump-down");
  }
}

function skeletons(count) {
  let html = "";
  for (let i = 0; i < count; i++) {
    html +=
      '<div class="card task-card skeleton" style="animation-delay:' + i * 70 + 'ms">' +
      '<div class="sk-icon"></div>' +
      '<div class="task-info"><div class="sk-line w60"></div><div class="sk-line w40"></div></div>' +
      '<div class="sk-btn"></div></div>';
  }
  return html;
}

async function ensureUser() {
  if (UID) {
    try {
      const me = await api("/api/me?uid=" + UID);
      setCredits(me.credits);
      return;
    } catch (e) {
      /* server may have been reset — re-register */
    }
  }
  const reg = await api("/api/register", { method: "POST" });
  UID = reg.uid;
  localStorage.setItem("instacamp_uid", UID);
  setCredits(reg.credits);
  showMsg("Welcome! You received " + reg.credits + " free credits 🎉", true);
}

// ---------- tabs ----------
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    btn.classList.add("active");
    $("tab-" + btn.dataset.tab).classList.remove("hidden");
    if (btn.dataset.tab === "earn") loadTasks();
    if (btn.dataset.tab === "mine") loadMine();
  });
});

// ---------- earn ----------
async function loadTasks() {
  const list = $("taskList");
  list.innerHTML = skeletons(3);
  try {
    const { tasks } = await api("/api/tasks?uid=" + UID);
    if (!tasks.length) {
      list.innerHTML = '<div class="empty">No tasks available right now. Check back soon!</div>';
      return;
    }
    list.innerHTML = "";
    tasks.forEach((t, i) => {
      const meta = TYPE_META[t.type] || { icon: "🔗", title: t.type, action: "Open" };
      const card = document.createElement("div");
      card.className = "card task-card";
      card.style.animationDelay = i * 70 + "ms";
      const iconCls = t.type === "telegram_join" ? "task-icon tg" : "task-icon";
      card.innerHTML =
        '<div class="' + iconCls + '">' + meta.icon + "</div>" +
        '<div class="task-info"><div class="task-title">' + meta.title + "</div>" +
        '<a class="task-link" href="' + t.link + '" target="_blank" rel="noopener noreferrer"></a></div>' +
        '<div class="task-reward">+' + t.reward + " 💎</div>" +
        '<button class="btn primary"></button>';
      card.querySelector(".task-link").textContent = t.link;
      const btn = card.querySelector("button");
      btn.textContent = meta.action;
      btn.addEventListener("click", () => startTask(t, btn));
      list.appendChild(card);
    });
  } catch (e) {
    list.innerHTML = '<div class="empty">Could not load tasks: ' + e.message + "</div>";
  }
}

function startTask(task, btn) {
  window.open(task.link, "_blank", "noopener");
  btn.disabled = true;
  btn.textContent = "Do the task on the other tab…";
  // Only time actually spent away from this page counts toward unlocking Claim
  let awayMs = 0;
  let hiddenAt = document.hidden ? Date.now() : null;
  const onVis = () => {
    if (document.hidden) {
      hiddenAt = Date.now();
    } else if (hiddenAt) {
      awayMs += Date.now() - hiddenAt;
      hiddenAt = null;
      const leftS = Math.ceil(CLAIM_WAIT - awayMs / 1000);
      if (leftS > 0) {
        btn.textContent = "Not done yet — " + leftS + "s more on the task";
        return;
      }
      document.removeEventListener("visibilitychange", onVis);
      unlock();
    }
  };
  document.addEventListener("visibilitychange", onVis);
  function unlock() {
    btn.disabled = false;
    btn.className = "btn claim";
    btn.textContent = "Claim +" + task.reward + " 💎";
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const r = await api("/api/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uid: UID, taskId: task.id }),
        });
        setCredits(r.credits);
        showMsg("+" + r.earned + " credits earned! 🎉", true);
        loadTasks();
      } catch (e) {
        showMsg(e.message, false);
        loadTasks();
      }
    };
  }
}

// ---------- promote ----------
function updateCost() {
  const n = Math.max(1, Math.floor(Number($("pTarget").value) || 1));
  const per = CONFIG.costPerType[PROMO_TYPE] || 2;
  $("pCost").textContent = Math.round(n * per * 10) / 10;
}
$("pTarget").addEventListener("input", updateCost);

document.querySelectorAll(".price-card").forEach((card) => {
  card.addEventListener("click", () => {
    document.querySelectorAll(".price-card").forEach((c) => c.classList.remove("active"));
    card.classList.add("active");
    PROMO_TYPE = card.dataset.type;
    const placeholders = {
      instagram_follow: "https://instagram.com/your_username",
      instagram_like: "https://instagram.com/p/your_post_id",
    };
    $("pLink").placeholder = placeholders[PROMO_TYPE];
    updateCost();
  });
});

$("promoteForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    const r = await api("/api/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        uid: UID,
        type: PROMO_TYPE,
        link: $("pLink").value.trim(),
        target: $("pTarget").value,
      }),
    });
    setCredits(r.credits);
    showMsg("Promotion started! Others will now see your task. 🚀", true);
    $("promoteForm").reset();
    $("pTarget").value = 5;
    updateCost();
  } catch (e) {
    showMsg(e.message, false);
  }
});

// ---------- redeem ----------
$("redeemForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  try {
    const r = await api("/api/redeem", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid: UID, code: $("rCode").value }),
    });
    setCredits(r.credits);
    showMsg("Code redeemed! +" + r.earned + " credits 🎁", true);
    $("rCode").value = "";
  } catch (e) {
    showMsg(e.message, false);
  }
});

// ---------- my promotions ----------
async function loadMine() {
  const list = $("mineList");
  list.innerHTML = skeletons(2);
  try {
    const { promotions } = await api("/api/promotions?uid=" + UID);
    if (!promotions.length) {
      list.innerHTML = '<div class="empty">You have no promotions yet. Start one in the 🚀 tab!</div>';
      return;
    }
    list.innerHTML = "";
    promotions.forEach((p, i) => {
      const meta = TYPE_META[p.type] || { icon: "🔗", title: p.type };
      const pct = Math.round((p.done / p.target) * 100);
      const card = document.createElement("div");
      card.className = "card";
      card.style.animationDelay = i * 70 + "ms";
      card.innerHTML =
        '<div class="task-card" style="padding:0;border:0;background:none">' +
        '<div class="task-icon">' + meta.icon + "</div>" +
        '<div class="task-info"><div class="task-title">' + meta.title + "</div>" +
        '<a class="task-link" href="' + p.link + '" target="_blank" rel="noopener noreferrer"></a></div></div>' +
        '<div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="progress-text">' + p.done + " / " + p.target + " completed (" + pct + "%)</div>";
      card.querySelector(".task-link").textContent = p.link;
      list.appendChild(card);
    });
  } catch (e) {
    list.innerHTML = '<div class="empty">Could not load: ' + e.message + "</div>";
  }
}

// ---------- init ----------
(async () => {
  try {
    CONFIG = await api("/api/config");
    if (CONFIG.broadcast) {
      $("broadcastText").textContent = CONFIG.broadcast;
      $("broadcast").classList.remove("hidden");
    }
  } catch (e) { /* defaults are fine */ }
  updateCost();
  await ensureUser();
  loadTasks();
})();
