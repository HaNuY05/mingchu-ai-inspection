/* 明厨亮灶 · 前端交互 */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const TYPE_CLASS = {
  mask: "t-mask", smoke: "t-smoke", phone: "t-phone",
  headwear: "t-headwear", absence: "t-absence",
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 220); }, 2200);
}

async function getJSON(url, options) {
  try {
    const r = await fetch(url, options);
    return await r.json();
  } catch (e) {
    return { ok: false, msg: "请求失败，请确认服务正在运行" };
  }
}

async function postJSON(url, body) {
  const opts = { method: "POST", headers: { "Content-Type": "application/json" } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  return getJSON(url, opts);
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* ------------------------------ 公共 ------------------------------ */
function startClock() {
  const el = $("#clock");
  const meta = $("#meta-now");
  const tick = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    const hm = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    if (el) el.textContent = hm;
    if (meta) meta.textContent = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${hm}`;
  };
  tick();
  setInterval(tick, 1000);
}

let lastError = "";
let lastVoiceError = "";

async function loadOverview() {
  const o = await getJSON("/api/overview");
  if (o.ok === false) return;
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };

  set("#st-alerts", o.today_alerts);
  set("#st-pending", o.pending);
  set("#st-duty", o.on_duty);
  set("#st-checks", o.checks_today);

  const voiceErr = o.voice && o.voice_error ? o.voice_error : "";
  const hint = $("#st-alerts-hint");
  if (hint) {
    hint.textContent = `其中 ${o.pending} 条待处理`
      + (o.mock ? " · 演示模式" : "")
      + (o.error ? ` · ${o.error}` : "")
      + (voiceErr ? ` · 语音播报失败：${voiceErr}` : "");
  }

  set("#video-sub", o.camera_name);
  set("#meta-interval", `巡检间隔 ${o.interval}s`);
  set("#foot-threshold", `置信度阈值 ${o.threshold}`);
  const sec = o.cooldown;
  set("#foot-cooldown", sec >= 60
    ? `冷却 ${Math.round((sec / 60) * 10) / 10} 分钟`
    : `冷却 ${sec} 秒`);
  const types = [];
  if (o.check_mask) types.push("口罩");
  if (o.check_smoke) types.push("吸烟");
  if (o.check_phone) types.push("手机");
  if (o.check_headwear) types.push("戴帽");
  set("#foot-types", types.length ? `检测：${types.join(" / ")}` : "未开启检测项目");

  const tip = $("#video-tip");
  if (tip) {
    tip.textContent = o.running
      ? (o.camera_ready ? "" : "正在打开视频源…")
      : (o.error || "巡检开始后在此显示摄像头画面");
  }

  const pill = $("#run-pill");
  if (pill) {
    pill.className = "pill " + (o.running ? "pill-run" : "pill-idle");
    pill.innerHTML = `<i class="dot"></i>${o.running ? "系统运行中" : "待机中"}`;
  }
  applyRunning(o.running, o.camera_ready);

  const dotApi = $("#dot-api"), dotCam = $("#dot-cam");
  if (dotApi) {
    dotApi.className = "dot " + (o.api_ready ? "green" : "amber");
    $("#txt-api").textContent = o.api_ready ? "已连接" : "未配置";
  }
  if (dotCam) {
    dotCam.className = "dot " + (o.camera_ready ? "green" : "amber");
    $("#txt-cam").textContent = o.camera_ready ? "已接入" : "未接入";
  }

  if (o.running && o.error && o.error !== lastError) toast(o.error);
  if (o.running && voiceErr && voiceErr !== lastVoiceError) toast(`语音播报失败：${voiceErr}`);
  lastError = o.error || "";
  lastVoiceError = voiceErr;
}

/* ------------------------------ 实时巡检 ------------------------------ */
const ATTR_OK = {
  mask: ["戴口罩"],
  smoke: ["未吸烟"],
  phone: ["未使用手机"],
  headwear: ["普通帽", "安全帽", "厨师帽", "戴帽"],
};

function attrState(kind, val) {
  if (val === "不确定") return "mid";
  return (ATTR_OK[kind] || []).includes(val) ? "ok" : "bad";
}

const ATTR_LABEL = { mask: "口罩", smoke: "吸烟", phone: "手机", headwear: "帽子" };

async function loadPersons() {
  const box = $("#person-list");
  if (!box) return;
  const d = await getJSON("/api/persons");
  if (d.ok === false) return;
  const list = d.persons || [];
  const cnt = $("#person-count");
  if (cnt) cnt.textContent = `${list.length} 人`;

  if (!list.length) {
    const tip = d.error ? esc(d.error) : "画面中暂未检测到人员";
    box.innerHTML = `<div class="empty-tip">${tip}</div>`;
    return;
  }
  box.innerHTML = list.map((p) => {
    const chips = ["mask", "smoke", "phone", "headwear"].map((k) =>
      `<span class="attr ${attrState(k, p[k])}"><i>${ATTR_LABEL[k]}</i>${esc(p[k])}</span>`
    ).join("");
    return `<div class="person">
      <div class="person-head"><span class="person-no">${p.no}</span><b>人员 #${p.no}</b></div>
      <div class="attrs">${chips}</div>
    </div>`;
  }).join("");
}

function renderAlerts(list) {
  const body = $("#alert-body");
  if (!body) return;
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="7" class="empty-cell">暂无告警记录</td></tr>';
    return;
  }
  body.innerHTML = list.map((a) => {
    const score = a.score == null ? "—" : Number(a.score).toFixed(2);
    const status = a.status === 0
      ? '<span class="badge pending">未处理</span>'
      : '<span class="badge done">已处理</span>';
    const action = a.status === 0
      ? `<button class="link-btn handle-btn" data-id="${a.id}">标记已处理</button>`
      : '<span class="muted-td" style="font-size:12px">—</span>';
    return `<tr>
      <td class="td-time">${a.time}</td>
      <td><span class="type-tag"><i class="type-dot ${TYPE_CLASS[a.type] || ""}"></i>${esc(a.label)}</span></td>
      <td class="td-score">${score}</td>
      <td class="muted-td">${esc(a.camera)}</td>
      <td><button class="link-btn light snap-btn" data-snap="${esc(a.snapshot || "")}">查看</button></td>
      <td>${status}</td>
      <td>${action}</td>
    </tr>`;
  }).join("");

  $$(".handle-btn", body).forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const r = await postJSON(`/api/alerts/${id}/handle`);
      if (r.ok === false) { toast(r.msg || "操作失败"); return; }
      toast("已标记为已处理");
      loadAlerts(currentStatus);
      loadOverview();
    });
  });
  $$(".snap-btn", body).forEach((btn) => {
    btn.addEventListener("click", () => {
      const snap = btn.dataset.snap;
      if (!snap) { toast("该告警没有截图"); return; }
      window.open(`/snapshots/${encodeURIComponent(snap)}`, "_blank");
    });
  });
}

let currentStatus = "all";

async function loadAlerts(status = "all") {
  currentStatus = status;
  const q = status === "all" ? "" : `?status=${status}`;
  const d = await getJSON("/api/alerts" + q);
  if (d.ok === false) return;
  renderAlerts(d.alerts || []);
}

let runningState = false;
let feedOn = false;

function applyFeed(on) {
  const stage = $("#video-stage"), feed = $("#video-feed");
  if (!stage || !feed) return;
  if (on && !feedOn) {
    feed.src = `/video_feed?t=${Date.now()}`;
    stage.classList.add("playing");
    feedOn = true;
  } else if (!on && feedOn) {
    stage.classList.remove("playing");
    feed.removeAttribute("src");
    feedOn = false;
  }
}

function applyRunning(v, camReady) {
  runningState = v;
  const toggle = $("#btn-toggle");
  if (toggle) {
    toggle.textContent = v ? "停止巡检" : "开始巡检";
    toggle.classList.toggle("btn-primary", !v);
    toggle.classList.toggle("btn-ghost", v);
  }
  applyFeed(v && camReady !== false);
}

function bindLive() {
  const seg = $("#alert-filter");
  if (!seg) return;
  $$(".seg-btn", seg).forEach((b) => {
    b.addEventListener("click", () => {
      $$(".seg-btn", seg).forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      loadAlerts(b.dataset.status);
    });
  });

  const toggle = $("#btn-toggle");
  if (toggle) {
    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      try {
        if (runningState) {
          await postJSON("/api/engine/stop");
          toast("已停止巡检");
        } else {
          toast("正在启动巡检…");
          const r = await postJSON("/api/engine/start");
          toast(r.ok ? "已开始巡检" : (r.msg || "启动失败"));
        }
      } finally {
        toggle.disabled = false;
      }
      await loadOverview();
      await loadPersons();
      await loadAlerts(currentStatus);
    });
  }
  const src = $("#btn-source");
  if (src) src.addEventListener("click", () => { window.location.href = "/settings"; });
}

/* ------------------------------ 员工档案 ------------------------------ */
function staffState(s) {
  if (s === "expired") return '<span class="badge expired">已过期</span>';
  if (s === "soon") return '<span class="badge soon">即将到期</span>';
  return '<span class="badge normal">正常</span>';
}

function renderStaff(list) {
  const body = $("#staff-body");
  if (!body) return;
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty-cell">没有找到员工</td></tr>';
    return;
  }
  body.innerHTML = list.map((s) => `<tr>
    <td><b>${esc(s.name)}</b></td>
    <td class="muted-td">${esc(s.gender)}</td>
    <td class="td-idno">${esc(s.id_number)}</td>
    <td class="td-date">${esc(s.health_expire)}</td>
    <td>${staffState(s.state)}</td>
    <td><button class="link-btn light del-btn" data-id="${s.id}" data-name="${esc(s.name)}">删除</button></td>
  </tr>`).join("");

  $$(".del-btn", body).forEach((b) => b.addEventListener("click", async () => {
    if (!confirm(`确定删除员工「${b.dataset.name}」吗？`)) return;
    const r = await getJSON(`/api/staff/${b.dataset.id}`, { method: "DELETE" });
    if (r.ok === false) { toast(r.msg || "删除失败"); return; }
    toast("已删除");
    loadStaff();
  }));
}

async function loadStaff() {
  const d = await getJSON("/api/staff");
  if (d.ok === false) return;
  const list = d.staff || [];
  window.__staff = list;
  renderStaff(list);

  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set("#st-staff-total", list.length);
  set("#st-staff-soon", list.filter((x) => x.state === "soon").length);
  set("#st-staff-expired", list.filter((x) => x.state === "expired").length);
}

function bindStaff() {
  const search = $("#staff-search");
  if (search) {
    search.addEventListener("input", () => {
      const kw = search.value.trim();
      const list = (window.__staff || []).filter((s) => !kw || s.name.includes(kw) || s.id_number.includes(kw));
      renderStaff(list);
    });
  }
  const modal = $("#staff-modal");
  if (!modal) return;
  const file = $("#idcard-file");
  const upload = $("#idcard-upload");
  const fields = { name: $("#f-name"), gender: $("#f-gender"), idno: $("#f-idno"), health: $("#f-health") };

  const open = () => {
    Object.values(fields).forEach((el) => { if (el) el.value = ""; });
    modal.classList.add("open");
  };
  const close = () => modal.classList.remove("open");

  $("#btn-add-staff")?.addEventListener("click", open);
  $("#btn-close-modal")?.addEventListener("click", close);
  $("#btn-cancel-modal")?.addEventListener("click", close);
  modal.addEventListener("click", (e) => { if (e.target === modal) close(); });

  upload?.addEventListener("click", () => file?.click());
  file?.addEventListener("change", async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    upload.classList.add("loading");
    try {
      const fd = new FormData();
      fd.append("file", f);
      const r = await fetch("/api/staff/ocr", { method: "POST", body: fd });
      const d = await r.json();
      if (!d.ok) { toast(d.msg || "识别失败"); return; }
      if (fields.name && d.name) fields.name.value = d.name;
      if (fields.gender && d.gender) fields.gender.value = d.gender;
      if (fields.idno && d.id_number) fields.idno.value = d.id_number;
      toast("身份证识别成功");
    } catch (e) {
      toast("识别请求失败");
    } finally {
      upload.classList.remove("loading");
      file.value = "";
    }
  });

  $("#btn-save-staff")?.addEventListener("click", async () => {
    const body = {
      name: fields.name?.value.trim() || "",
      gender: fields.gender?.value.trim() || "",
      id_number: fields.idno?.value.trim() || "",
      health_expire: fields.health?.value || "",
    };
    if (!body.name) { toast("请填写姓名"); return; }
    const r = await postJSON("/api/staff", body);
    if (!r.ok) { toast(r.msg || "保存失败"); return; }
    close();
    toast("员工已保存");
    loadStaff();
  });
}

/* ------------------------------ 巡检日报 ------------------------------ */
const TYPE_COLOR = {
  mask: "#0e42d2", smoke: "#1677ff", phone: "#4080ff",
  headwear: "#6aa1ff", absence: "#94bfff",
};

function renderReport(r) {
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set("#rp-total", r.total);
  set("#rp-checks", r.checks);
  set("#rp-done", r.done ?? 0);
  if ($("#rp-total-hint")) $("#rp-total-hint").textContent = `${r.by_type.length} 类问题`;

  /* 时段柱状图 */
  const chart = $("#hour-chart");
  if (chart) {
    const hour = r.by_hour || [];
    const max = Math.max(1, ...hour);
    chart.innerHTML = hour.map((v, i) => {
      const h = Math.round((v / max) * 100);
      return `<div class="bar-col" title="${i} 点：${v} 条">
        <span class="bar-val">${v || ""}</span>
        <div class="bar ${v === 0 ? "zero" : ""}" style="height:${v === 0 ? 3 : h}%"></div>
      </div>`;
    }).join("");
  }

  /* 类型分布 */
  const typeBox = $("#type-list");
  if (typeBox) {
    if (!r.by_type || !r.by_type.length) {
      typeBox.innerHTML = '<div class="empty-tip">当日暂无告警</div>';
    } else {
      const total = Math.max(1, r.total);
      typeBox.innerHTML = r.by_type.map((t) => {
        const pct = Math.round((t.count / total) * 100);
        const color = TYPE_COLOR[t.type] || "#b4431f";
        return `<div class="type-row">
          <div class="type-row-head"><b>${esc(t.label)}</b><em>${t.count} 条 · ${pct}%</em></div>
          <div class="type-bar"><i style="width:${pct}%;background:${color}"></i></div>
        </div>`;
      }).join("");
    }
  }

  const text = $("#report-text");
  if (text) text.textContent = r.summary || "";
  if ($("#report-date") && r.date) $("#report-date").value = r.date;
}

async function loadReport() {
  const date = $("#report-date")?.value || "";
  const d = await getJSON("/api/report" + (date ? `?date=${date}` : ""));
  if (d.ok === false) { toast(d.msg || "加载失败"); return; }
  renderReport(d);
}

function bindReport() {
  if (!$("#report-text")) return;
  $("#btn-report-query")?.addEventListener("click", async () => {
    await loadReport();
    toast("已刷新日报");
  });
  $("#btn-report-speak")?.addEventListener("click", async () => {
    const date = $("#report-date")?.value || "";
    const r = await postJSON("/api/report/speak", { date });
    toast(r.ok ? (r.msg || "正在播报日报摘要") : (r.msg || "播报失败"));
  });
  $("#btn-report-export")?.addEventListener("click", () => {
    const date = $("#report-date")?.value || "";
    window.location.href = `/api/report/export?date=${encodeURIComponent(date)}`;
  });
}

/* ------------------------------ 设置 ------------------------------ */
async function loadSettings() {
  if (!$("#settings-form")) return;
  const s = await getJSON("/api/settings");
  if (s.ok === false) return;
  const val = (id, v) => { const el = $(id); if (el) el.value = v; };
  val("#set-api-key", s.api_key || "");
  val("#set-secret-key", s.secret_key || "");
  val("#set-tts-api-key", s.tts_api_key || "");
  val("#set-tts-secret-key", s.tts_secret_key || "");
  val("#set-source", s.source ?? "0");
  val("#set-camera-name", s.camera_name || "");
  val("#set-interval", s.interval);
  val("#set-threshold", s.threshold);
  val("#set-cooldown", s.cooldown);
  val("#set-absence", s.absence_minutes);
  val("#set-voice-per", String(s.voice_per ?? 0));
  val("#set-voice-spd", s.voice_spd);
  val("#set-voice-vol", s.voice_vol);
  val("#set-voice-pit", s.voice_pit);
  const chk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
  chk("#set-mask", s.check_mask);
  chk("#set-smoke", s.check_smoke);
  chk("#set-phone", s.check_phone);
  chk("#set-headwear", s.check_headwear);
  chk("#set-voice", s.voice);
  chk("#set-mock", s.mock);
}

function bindSettings() {
  const form = $("#settings-form");
  if (!form) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = (id) => $(id)?.value ?? "";
    const c = (id) => !!$(id)?.checked;
    const body = {
      api_key: v("#set-api-key").trim(),
      secret_key: v("#set-secret-key").trim(),
      tts_api_key: v("#set-tts-api-key").trim(),
      tts_secret_key: v("#set-tts-secret-key").trim(),
      source: v("#set-source").trim(),
      camera_name: v("#set-camera-name").trim() || "后厨 1 号",
      interval: v("#set-interval"),
      threshold: v("#set-threshold"),
      cooldown: v("#set-cooldown"),
      absence_minutes: v("#set-absence"),
      check_mask: c("#set-mask"),
      check_smoke: c("#set-smoke"),
      check_phone: c("#set-phone"),
      check_headwear: c("#set-headwear"),
      voice: c("#set-voice"),
      voice_per: v("#set-voice-per"),
      voice_spd: v("#set-voice-spd"),
      voice_vol: v("#set-voice-vol"),
      voice_pit: v("#set-voice-pit"),
      mock: c("#set-mock"),
    };
    const r = await postJSON("/api/settings", body);
    if (r.ok === false) { toast(r.msg || "保存失败"); return; }
    toast(runningState ? "设置已保存，重新开始巡检后生效" : "设置已保存");
    loadSettings();
    loadOverview();
  });
  $("#btn-test-api")?.addEventListener("click", async () => {
    const tip = $("#api-tip");
    if (tip) { tip.textContent = "正在测试连接…"; tip.style.color = ""; }
    const r = await postJSON("/api/test_api", {
      api_key: $("#set-api-key")?.value.trim() || "",
      secret_key: $("#set-secret-key")?.value.trim() || "",
      tts_api_key: $("#set-tts-api-key")?.value.trim() || "",
      tts_secret_key: $("#set-tts-secret-key")?.value.trim() || "",
    });
    if (tip) {
      tip.textContent = r.ok ? (r.msg || "连接成功，密钥已保存。") : `连接失败：${r.msg || "未知错误"}`;
      tip.style.color = r.ok ? (r.tts_ok === false ? "#b7791f" : "#1a7f37") : "#cf1322";
    }
    toast(r.ok
      ? (r.tts_ok === false ? "密钥有效，但语音合成不可用" : "接口连接正常，密钥已保存")
      : (r.msg || "连接失败"));
    if (r.ok) {
      loadSettings();
      loadOverview();
    }
  });
  $("#btn-voice-test")?.addEventListener("click", async () => {
    const tip = $("#voice-tip");
    if (tip) { tip.textContent = "正在合成试听语音…"; tip.style.color = ""; }
    const v = (id) => $(id)?.value ?? "";
    // 先把当前语音参数和专用密钥保存，再用已保存的密钥与参数试听
    await postJSON("/api/settings", {
      voice_per: v("#set-voice-per"),
      voice_spd: v("#set-voice-spd"),
      voice_vol: v("#set-voice-vol"),
      voice_pit: v("#set-voice-pit"),
      tts_api_key: v("#set-tts-api-key").trim(),
      tts_secret_key: v("#set-tts-secret-key").trim(),
    });
    const r = await postJSON("/api/tts/test", {});
    if (tip) {
      tip.textContent = r.ok ? "试听语音已发送到音箱（语音参数已保存）。" : `试听失败：${r.msg || "未知错误"}`;
      tip.style.color = r.ok ? "#1a7f37" : "#cf1322";
    }
    toast(r.ok ? "正在播放试听语音" : (r.msg || "试听失败"));
  });
}

/* ------------------------------ 启动 ------------------------------ */
document.addEventListener("DOMContentLoaded", () => {
  const rd = $("#report-date");
  if (rd && !rd.value) rd.value = todayStr();

  startClock();
  loadOverview();
  loadPersons();
  loadAlerts();
  bindLive();
  loadStaff();
  bindStaff();
  loadReport();
  bindReport();
  loadSettings();
  bindSettings();

  /* 实时页每 5 秒刷新一次 */
  if ($("#alert-body")) {
    setInterval(() => { loadOverview(); loadPersons(); loadAlerts(currentStatus); }, 5000);
  }
});
