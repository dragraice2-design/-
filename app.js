/* Интерфейс: экраны, 3D-сцена на Canvas, анимация, график. Требует simulation.js. */
(function (global) {
  "use strict";

  const { simulateMission, constants } = global.SpiralSim;
  const { MU, EARTH_RADIUS } = constants;

  const root = document.getElementById("spiral-transfer-app");
  if (!root) return;

  /* ================= Утилиты ================= */
  const $ = (id) => root.querySelector("#" + id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
  const reduceMotion = !!(global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function fitCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(global.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, w: width, h: height };
  }

  function formatTime(seconds) {
    const d = Math.floor(seconds / 86400), h = Math.floor((seconds % 86400) / 3600), m = Math.floor((seconds % 3600) / 60);
    return d > 0 ? `${d} сут ${h} ч` : `${h} ч ${String(m).padStart(2, "0")} мин`;
  }

  /* ================= 3D-движок (проекция на Canvas, без внешних библиотек) ================= */
  const CAM_DIST = 3.6;                       // расстояние до камеры в нормированных единицах
  const SUN = (() => { const v = [0.85, 0.35, 0.4], n = Math.hypot(...v); return v.map((c) => c / n); })();

  // Точечный глобус: океан / суша / лёд
  const earthDots = (() => {
    const dots = [], n = 4500, ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i += 1) {
      const z = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - z * z), th = ga * i;
      const x = r * Math.cos(th), y = r * Math.sin(th);
      const lon = Math.atan2(y, x), lat = Math.asin(z);
      const v = Math.sin(lon * 2 + 1.3) * Math.cos(lat * 3) + Math.sin(lon * 5 - lat * 2) * 0.5 + Math.cos(lon * 3 + lat * 4) * 0.4 + Math.sin(lat * 7 + lon) * 0.15;
      dots.push({ x, y, z, kind: Math.abs(lat) > 1.28 ? 2 : (v > 0.5 ? 1 : 0) });
    }
    return dots;
  })();
  const dotPalette = [0, 1, 2].map((kind) => Array.from({ length: 8 }, (_, i) => {
    const l = i / 7;
    const c = kind === 0 ? [10 + 40 * l, 42 + 110 * l, 110 + 115 * l]
            : kind === 1 ? [40 + 95 * l, 92 + 115 * l, 52 + 55 * l]
            : [120 + 120 * l, 135 + 110 * l, 150 + 100 * l];
    return `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  }));

  const stars = (() => {
    const list = []; let seed = 11;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 190; i += 1) {
      const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z);
      list.push({ x: r * Math.cos(a), y: r * Math.sin(a), z, s: rnd() });
    }
    return list;
  })();

  const PITCH = { top: 1.45, angle: 0.95, side: 0.22 };

  function sceneParams(config, real, maxAltKm) {
    const alt = Math.max(1, config.targetAltitude) * 1000;
    const k = real ? 1 : clamp(0.75 * EARTH_RADIUS / alt, 1, 12);
    const topKm = Math.min(Math.max(config.targetAltitude, maxAltKm || 0), config.targetAltitude * 2.5);
    const maxDisp = (EARTH_RADIUS + topKm * 1000 * k) / EARTH_RADIUS * 1.08;
    return { k, maxDisp, rE: 1 / maxDisp };
  }
  function toNorm(x, y, sp) {
    const r = Math.hypot(x, y) || 1;
    const rd = EARTH_RADIUS + (r - EARTH_RADIUS) * sp.k;
    const f = rd / r / EARTH_RADIUS / sp.maxDisp;
    return [x * f, y * f];
  }
  const ringRadius = (altKm, sp) => (EARTH_RADIUS + altKm * 1000 * sp.k) / EARTH_RADIUS / sp.maxDisp;
  const mixColor = (t, a) => {
    const r = lerp(95, 255, t) | 0, g = lerp(211, 162, t) | 0, b = lerp(255, 58, t) | 0;
    return `rgba(${r},${g},${b},${a.toFixed(2)})`;
  };

  function createView(canvas, opts) {
    const view = { canvas, yaw: 0.7, pitch: 1.35, pitchTarget: PITCH.angle, zoom: 1, auto: !reduceMotion, spin: 0, clock: 0, dragging: false, opts: opts || {} };
    const pts = new Map();
    let pinch = 0;
    const dist = () => { const a = [...pts.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); };
    canvas.addEventListener("pointerdown", (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); view.dragging = true;
      if (pts.size === 2) pinch = dist();
    });
    canvas.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      if (pts.size === 1) {
        view.yaw += (e.clientX - p.x) * 0.010;
        if (e.pointerType === "mouse") view.pitchTarget = view.pitch = clamp(view.pitch + (e.clientY - p.y) * 0.006, 0.12, 1.5);
      }
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size === 2) { const d = dist(); if (pinch > 0) view.zoom = clamp(view.zoom * d / pinch, 0.6, 2.4); pinch = d; }
    });
    const end = (e) => { pts.delete(e.pointerId); view.dragging = pts.size > 0; pinch = 0; };
    canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end); canvas.addEventListener("lostpointercapture", end);
    return view;
  }

  function stepView(view, dt) {
    view.clock += dt;
    view.spin += dt * 0.22;
    if (view.auto && !view.dragging) view.yaw += dt * 0.16;
    view.pitch += (view.pitchTarget - view.pitch) * Math.min(1, dt * 5);
  }

  // data: { sp, config, records, index, thrustOn, spiralLoop }
  function drawScene(view, data) {
    const { ctx, w, h } = fitCanvas(view.canvas);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const unit = Math.min(w, h) * 0.5 * 0.9 * view.zoom;
    const sY = Math.sin(view.yaw), cY = Math.cos(view.yaw), sP = Math.sin(view.pitch), cP = Math.cos(view.pitch);
    const sp = data.sp, rE = sp.rE;

    const proj = (x, y, z) => {
      const x1 = x * cY - y * sY, y1 = x * sY + y * cY;
      const up = y1 * sP + z * cP, near = z * sP - y1 * cP;
      const s = CAM_DIST / (CAM_DIST - near);
      return [cx + x1 * s * unit, cy - up * s * unit, near, s];
    };

    // Звёзды: параллакс при вращении камеры
    const starR = Math.max(w, h) * 0.78;
    for (const st of stars) {
      const x1 = st.x * cY - st.y * sY, y1 = st.x * sY + st.y * cY;
      const up = y1 * sP + st.z * cP, near = st.z * sP - y1 * cP;
      if (near < 0) continue;
      const px = cx + x1 * starR, py = cy - up * starR;
      if (px < 0 || py < 0 || px > w || py > h) continue;
      ctx.fillStyle = `rgba(215,228,255,${0.25 + st.s * 0.6})`;
      const sz = st.s > 0.9 ? 2 : 1; ctx.fillRect(px, py, sz, sz);
    }

    // Подготовка орбит и траектории
    const config = data.config;
    const ringSteps = 150;
    const strokeRing = (rn, front, color, width, dash) => {
      ctx.beginPath();
      let prev = proj(rn, 0, 0);
      for (let i = 1; i <= ringSteps; i += 1) {
        const a = i / ringSteps * Math.PI * 2;
        const cur = proj(rn * Math.cos(a), rn * Math.sin(a), 0);
        if (((prev[2] + cur[2]) / 2 >= 0) === front) { ctx.moveTo(prev[0], prev[1]); ctx.lineTo(cur[0], cur[1]); }
        prev = cur;
      }
      ctx.setLineDash(dash || []); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); ctx.setLineDash([]);
    };
    const r0 = ringRadius(config.initialAltitude, sp), r1 = ringRadius(config.targetAltitude, sp);

    const rec = data.records, last = Math.min(data.index, rec.length - 1);
    const px = new Float32Array(last + 1), py = new Float32Array(last + 1), pn = new Float32Array(last + 1), ps = new Float32Array(last + 1);
    for (let i = 0; i <= last; i += 1) {
      const [nx, ny] = toNorm(rec[i].x, rec[i].y, sp);
      const p = proj(nx, ny, 0);
      px[i] = p[0]; py[i] = p[1]; pn[i] = p[2]; ps[i] = p[3];
    }
    const strokeTrail = (front) => {
      const chunk = Math.max(3, Math.ceil(last / 900)); ctx.lineCap = "round";
      for (let i = 1; i <= last; i += chunk) {
        const t = i / Math.max(1, last);
        ctx.beginPath(); let any = false;
        for (let j = i; j < Math.min(i + chunk, last + 1); j += 1) {
          if (((pn[j - 1] + pn[j]) / 2 >= 0) === front) { ctx.moveTo(px[j - 1], py[j - 1]); ctx.lineTo(px[j], py[j]); any = true; }
        }
        if (!any) continue;
        ctx.strokeStyle = mixColor(t, (front ? 0.45 : 0.22) + t * 0.55);
        ctx.lineWidth = (0.9 + t * 1.3) * ps[j0(i)] * (front ? 1 : 0.8);
        ctx.stroke();
      }
    };
    const j0 = (i) => Math.min(i, last);

    const craft = rec[last];
    let craftPos = null;
    if (craft) { const [nx, ny] = toNorm(craft.x, craft.y, sp); craftPos = { nx, ny, p: proj(nx, ny, 0) }; }

    const drawCraft = () => {
      if (!craft) return;
      const [sx, sy, , s] = craftPos.p, nx = craftPos.nx, ny = craftPos.ny;
      const rr = Math.hypot(nx, ny) || 1, ux = nx / rr, uy = ny / rr;
      // тяга и струя
      if (data.thrustOn) {
        const dx = craft.directionX, dy = craft.directionY;
        const tail = proj(nx - dx * 0.11, ny - dy * 0.11, 0);
        const g = ctx.createLinearGradient(sx, sy, tail[0], tail[1]);
        const flick = 0.75 + 0.25 * Math.sin(view.clock * 40);
        g.addColorStop(0, `rgba(160,230,255,${0.95 * flick})`); g.addColorStop(1, "rgba(95,211,255,0)");
        ctx.strokeStyle = g; ctx.lineWidth = 5 * s; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tail[0], tail[1]); ctx.stroke();
        const tip = proj(nx + dx * 0.17, ny + dy * 0.17, 0);
        const ang = Math.atan2(tip[1] - sy, tip[0] - sx);
        ctx.strokeStyle = "#ffa23a"; ctx.fillStyle = "#ffa23a"; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tip[0], tip[1]); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(tip[0], tip[1]);
        ctx.lineTo(tip[0] - 9 * Math.cos(ang - 0.5), tip[1] - 9 * Math.sin(ang - 0.5));
        ctx.lineTo(tip[0] - 9 * Math.cos(ang + 0.5), tip[1] - 9 * Math.sin(ang + 0.5)); ctx.closePath(); ctx.fill();
      }
      // свечение, панели, корпус
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, 20 * s);
      glow.addColorStop(0, "rgba(130,220,255,.55)"); glow.addColorStop(1, "rgba(95,211,255,0)");
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(sx, sy, 20 * s, 0, Math.PI * 2); ctx.fill();
      const pa = proj(nx + ux * 0.04, ny + uy * 0.04, 0), pb = proj(nx - ux * 0.04, ny - uy * 0.04, 0);
      ctx.strokeStyle = "#8fb8ff"; ctx.lineWidth = 3.2 * s; ctx.lineCap = "butt";
      ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.strokeStyle = "#5fd3ff"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx, sy, 4.2 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    };
    const craftBehind = craft && craftPos.p[2] < 0;
    const hiddenByEarth = craftBehind && Math.hypot(craftPos.p[0] - cx, craftPos.p[1] - cy) < rE * unit;

    // --- Задний план (за Землёй)
    strokeRing(r0, false, "rgba(147,197,253,.28)", 1.2);
    strokeRing(r1, false, "rgba(255,162,58,.40)", 1.4, [6, 7]);
    strokeTrail(false);
    if (craftBehind && !hiddenByEarth) drawCraft();

    // --- Земля
    const R = rE * unit;
    const halo = ctx.createRadialGradient(cx, cy, R * 0.97, cx, cy, R * 1.22);
    halo.addColorStop(0, "rgba(95,170,255,.55)"); halo.addColorStop(1, "rgba(95,170,255,0)");
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, Math.PI * 2); ctx.fill();
    const sx1 = SUN[0] * cY - SUN[1] * sY, sy1 = SUN[0] * sY + SUN[1] * cY, sUp = sy1 * sP + SUN[2] * cP;
    const body = ctx.createRadialGradient(cx + sx1 * R * 0.4, cy - sUp * R * 0.4, R * 0.1, cx, cy, R * 1.05);
    body.addColorStop(0, "#1b4f9a"); body.addColorStop(0.6, "#0b2158"); body.addColorStop(1, "#030816");
    ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    const cs = Math.cos(view.spin), ss = Math.sin(view.spin);
    const dotSize = Math.max(1.3, R * 0.033);
    for (let i = 0; i < earthDots.length; i += 1) {
      const d = earthDots[i];
      const wx = d.x * cs - d.y * ss, wy = d.x * ss + d.y * cs, wz = d.z;
      const y1 = wx * sY + wy * cY, up = y1 * sP + wz * cP, near = wz * sP - y1 * cP;
      if (near < 0.03) continue;
      const x1 = wx * cY - wy * sY;
      const s = CAM_DIST / (CAM_DIST - near * rE);
      const lit = Math.max(0, wx * SUN[0] + wy * SUN[1] + wz * SUN[2]);
      ctx.fillStyle = dotPalette[d.kind][Math.min(7, (lit * 7.99) | 0)];
      const sz = dotSize * (0.6 + near * 0.55) * s;
      ctx.fillRect(cx + x1 * R * s - sz / 2, cy - up * R * s - sz / 2, sz, sz);
    }

    // --- Передний план (перед Землёй)
    strokeRing(r0, true, "rgba(147,197,253,.55)", 1.4);
    strokeRing(r1, true, "rgba(255,162,58,.85)", 1.6, [6, 7]);
    strokeTrail(true);
    if (!craftBehind) drawCraft();

    // Подписи орбит
    ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif"; ctx.textBaseline = "middle";
    const label = (rn, a, text, color) => {
      const p = proj(rn * Math.cos(a), rn * Math.sin(a), 0);
      if (p[2] < 0) return;
      ctx.fillStyle = color; ctx.fillText(text, Math.min(p[0] + 8, w - ctx.measureText(text).width - 6), p[1] - 8);
    };
    label(r1, 0.35, `цель ${nf.format(config.targetAltitude)} км`, "#ffb869");
    label(r0, 0.35 + Math.PI, `старт ${nf.format(config.initialAltitude)} км`, "#9fcbff");
  }

  /* ================= Состояние приложения ================= */
  const form = $("missionForm");
  const screenInput = $("screenInput"), screenResult = $("screenResult");
  const previewView = createView($("previewCanvas"));
  const orbitView = createView($("orbitCanvas"));
  const chartCanvas = $("altitudeChart");
  let screen = "input";
  let result = null, framePos = 0, playing = false, finished = false, lastIndex = -1, realScale = false;
  let previewCfg = null, previewRecords = [];

  function configFromForm() {
    return {
      initialAltitude: Number($("initialAltitude").value), targetAltitude: Number($("targetAltitude").value),
      dryMass: Number($("dryMass").value), propellant: Number($("propellant").value),
      thrust: Number($("thrust").value), isp: Number($("isp").value),
      thrustAngle: Number($("thrustAngle").value), durationDays: Number($("durationDays").value),
      autoStop: $("autoStop").checked
    };
  }

  function validate(config) {
    const names = { initialAltitude: "Начальная высота", targetAltitude: "Целевая высота", dryMass: "Сухая масса", propellant: "Рабочее тело", thrust: "Тяга", isp: "Удельный импульс", durationDays: "Лимит времени" };
    for (const input of form.querySelectorAll('input[type="number"]')) {
      if (input.value.trim() === "" || !Number.isFinite(Number(input.value))) return `Заполните поле «${names[input.id]}».`;
      if (input.validity.rangeUnderflow || input.validity.rangeOverflow) return `«${names[input.id]}»: допустимо от ${input.min} до ${input.max}.`;
    }
    if (config.targetAltitude <= config.initialAltitude) return "Целевая высота должна быть выше начальной.";
    return "";
  }

  /* ----- Предпросмотр на экране ввода ----- */
  function refreshPreview() {
    const c = configFromForm();
    const ok = [c.initialAltitude, c.targetAltitude].every(Number.isFinite) && c.initialAltitude >= 100 && c.targetAltitude > c.initialAltitude;
    $("chipStart").textContent = Number.isFinite(c.initialAltitude) ? `${nf.format(c.initialAltitude)} км` : "—";
    $("chipTarget").textContent = Number.isFinite(c.targetAltitude) ? `${nf.format(c.targetAltitude)} км` : "—";
    $("chipDelta").textContent = ok ? `+${nf.format(c.targetAltitude - c.initialAltitude)} км` : "—";
    if (!ok) { previewRecords = []; return; }
    previewCfg = c;
    const n = 260, turns = 4, recs = [];
    for (let i = 0; i <= n; i += 1) {
      const u = i / n, a = u * turns * Math.PI * 2;
      const r = EARTH_RADIUS + lerp(c.initialAltitude, c.targetAltitude, u) * 1000;
      recs.push({ x: r * Math.cos(a), y: r * Math.sin(a), directionX: -Math.sin(a), directionY: Math.cos(a), fuel: 1 });
    }
    previewRecords = recs;
  }

  function drawPreviewFrame(dt) {
    stepView(previewView, dt);
    if (!previewCfg || !previewRecords.length) return;
    const u = (previewView.clock * 0.11) % 1.25;
    const idx = Math.min(previewRecords.length - 1, Math.floor(u / 1.0 * (previewRecords.length - 1)));
    drawScene(previewView, { sp: sceneParams(previewCfg, false), config: previewCfg, records: previewRecords, index: idx, thrustOn: u < 1 });
  }

  /* ----- Экран результата ----- */
  function updateMetrics(record, index) {
    const config = result.config;
    $("timeMetric").textContent = formatTime(record.t);
    $("progressMetric").textContent = `${Math.round(index / Math.max(1, result.records.length - 1) * 100)}% сценария`;
    $("altitudeMetric").textContent = `${nf.format(record.altitudeKm)} км`;
    $("targetMetric").textContent = `цель ${nf.format(config.targetAltitude)} км`;
    $("speedMetric").textContent = `${nf.format(record.speedKms)} км/с`;
    $("fuelMetric").textContent = `${nf.format(record.fuel)} кг`;
    $("consumedMetric").textContent = `израсходовано ${nf.format(config.propellant - record.fuel)} кг`;
  }

  function drawChart(index) {
    const { ctx, w, h } = fitCanvas(chartCanvas);
    ctx.clearRect(0, 0, w, h);
    const m = { left: w < 380 ? 50 : 62, right: 14, top: 14, bottom: 34 };
    const pw = w - m.left - m.right, ph = h - m.top - m.bottom;
    const recs = result.records, vis = recs.slice(0, index + 1);
    const target = result.config.targetAltitude, initial = result.config.initialAltitude;
    const maxT = Math.max(result.final.t / 86400, 1e-6);
    const vals = recs.map((p) => p.altitudeKm);
    const minY = Math.min(initial, ...vals, target) - 30, maxY = Math.max(initial, ...vals, target) + 30;
    ctx.font = "12px ui-sans-serif, system-ui, sans-serif"; ctx.fillStyle = "#92a5cc"; ctx.strokeStyle = "#1f305a"; ctx.lineWidth = 1;
    ctx.textBaseline = "alphabetic";
    for (let t = 0; t <= 4; t += 1) {
      const y = m.top + ph * t / 4;
      ctx.beginPath(); ctx.moveTo(m.left, y); ctx.lineTo(w - m.right, y); ctx.stroke();
      ctx.fillText(`${Math.round(maxY - (maxY - minY) * t / 4)} км`, 4, y + 4);
    }
    const xTicks = w < 460 ? 2 : 4;
    for (let t = 0; t <= xTicks; t += 1) {
      const x = m.left + pw * t / xTicks;
      ctx.fillText(`${nf.format(maxT * t / xTicks)} сут`, Math.min(x - 14, w - 52), h - 12);
    }
    const yFor = (v) => m.top + (maxY - v) / (maxY - minY) * ph;
    ctx.setLineDash([7, 6]); ctx.strokeStyle = "#ffa23a";
    ctx.beginPath(); ctx.moveTo(m.left, yFor(target)); ctx.lineTo(w - m.right, yFor(target)); ctx.stroke(); ctx.setLineDash([]);
    if (vis.length > 1) {
      ctx.beginPath();
      vis.forEach((p, i) => { const x = m.left + (p.t / 86400) / maxT * pw, y = yFor(p.altitudeKm); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
      ctx.strokeStyle = "#5fd3ff"; ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.stroke();
    }
    ctx.fillStyle = "#ffb869"; ctx.fillText("цель", w - m.right - 34, yFor(target) - 6);
  }

  const pendingCriteria = () => [
    ["Высота цели", "Средняя высота должна попасть в допуск."], ["Форма орбиты", "Эксцентриситет не выше 0,05."],
    ["Безопасный перицентр", "Не ниже 120 км над поверхностью."], ["Запас рабочего тела", "Топливо не должно закончиться до конца манёвра."]
  ].map(([t, d]) => `<div class="criterion"><span aria-hidden="true">—</span><div><strong>${t}</strong><small>${d}</small></div></div>`).join("");

  function renderOutcome() {
    const f = result.final, r = result;
    const badge = $("resultBadge");
    badge.className = `badge ${r.success ? "success" : "failure"}`;
    badge.textContent = r.success ? "Миссия успешна" : "Критерии не выполнены";
    const why = { target: "автостоп у целевой орбиты", time: "достигнут лимит времени", reentry: "опасное снижение", escape: "аппарат покинул связанную орбиту" }[r.reason];
    $("resultSummary").textContent = `Завершение: ${why}. Средняя высота ${nf.format(f.meanAltitudeKm)} км; эксцентриситет ${f.eccentricity.toFixed(4).replace('.', ',')}; перицентр ${nf.format(f.periapsisKm)} км; расход ${nf.format(r.consumed)} кг за ${formatTime(f.t)}.`;
    const items = [
      [r.criteria.target, "Высота цели", `Ошибка ${nf.format(Math.abs(f.meanAltitudeKm - r.config.targetAltitude))} км при допуске ±${nf.format(r.toleranceKm)} км.`],
      [r.criteria.circular, "Форма орбиты", `Эксцентриситет ${f.eccentricity.toFixed(4).replace('.', ',')}; требуется ≤ 0,05.`],
      [r.criteria.safe, "Безопасный перицентр", `${nf.format(f.periapsisKm)} км; требуется ≥ 120 км.`],
      [r.criteria.fuel, "Запас рабочего тела", `Остаток ${nf.format(f.fuel)} кг; израсходовано ${nf.format(r.consumed)} кг.`]
    ];
    $("criteriaList").innerHTML = items.map(([ok, t, d]) => `<div class="criterion ${ok ? "pass" : "fail"}"><span aria-hidden="true">${ok ? "✓" : "×"}</span><div><strong>${t}: ${ok ? "выполнено" : "не выполнено"}</strong><small>${d}</small></div></div>`).join("");
    $("trendText").textContent = `Высота выросла на ${nf.format(f.altitudeKm - r.config.initialAltitude)} км.`;
  }

  function setStatus(text, cls) { const s = $("runStatus"); s.textContent = text; s.className = `pill ${cls || ""}`; }

  function beginPlayback() {
    framePos = 0; lastIndex = -1; finished = false; playing = !reduceMotion;
    $("pauseButton").textContent = "Пауза"; $("pauseButton").disabled = false; $("skipButton").disabled = false;
    $("resultBadge").className = "badge"; $("resultBadge").textContent = "Идёт полёт";
    $("resultSummary").textContent = "Итог появится, когда анимация дойдёт до конца. Можно нажать «Пропустить».";
    $("criteriaList").innerHTML = pendingCriteria();
    $("trendText").textContent = "Рост орбиты по времени.";
    setStatus("Тяга включена", "running");
    orbitView.pitch = 1.35; orbitView.pitchTarget = PITCH.angle; setViewButtons("angle");
    if (reduceMotion) { framePos = result.records.length - 1; }
  }

  function finishPlayback() {
    finished = true; playing = false;
    $("pauseButton").disabled = true; $("skipButton").disabled = true;
    setStatus("Моделирование завершено", "done");
    renderOutcome();
  }

  function setViewButtons(name) { root.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === name))); }

  function showScreen(name) {
    screen = name;
    screenInput.hidden = name !== "input"; screenResult.hidden = name !== "result";
    global.scrollTo(0, 0);
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  }

  function startSimulation(event) {
    event.preventDefault();
    const config = configFromForm();
    const error = validate(config);
    const box = $("formError"); box.hidden = !error; box.textContent = error;
    if (error) { box.scrollIntoView({ block: "center", behavior: reduceMotion ? "auto" : "smooth" }); return; }
    result = simulateMission(config);
    $("resultSpeed").value = $("playbackSpeed").value;
    const maxAlt = Math.max(...result.records.map((p) => p.altitudeKm));
    result.maxAlt = maxAlt;
    showScreen("result");
    $("scaleChip").textContent = "";
    beginPlayback();
    requestAnimationFrame(() => { lastIndex = -1; });
  }

  function currentSceneParams() { return sceneParams(result.config, realScale, result.maxAlt); }

  function resultFrame(dt) {
    stepView(orbitView, dt);
    const n = result.records.length;
    if (playing && !finished) framePos += dt * Number($("resultSpeed").value) * (n - 1) / 14;
    const index = Math.min(n - 1, Math.floor(framePos));
    if (index !== lastIndex) { lastIndex = index; updateMetrics(result.records[index], index); drawChart(index); }
    const sp = currentSceneParams();
    $("scaleChip").textContent = sp.k > 1.01 ? `Высоты увеличены ×${nf.format(sp.k)}` : "Реальный масштаб";
    drawScene(orbitView, { sp, config: result.config, records: result.records, index, thrustOn: !finished && result.records[index].fuel > 0 });
    if (index >= n - 1 && !finished) finishPlayback();
  }

  /* ----- События ----- */
  form.addEventListener("submit", startSimulation);
  $("thrustAngle").addEventListener("input", (e) => { $("angleOutput").textContent = `${e.target.value}°`; });
  form.addEventListener("input", () => { $("formError").hidden = true; refreshPreview(); });
  $("defaultButton").addEventListener("click", () => { form.reset(); $("angleOutput").textContent = "0°"; $("formError").hidden = true; refreshPreview(); });

  const goBack = () => { playing = false; showScreen("input"); };
  $("backButton").addEventListener("click", goBack);
  $("backButton2").addEventListener("click", goBack);

  $("pauseButton").addEventListener("click", () => {
    if (finished) return;
    playing = !playing;
    $("pauseButton").textContent = playing ? "Пауза" : "Продолжить";
    setStatus(playing ? "Тяга включена" : "Просмотр на паузе", playing ? "running" : "paused");
  });
  $("skipButton").addEventListener("click", () => { framePos = result.records.length - 1; });
  $("replayButton").addEventListener("click", () => { beginPlayback(); });

  root.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
    orbitView.pitchTarget = PITCH[b.dataset.view]; setViewButtons(b.dataset.view);
  }));
  $("zoomIn").addEventListener("click", () => { orbitView.zoom = clamp(orbitView.zoom * 1.2, 0.6, 2.4); });
  $("zoomOut").addEventListener("click", () => { orbitView.zoom = clamp(orbitView.zoom / 1.2, 0.6, 2.4); });
  $("autoRotate").addEventListener("click", (e) => { orbitView.auto = !orbitView.auto; e.currentTarget.setAttribute("aria-pressed", String(orbitView.auto)); });
  $("autoRotate").setAttribute("aria-pressed", String(orbitView.auto));
  $("realScale").addEventListener("click", (e) => { realScale = !realScale; e.currentTarget.setAttribute("aria-pressed", String(realScale)); });

  // Enter / «Далее» на телефоне — к следующему полю
  const ordered = Array.from(form.querySelectorAll('input[type="number"], select'));
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    const i = ordered.indexOf(event.target);
    if (i < 0) return;
    event.preventDefault();
    if (i + 1 < ordered.length) ordered[i + 1].focus(); else { event.target.blur(); $("startButton").focus(); }
  });

  /* ----- Главный цикл ----- */
  let lastTs = null;
  function tick(ts) {
    global.requestAnimationFrame(tick);
    if (lastTs === null) lastTs = ts;
    const dt = Math.min(0.1, (ts - lastTs) / 1000); lastTs = ts;
    if (screen === "input") drawPreviewFrame(dt);
    else if (result) resultFrame(dt);
  }
  refreshPreview();
  $("criteriaList").innerHTML = pendingCriteria();
  global.requestAnimationFrame(tick);
})(typeof window !== "undefined" ? window : globalThis);
