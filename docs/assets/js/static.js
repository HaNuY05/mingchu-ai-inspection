/* 明厨亮灶 · GitHub Pages 静态版前端脚本
 * 数据来自 data.js（2026-12-20 实测记录）：实时巡检为实测画面 + 识别结果回放；
 * 员工档案 / 巡检日报 / 系统设置 为纯浏览器本地实现（localStorage）。 */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const DATA = window.MC_DATA || { alerts: [], checks: {}, frames: [], persons_samples: [], staff_seed: [],
  export_files: {}, default_settings: {}, overview: {} };

const LS = { staff: "mc_staff_v1", settings: "mc_settings_v1", handled: "mc_handled_v1" };

const TYPE_CLASS = { mask: "t-mask", smoke: "t-smoke", phone: "t-phone", headwear: "t-headwear", absence: "t-absence" };
const TYPE_COLOR = { mask: "#0e42d2", smoke: "#1677ff", phone: "#4080ff", headwear: "#6aa1ff", absence: "#94bfff" };
const TYPE_ORDER = ["mask", "smoke", "phone", "headwear", "absence"];
const LABELS = { mask: "未戴口罩", smoke: "吸烟", phone: "使用手机", headwear: "未戴帽", absence: "离岗" };
const ATTR_OK = {
  mask: ["戴口罩"], smoke: ["未吸烟"], phone: ["未使用手机"],
  headwear: ["普通帽", "安全帽", "厨师帽", "戴帽"],
};
const ATTR_LABEL = { mask: "口罩", smoke: "吸烟", phone: "手机", headwear: "帽子" };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function loadJSON(key, def) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? def : v;
  } catch (e) { return def; }
}
function saveJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
}

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 220); }, 2400);
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function startClock() {
  const el = $("#clock"), meta = $("#meta-now");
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

/* ------------------------------ 设置（localStorage） ------------------------------ */
function getSettings() {
  const s = Object.assign({}, DATA.default_settings || {}, loadJSON(LS.settings, {}));
  return s;
}

/* ------------------------------ 已处理告警（localStorage，跨页面共享） ------------------------------ */
function getHandled() {
  const arr = loadJSON(LS.handled, []);
  return new Set(Array.isArray(arr) ? arr : []);
}
function markHandled(id) {
  const s = getHandled();
  s.add(id);
  saveJSON(LS.handled, Array.from(s));
}

/* =====================================================================
 * 实时巡检页（静态回放）
 * ===================================================================== */
function attrState(kind, val) {
  if (val === "不确定") return "mid";
  return (ATTR_OK[kind] || []).includes(val) ? "ok" : "bad";
}

let liveState = { running: false, filter: "all", handled: getHandled(), frameTimer: null, personTimer: null, frameIdx: 0, pIdx: 0 };

function renderPersons(list) {
  const box = $("#person-list");
  if (!box) return;
  const cnt = $("#person-count");
  if (cnt) cnt.textContent = `${list.length} 人`;
  if (!list.length) {
    box.innerHTML = '<div class="empty-tip">画面中暂未检测到人员</div>';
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

function liveAlerts() {
  const rows = DATA.alerts.slice().sort((a, b) => b.id - a.id).map((a) =>
    Object.assign({}, a, { status: liveState.handled.has(a.id) ? 1 : 0 }));
  if (liveState.filter === "0") return rows.filter((a) => a.status === 0);
  if (liveState.filter === "1") return rows.filter((a) => a.status === 1);
  return rows;
}

function renderLiveAlerts() {
  const body = $("#alert-body");
  if (!body) return;
  const list = liveAlerts();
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
      <td class="td-time">${esc(a.time)}</td>
      <td><span class="type-tag"><i class="type-dot ${TYPE_CLASS[a.type] || ""}"></i>${esc(a.label)}</span></td>
      <td class="td-score">${score}</td>
      <td class="muted-td">${esc(a.camera)}</td>
      <td><button class="link-btn light snap-btn" data-snap="${esc(a.snapshot || "")}">查看</button></td>
      <td>${status}</td>
      <td>${action}</td>
    </tr>`;
  }).join("");

  $$(".handle-btn", body).forEach((btn) => {
    btn.addEventListener("click", () => {
      markHandled(Number(btn.dataset.id));
      liveState.handled = getHandled();
      toast("已标记为已处理（仅保存在本浏览器）");
      renderLiveAlerts();
      updateLiveSummary();
    });
  });
  $$(".snap-btn", body).forEach((btn) => {
    btn.addEventListener("click", () => {
      const snap = btn.dataset.snap;
      if (!snap) { toast("该告警没有截图"); return; }
      window.open(`assets/snapshots/${encodeURIComponent(snap)}`, "_blank");
    });
  });
}

function updateLiveSummary() {
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  const total = DATA.alerts.length;
  const pending = DATA.alerts.filter((a) => !liveState.handled.has(a.id)).length;
  set("#st-alerts", total);
  set("#st-pending", pending);
  set("#st-duty", liveState.running ? (DATA.persons_samples[liveState.pIdx % DATA.persons_samples.length] || []).length : 0);
  set("#st-checks", DATA.overview.checks_today || 0);
  const hint = $("#st-alerts-hint");
  if (hint) hint.textContent = `其中 ${pending} 条待处理 · 静态版回放 2026-12-20 实测数据`;
}

function applyLiveSettings() {
  const s = getSettings();
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set("#video-sub", s.camera_name || "后厨 1 号");
  set("#meta-interval", `巡检间隔 ${s.interval}s · 静态回放`);
  set("#foot-threshold", `置信度阈值 ${s.threshold}`);
  const sec = Number(s.cooldown) || 0;
  set("#foot-cooldown", sec >= 60 ? `冷却 ${Math.round((sec / 60) * 10) / 10} 分钟` : `冷却 ${sec} 秒`);
  const types = [];
  if (s.check_mask) types.push("口罩");
  if (s.check_smoke) types.push("吸烟");
  if (s.check_phone) types.push("手机");
  if (s.check_headwear) types.push("戴帽");
  set("#foot-types", types.length ? `检测：${types.join(" / ")}` : "未开启检测项目");
}

function stopLive() {
  liveState.running = false;
  clearInterval(liveState.frameTimer); liveState.frameTimer = null;
  clearInterval(liveState.personTimer); liveState.personTimer = null;
  const stage = $("#video-stage");
  if (stage) stage.classList.remove("playing");
  const pill = $("#run-pill");
  if (pill) { pill.className = "pill pill-idle"; pill.innerHTML = '<i class="dot"></i>待机中'; }
  const btn = $("#btn-toggle");
  if (btn) { btn.textContent = "开始巡检"; btn.classList.add("btn-primary"); btn.classList.remove("btn-ghost"); }
  renderPersons([]);
  updateLiveSummary();
}

function startLive() {
  const frames = DATA.frames || [];
  if (!frames.length) { toast("缺少回放素材"); return; }
  liveState.running = true;
  const stage = $("#video-stage"), feed = $("#video-feed");
  if (stage) stage.classList.add("playing");
  if (feed) feed.src = frames[liveState.frameIdx % frames.length];
  liveState.frameTimer = setInterval(() => {
    if (!feed) return;
    liveState.frameIdx = (liveState.frameIdx + 1) % frames.length;
    feed.src = frames[liveState.frameIdx];
  }, 380);
  const showPerson = () => {
    const samples = DATA.persons_samples || [];
    if (!samples.length) return;
    liveState.pIdx = (liveState.pIdx + 1) % samples.length;
    renderPersons(samples[liveState.pIdx]);
    updateLiveSummary();
  };
  showPerson();
  liveState.personTimer = setInterval(showPerson, 3200);
  const pill = $("#run-pill");
  if (pill) { pill.className = "pill pill-run"; pill.innerHTML = '<i class="dot"></i>回放中'; }
  const btn = $("#btn-toggle");
  if (btn) { btn.textContent = "停止巡检"; btn.classList.remove("btn-primary"); btn.classList.add("btn-ghost"); }
  toast("静态演示：正在回放 2026-12-20 的实测画面与识别记录");
  updateLiveSummary();
}

function initLive() {
  if (!$("#alert-body")) return;
  // 预加载抽帧图片
  (DATA.frames || []).forEach((src) => { const im = new Image(); im.src = src; });
  applyLiveSettings();
  renderLiveAlerts();
  updateLiveSummary();
  renderPersons([]);

  const seg = $("#alert-filter");
  if (seg) {
    $$(".seg-btn", seg).forEach((b) => {
      b.addEventListener("click", () => {
        $$(".seg-btn", seg).forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        liveState.filter = b.dataset.status;
        renderLiveAlerts();
      });
    });
  }
  $("#btn-toggle")?.addEventListener("click", () => {
    if (liveState.running) { stopLive(); toast("已停止回放"); } else { startLive(); }
  });
  $("#btn-source")?.addEventListener("click", () => { window.location.href = "settings.html"; });
  // 从设置页返回时刷新显示的参数
  window.addEventListener("pageshow", () => { applyLiveSettings(); updateLiveSummary(); });
}

/* =====================================================================
 * 员工档案页（localStorage，纯前端增删查）
 * ===================================================================== */
function staffState(expire) {
  if (!expire) return "normal";
  const d = new Date(expire + "T00:00:00");
  if (isNaN(d)) return "normal";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((d - today) / 86400000);
  if (days < 0) return "expired";
  if (days <= 30) return "soon";
  return "normal";
}

function staffBadge(s) {
  if (s === "expired") return '<span class="badge expired">已过期</span>';
  if (s === "soon") return '<span class="badge soon">即将到期</span>';
  return '<span class="badge normal">正常</span>';
}

function loadStaffData() {
  let list = loadJSON(LS.staff, null);
  if (!Array.isArray(list)) {
    list = (DATA.staff_seed || []).map((x) => Object.assign({}, x));
    saveJSON(LS.staff, list);
  }
  return list;
}

function renderStaff(list) {
  const body = $("#staff-body");
  if (!body) return;
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="6" class="empty-cell">没有找到员工</td></tr>';
    return;
  }
  body.innerHTML = list.slice().sort((a, b) => b.id - a.id).map((s) => `<tr>
    <td><b>${esc(s.name)}</b></td>
    <td class="muted-td">${esc(s.gender)}</td>
    <td class="td-idno">${esc(s.id_number)}</td>
    <td class="td-date">${esc(s.health_expire)}</td>
    <td>${staffBadge(staffState(s.health_expire))}</td>
    <td><button class="link-btn light del-btn" data-id="${s.id}" data-name="${esc(s.name)}">删除</button></td>
  </tr>`).join("");
  $$(".del-btn", body).forEach((b) => b.addEventListener("click", () => {
    if (!confirm(`确定删除员工「${b.dataset.name}」吗？`)) return;
    const all = loadStaffData().filter((x) => x.id !== Number(b.dataset.id));
    saveJSON(LS.staff, all);
    toast("已删除");
    refreshStaff();
  }));
}

function refreshStaff() {
  const all = loadStaffData();
  const kw = ($("#staff-search")?.value || "").trim();
  const shown = all.filter((s) => !kw || s.name.includes(kw) || (s.id_number || "").includes(kw));
  renderStaff(shown);
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set("#st-staff-total", all.length);
  set("#st-staff-soon", all.filter((x) => staffState(x.health_expire) === "soon").length);
  set("#st-staff-expired", all.filter((x) => staffState(x.health_expire) === "expired").length);
}

function initStaff() {
  if (!$("#staff-body")) return;
  refreshStaff();
  $("#staff-search")?.addEventListener("input", refreshStaff);

  const modal = $("#staff-modal");
  if (!modal) return;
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

  $("#btn-save-staff")?.addEventListener("click", () => {
    const body = {
      name: fields.name?.value.trim() || "",
      gender: fields.gender?.value.trim() || "",
      id_number: fields.idno?.value.trim() || "",
      health_expire: fields.health?.value || "",
    };
    if (!body.name) { toast("请填写姓名"); return; }
    const all = loadStaffData();
    if (body.id_number && all.some((x) => x.id_number === body.id_number)) {
      toast("该身份证号已存在");
      return;
    }
    const id = all.reduce((m, x) => Math.max(m, x.id), 0) + 1;
    all.push(Object.assign({ id }, body));
    saveJSON(LS.staff, all);
    close();
    toast("员工已保存（保存在本浏览器）");
    refreshStaff();
  });
}

/* =====================================================================
 * 巡检日报页（由 data.js 中的实测告警在前端统计）
 * ===================================================================== */
function speechParams() {
  const s = getSettings();
  return {
    rate: Math.min(2, Math.max(0.5, 0.5 + (Number(s.voice_spd) || 5) * 0.1)),
    pitch: Math.min(2, Math.max(0.5, 0.5 + (Number(s.voice_pit) || 5) * 0.1)),
    volume: Math.min(1, Math.max(0, (Number(s.voice_vol) || 5) / 15)),
  };
}

function speakText(text) {
  if (!("speechSynthesis" in window)) { toast("当前浏览器不支持语音合成"); return false; }
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    const p = speechParams();
    u.rate = p.rate; u.pitch = p.pitch; u.volume = p.volume;
    const s = getSettings();
    const voices = window.speechSynthesis.getVoices() || [];
    const v = voices.find((x) => x.voiceURI === s.voice_uri) || voices.find((x) => /^zh/i.test(x.lang));
    if (v) u.voice = v;
    window.speechSynthesis.speak(u);
    return true;
  } catch (e) { toast("语音合成失败：" + e.message); return false; }
}

function computeReport(date) {
  const handled = getHandled();
  const rows = DATA.alerts.filter((a) => a.date === date);
  const byType = {}; TYPE_ORDER.forEach((t) => { byType[t] = 0; });
  const byHour = new Array(24).fill(0);
  rows.forEach((r) => {
    if (r.type in byType) byType[r.type] += 1;
    const h = parseInt(String(r.time).slice(0, 2), 10);
    if (h >= 0 && h < 24) byHour[h] += 1;
  });
  const total = rows.length;
  const done = rows.filter((r) => handled.has(r.id)).length;
  const pending = total - done;
  const checks = (DATA.checks || {})[date] || 0;
  const types = TYPE_ORDER.filter((t) => byType[t] > 0).map((t) => ({ type: t, label: LABELS[t], count: byType[t] }));
  let summary;
  if (total === 0) {
    summary = checks ? `当日共巡检 ${checks} 次，未发现告警。` : "当日暂无巡检记录。";
  } else {
    const parts = TYPE_ORDER.filter((t) => byType[t]).map((t) => `${LABELS[t]} ${byType[t]} 条`).join("、");
    summary = `当日共巡检 ${checks} 次，发现 ${total} 条告警，其中${parts}。`;
    let peak = 0;
    for (let h = 1; h < 24; h++) if (byHour[h] > byHour[peak]) peak = h;
    if (byHour[peak] > 0) summary += `告警最集中的时段是 ${String(peak).padStart(2, "0")}:00—${String(peak + 1).padStart(2, "0")}:00。`;
  }
  return { date, total, done, pending, checks, by_type: types, by_hour: byHour, summary };
}

function renderReport(r) {
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set("#rp-total", r.total);
  set("#rp-done", r.done);
  set("#rp-checks", r.checks);
  if ($("#rp-total-hint")) $("#rp-total-hint").textContent = `${r.by_type.length} 类问题`;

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

  const typeBox = $("#type-list");
  if (typeBox) {
    if (!r.by_type.length) {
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

function initReport() {
  if (!$("#report-text")) return;
  const dateInput = $("#report-date");
  if (dateInput && !dateInput.value) dateInput.value = "2026-12-20";
  const load = () => renderReport(computeReport(dateInput?.value || "2026-12-20"));
  load();
  $("#btn-report-query")?.addEventListener("click", () => { load(); toast("已刷新日报"); });
  $("#btn-report-speak")?.addEventListener("click", () => {
    const r = computeReport(dateInput?.value || "2026-12-20");
    if (speakText(r.summary)) toast("正在播报日报摘要（浏览器语音）");
  });
  $("#btn-report-export")?.addEventListener("click", () => {
    const date = dateInput?.value || "";
    const href = (DATA.export_files || {})[date];
    if (!href) { toast("静态版仅内置 2026-12-20 的导出文件（本地运行后端可按任意日期导出）"); return; }
    const a = document.createElement("a");
    a.href = href;
    a.download = `巡检日报_${date}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast("已开始下载巡检日报 Excel（2026-12-20 实测数据）");
  });
}

/* =====================================================================
 * 系统设置页（localStorage + 浏览器语音试听）
 * ===================================================================== */
function fillVoiceOptions() {
  const sel = $("#set-voice-per");
  if (!sel || !("speechSynthesis" in window)) return;
  const voices = (window.speechSynthesis.getVoices() || []).filter((v) => /^(zh|cmn)/i.test(v.lang));
  if (!voices.length) return;
  const cur = getSettings().voice_uri || "";
  sel.innerHTML = voices.map((v) => `<option value="${esc(v.voiceURI)}">${esc(v.name)}（${esc(v.lang)}）</option>`).join("");
  if (cur && voices.some((v) => v.voiceURI === cur)) sel.value = cur;
  else {
    const def = voices.find((v) => /zh[-_]CN/i.test(v.lang)) || voices[0];
    sel.value = def.voiceURI;
  }
}

function loadSettingsForm() {
  if (!$("#settings-form")) return;
  const s = getSettings();
  const val = (id, v) => { const el = $(id); if (el) el.value = v; };
  val("#set-source", s.source ?? "0");
  val("#set-camera-name", s.camera_name || "");
  val("#set-interval", s.interval);
  val("#set-threshold", s.threshold);
  val("#set-cooldown", s.cooldown);
  val("#set-absence", s.absence_minutes);
  val("#set-voice-spd", s.voice_spd);
  val("#set-voice-vol", s.voice_vol);
  val("#set-voice-pit", s.voice_pit);
  const chk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
  chk("#set-mask", s.check_mask); chk("#set-smoke", s.check_smoke);
  chk("#set-phone", s.check_phone); chk("#set-headwear", s.check_headwear);
  chk("#set-voice", s.voice); chk("#set-mock", s.mock);
  fillVoiceOptions();
}

function initSettings() {
  const form = $("#settings-form");
  if (!form) return;
  loadSettingsForm();
  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = () => fillVoiceOptions();
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = (id) => $(id)?.value ?? "";
    const c = (id) => !!$(id)?.checked;
    const s = getSettings();
    Object.assign(s, {
      source: v("#set-source").trim() || "0",
      camera_name: v("#set-camera-name").trim() || "后厨 1 号",
      interval: Math.max(1, parseInt(v("#set-interval"), 10) || 10),
      threshold: Math.min(1, Math.max(0, parseFloat(v("#set-threshold")) || 0.8)),
      cooldown: Math.max(0, parseInt(v("#set-cooldown"), 10) || 0),
      absence_minutes: Math.max(1, parseInt(v("#set-absence"), 10) || 10),
      check_mask: c("#set-mask"), check_smoke: c("#set-smoke"),
      check_phone: c("#set-phone"), check_headwear: c("#set-headwear"),
      voice: c("#set-voice"), mock: c("#set-mock"),
      voice_spd: Math.min(15, Math.max(0, parseInt(v("#set-voice-spd"), 10) || 0)),
      voice_vol: Math.min(15, Math.max(0, parseInt(v("#set-voice-vol"), 10) || 0)),
      voice_pit: Math.min(15, Math.max(0, parseInt(v("#set-voice-pit"), 10) || 0)),
      voice_uri: v("#set-voice-per"),
    });
    saveJSON(LS.settings, s);
    toast("设置已保存在浏览器本地");
  });
  $("#btn-voice-test")?.addEventListener("click", () => {
    const tip = $("#voice-tip");
    if (tip) { tip.style.color = ""; }
    // 试听使用当前表单参数（不强制保存）
    const tmp = Object.assign(getSettings(), {
      voice_spd: parseInt($("#set-voice-spd")?.value, 10) || 5,
      voice_vol: parseInt($("#set-voice-vol")?.value, 10) || 5,
      voice_pit: parseInt($("#set-voice-pit")?.value, 10) || 5,
      voice_uri: $("#set-voice-per")?.value || "",
    });
    const prev = loadJSON(LS.settings, {});
    saveJSON(LS.settings, tmp);
    const ok = speakText("语音播报测试，后厨巡检系统运行正常。");
    saveJSON(LS.settings, prev);
    if (tip) {
      tip.textContent = ok ? "已使用浏览器语音合成播放试听（参数为当前表单值）。" : "当前浏览器不支持语音合成。";
      tip.style.color = ok ? "#1a7f37" : "#cf1322";
    }
    toast(ok ? "正在播放试听语音（浏览器语音）" : "当前浏览器不支持语音合成");
  });
}

/* ------------------------------ 启动 ------------------------------ */
document.addEventListener("DOMContentLoaded", () => {
  startClock();
  initLive();
  initStaff();
  initReport();
  initSettings();
});
