/* WP Heizstrom Card · v1.0.0
 * Eigenständige Home Assistant Custom Card (HACS-ready, Zero Dependencies)
 * Visualisiert den täglichen Heizstrom (oder Wärmemenge) in Abhängigkeit der
 * mittleren Tages-Außentemperatur direkt aus der HA-Langzeitstatistik.
 *
 * Features:
 * - Direkt über recorder/statistics_during_period (keine externen Abhängigkeiten)
 * - Streudiagramm mit linearer Trendlinie, Steigung (kWh/K), R² und empirischer Heizgrenze
 * - Zeitraum-Umschaltung direkt in der Karte (30T / 90T / 180T / 365T)
 * - Visueller Konfigurations-Editor in Home Assistant (getConfigForm)
 * - Light / Dark / Auto Theme · Responsive für Desktop & Smartphone
 */

console.info(
  '%c WP HEIZSTROM CARD %c v1.0.0 ',
  'color:#fff;background:#0869d6;font-weight:700;padding:2px 6px;border-radius:4px 0 0 4px;',
  'color:#0869d6;background:#e5f2fb;font-weight:700;padding:2px 6px;border-radius:0 4px 4px 0;'
);

const DEFAULT_CONFIG = Object.freeze({
  title: 'Heizungsstrom vs. Außentemperatur',
  outdoor_entity: '',
  energy_entity: '',
  days: 180,
  min_energy: 0.2,
  energy_label: 'Heizstrom',
  unit: 'kWh',
  theme: 'auto',
  show_stats: true,
  show_trend: true,
  exclude_today: true,
  invert_x: false,
});

const DAY_PRESETS = [30, 90, 180, 365];

class WPHeizstromCard extends HTMLElement {
  static version = '1.0.0';

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = { ...DEFAULT_CONFIG };
    this._hass = null;
    this._days = DEFAULT_CONFIG.days;
    this._data = null;
    this._busy = false;
    this._lastLoad = 0;
    this._lastQuerySig = '';
    this._meta = null;
    this._hovering = false;
    this._lastCompact = false;
    this._lastDark = false;
    this._ro = null;
    this._timer = null;
    this._build();
  }

  static getStubConfig(hass) {
    const states = hass?.states || {};
    const ids = Object.keys(states);
    const pick = (pred, fallback) => ids.find((id) => pred(id, states[id])) || fallback;

    const outdoor = pick(
      (id, s) => id.startsWith('sensor.') && s?.attributes?.device_class === 'temperature' && /aussen|außen|outdoor|outside/i.test(id),
      'sensor.aussentemperatur'
    );
    const energy = pick(
      (id, s) => id.startsWith('sensor.') && s?.attributes?.device_class === 'energy' && /heiz|wp|waerme|wärme|heat/i.test(id),
      'sensor.wp_heizstrom'
    );

    return {
      type: 'custom:wp-heizstrom-card',
      title: 'Heizungsstrom vs. Außentemperatur',
      outdoor_entity: outdoor,
      energy_entity: energy,
      days: 180,
      theme: 'auto',
    };
  }

  static getConfigForm() {
    return {
      schema: [
        { name: 'title', selector: { text: {} } },
        { name: 'outdoor_entity', required: true, selector: { entity: { domain: 'sensor' } } },
        { name: 'energy_entity', required: true, selector: { entity: { domain: 'sensor' } } },
        {
          type: 'grid',
          schema: [
            {
              name: 'days',
              selector: { number: { min: 14, max: 1095, step: 1, mode: 'box', unit_of_measurement: 'Tage' } },
            },
            {
              name: 'min_energy',
              selector: { number: { min: 0, max: 20, step: 0.1, mode: 'box', unit_of_measurement: 'kWh' } },
            },
          ],
        },
        {
          type: 'grid',
          schema: [
            {
              name: 'theme',
              selector: {
                select: {
                  mode: 'dropdown',
                  options: [
                    { value: 'auto', label: 'Automatisch (HA-Theme)' },
                    { value: 'light', label: 'Hell (Light)' },
                    { value: 'dark', label: 'Dunkel (Dark)' },
                  ],
                },
              },
            },
            { name: 'energy_label', selector: { text: {} } },
          ],
        },
        {
          type: 'grid',
          schema: [
            { name: 'show_stats', selector: { boolean: {} } },
            { name: 'show_trend', selector: { boolean: {} } },
            { name: 'exclude_today', selector: { boolean: {} } },
            { name: 'invert_x', selector: { boolean: {} } },
          ],
        },
      ],
      computeLabel: (schema) => ({
        title: 'Kartentitel',
        outdoor_entity: 'Außentemperatur-Sensor (Langzeitstatistik)',
        energy_entity: 'Heizungsstrom- / Energie-Sensor (kWh oder Wh)',
        days: 'Standard-Zeitraum (Tage)',
        min_energy: 'Mindestverbrauch für Heiztag / Trendlinie',
        theme: 'Farbschema',
        energy_label: 'Bezeichnung der Energiegröße',
        show_stats: 'Kennzahlen-Leiste anzeigen',
        show_trend: 'Lineare Trendlinie anzeigen',
        exclude_today: 'Laufenden Tag ausblenden',
        invert_x: 'X-Achse umkehren (warm → kalt)',
      }[schema.name] || schema.name),
    };
  }

  setConfig(config = {}) {
    const days = Math.max(14, Math.min(1095, Math.round(Number(config.days) || DEFAULT_CONFIG.days)));
    const minEnergy = Number.isFinite(Number(config.min_energy))
      ? Math.max(0, Number(config.min_energy))
      : DEFAULT_CONFIG.min_energy;

    this._config = {
      ...DEFAULT_CONFIG,
      ...config,
      days,
      min_energy: minEnergy,
      theme: ['auto', 'light', 'dark'].includes(config.theme) ? config.theme : 'auto',
      show_stats: config.show_stats !== false,
      show_trend: config.show_trend !== false,
      exclude_today: config.exclude_today !== false,
      invert_x: config.invert_x === true,
    };

    const prevSig = this._lastQuerySig;
    this._days = days;
    this._syncControls();
    this._applyTheme();
    this._paintChrome();

    const sig = this._querySignature();
    if (sig !== prevSig) {
      this._loadData(true);
    } else {
      this._draw();
    }
  }

  set hass(hass) {
    this._hass = hass;
    const darkChanged = this._applyTheme();
    this._paintChrome();
    if (darkChanged) this._draw();
    if (this.isConnected && this._hasEntities()) {
      const stale = Date.now() - this._lastLoad > 900000;
      if (!this._data || stale || this._lastQuerySig !== this._querySignature()) {
        this._loadData();
      }
    }
  }

  getCardSize() { return this._config.show_stats ? 7 : 5; }
  getGridOptions() { return { columns: 'full', grid_columns: 'full' }; }

  connectedCallback() {
    this._lastCompact = this._isCompact();
    this._applyTheme();
    this._paintChrome();
    this._loadData(true);

    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(() => {
        const compact = this._isCompact();
        if (compact !== this._lastCompact) {
          this._lastCompact = compact;
          this._draw();
        }
      });
      this._ro.observe(this);
    }

    requestAnimationFrame(() => {
      const compact = this._isCompact();
      if (compact !== this._lastCompact) {
        this._lastCompact = compact;
        this._draw();
      }
    });

    this._timer = setInterval(() => {
      if (this._hasEntities()) this._loadData();
    }, 900000);
  }

  disconnectedCallback() {
    if (this._timer) clearInterval(this._timer);
    if (this._ro) {
      this._ro.disconnect();
      this._ro = null;
    }
  }

  // --- Hilfsfunktionen ---
  _hasEntities() {
    return Boolean(this._config.outdoor_entity && this._config.energy_entity);
  }

  _querySignature() {
    return [
      this._config.outdoor_entity,
      this._config.energy_entity,
      this._days,
      this._config.min_energy,
      this._config.exclude_today,
    ].join('|');
  }

  _isCompact() {
    const w = this.getBoundingClientRect?.().width || this.offsetWidth || 0;
    return w > 0 && w < 620;
  }

  _isDark() {
    if (this._config.theme === 'dark') return true;
    if (this._config.theme === 'light') return false;
    return Boolean(this._hass?.themes?.darkMode);
  }

  _applyTheme() {
    const dark = this._isDark();
    const changed = dark !== this._lastDark;
    this._lastDark = dark;
    this.setAttribute('data-theme', dark ? 'dark' : 'light');
    return changed;
  }

  _esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  _fmt(val, digits = 1, unit = '') {
    if (!Number.isFinite(val)) return '—';
    const str = val.toLocaleString('de-DE', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    return unit ? `${str} ${unit}` : str;
  }

  _toLocalDateKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  _moreInfo(entityId) {
    if (entityId && this._hass?.states?.[entityId]) {
      this.dispatchEvent(new CustomEvent('hass-more-info', {
        detail: { entityId },
        bubbles: true,
        composed: true,
      }));
    }
  }

  // --- Datenabruf über Home Assistant Langzeitstatistik ---
  async _loadData(force = false) {
    const r = this.shadowRoot;
    const setupBox = r.querySelector('#setup-box');
    const mainWrap = r.querySelector('#main-wrap');

    if (!this._hasEntities()) {
      if (setupBox) setupBox.hidden = false;
      if (mainWrap) mainWrap.hidden = true;
      return;
    }

    if (setupBox) setupBox.hidden = true;
    if (mainWrap) mainWrap.hidden = false;

    if (!this._hass?.callWS || this._busy) return;
    const sig = this._querySignature();
    if (!force && this._data && this._lastQuerySig === sig && Date.now() - this._lastLoad < 900000) return;

    this._busy = true;
    this._lastLoad = Date.now();
    this._lastQuerySig = sig;

    const st = r.querySelector('#status-line');
    if (st) st.textContent = `Lade Langzeitstatistik (${this._days} Tage) …`;

    try {
      const end = new Date();
      const start = new Date(end.getTime() - (this._days + 2) * 86400000);
      const atId = this._config.outdoor_entity;
      const enId = this._config.energy_entity;

      const payload = await this._hass.callWS({
        type: 'recorder/statistics_during_period',
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        statistic_ids: [atId, enId],
        period: 'day',
        types: ['mean', 'sum', 'change'],
      });

      const atRaw = payload?.[atId] || [];
      const enRaw = payload?.[enId] || [];

      const rawUnit = String(this._hass?.states?.[enId]?.attributes?.unit_of_measurement || this._config.unit || 'kWh').trim();
      const unitLow = rawUnit.toLowerCase();
      let scale = 1.0;
      let displayUnit = this._config.unit || 'kWh';
      if (unitLow === 'wh') { scale = 0.001; displayUnit = 'kWh'; }
      else if (unitLow === 'mwh') { scale = 1000.0; displayUnit = 'kWh'; }
      else if (rawUnit && this._config.unit === DEFAULT_CONFIG.unit) { displayUnit = rawUnit; }

      const tempByDay = new Map();
      for (const p of atRaw) {
        const ts = typeof p?.start === 'number' ? p.start : Date.parse(p?.start);
        const m = Number(p?.mean);
        if (Number.isFinite(ts) && Number.isFinite(m)) {
          tempByDay.set(this._toLocalDateKey(ts), m);
        }
      }

      const todayKey = this._toLocalDateKey(Date.now());
      const points = [];
      for (let i = 0; i < enRaw.length; i++) {
        const cur = enRaw[i];
        const ts = typeof cur?.start === 'number' ? cur.start : Date.parse(cur?.start);
        if (!Number.isFinite(ts)) continue;
        const key = this._toLocalDateKey(ts);
        if (this._config.exclude_today && key >= todayKey) continue;

        let energy = (cur?.change !== null && cur?.change !== undefined && Number.isFinite(Number(cur.change)))
          ? Number(cur.change)
          : NaN;

        if (!Number.isFinite(energy) && i > 0) {
          const prev = enRaw[i - 1];
          const prevTs = typeof prev?.start === 'number' ? prev.start : Date.parse(prev?.start);
          const dtH = (ts - prevTs) / 3600000;
          if (dtH >= 20 && dtH <= 28 && Number.isFinite(Number(cur?.sum)) && Number.isFinite(Number(prev?.sum))) {
            energy = Number(cur.sum) - Number(prev.sum);
          }
        }

        energy *= scale;
        const temp = tempByDay.get(key);
        if (Number.isFinite(temp) && Number.isFinite(energy) && energy >= 0) {
          points.push({
            ts,
            key,
            dateStr: new Date(ts).toLocaleDateString('de-DE'),
            temp,
            energy,
          });
        }
      }

      points.sort((a, b) => a.ts - b.ts);

      // Lineare Regression über aktive Heiztage (> min_energy)
      const active = points.filter((p) => p.energy > this._config.min_energy);
      let trend = null;
      if (active.length >= 2) {
        const n = active.length;
        const sumX = active.reduce((acc, p) => acc + p.temp, 0);
        const sumY = active.reduce((acc, p) => acc + p.energy, 0);
        const sumXY = active.reduce((acc, p) => acc + p.temp * p.energy, 0);
        const sumXX = active.reduce((acc, p) => acc + p.temp * p.temp, 0);
        const denom = n * sumXX - sumX * sumX;
        if (Math.abs(denom) > 1e-6) {
          const m = (n * sumXY - sumX * sumY) / denom;
          const b = (sumY - m * sumX) / n;
          const meanY = sumY / n;
          let ssTot = 0;
          let ssRes = 0;
          for (const p of active) {
            const pred = m * p.temp + b;
            ssTot += (p.energy - meanY) ** 2;
            ssRes += (p.energy - pred) ** 2;
          }
          const r2 = ssTot > 1e-6 ? Math.max(0, 1 - ssRes / ssTot) : NaN;
          const thresholdTemp = m < -0.05 ? -b / m : NaN;
          trend = {
            m,
            b,
            r2,
            thresholdTemp: Number.isFinite(thresholdTemp) && thresholdTemp >= 5 && thresholdTemp <= 26 ? thresholdTemp : NaN,
            minT: Math.min(...active.map((p) => p.temp)),
            maxT: Math.max(...active.map((p) => p.temp)),
          };
        }
      }

      const totalEnergy = points.reduce((acc, p) => acc + p.energy, 0);
      const avgActive = active.length ? active.reduce((acc, p) => acc + p.energy, 0) / active.length : NaN;
      const maxPoint = points.length
        ? points.reduce((best, p) => (p.energy > best.energy ? p : best), points[0])
        : null;

      this._data = {
        points,
        activeCount: active.length,
        totalEnergy,
        avgActive,
        maxPoint,
        trend,
        unit: displayUnit,
      };
      this._draw();
    } catch (err) {
      this._data = null;
      if (st) st.textContent = `Langzeitstatistik konnte nicht geladen werden (${err?.message || err})`;
      this._draw();
    } finally {
      this._busy = false;
    }
  }

  // --- Rendering ---
  _syncControls() {
    const r = this.shadowRoot;
    r.querySelectorAll('[data-days]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.days) === this._days);
    });
    const statsRow = r.querySelector('#kpi-row');
    if (statsRow) statsRow.hidden = !this._config.show_stats;
    const trendLeg = r.querySelector('#leg-trend');
    if (trendLeg) trendLeg.hidden = !this._config.show_trend;
  }

  _paintChrome() {
    const r = this.shadowRoot;
    const set = (id, txt) => { const el = r.querySelector(id); if (el) el.textContent = txt; };
    set('#card-title', this._config.title || DEFAULT_CONFIG.title);
    set('#leg-points', `${this._config.energy_label} (Tag)`);
    set('#leg-trend-txt', `Trendlinie (> ${this._fmt(this._config.min_energy, 1, this._data?.unit || this._config.unit)})`);
    set('#sub-range', `${this._days} Tage`);
  }

  _paintKpis() {
    const r = this.shadowRoot;
    const set = (id, txt) => { const el = r.querySelector(id); if (el) el.textContent = txt; };
    const d = this._data;

    if (!d || !d.points.length) {
      set('#kpi-days', '—');
      set('#kpi-days-sub', 'Keine Daten');
      set('#kpi-avg', '—');
      set('#kpi-avg-sub', '—');
      set('#kpi-max', '—');
      set('#kpi-max-sub', '—');
      set('#kpi-slope', '—');
      set('#kpi-slope-sub', '—');
      return;
    }

    const u = d.unit;
    set('#kpi-days', `${d.activeCount} / ${d.points.length}`);
    set('#kpi-days-sub', `Gesamt: ${this._fmt(d.totalEnergy, 0, u)}`);

    set('#kpi-avg', Number.isFinite(d.avgActive) ? this._fmt(d.avgActive, 1, `${u}/Tag`) : '—');
    set('#kpi-avg-sub', `Heiztage > ${this._fmt(this._config.min_energy, 1, u)}`);

    if (d.maxPoint) {
      set('#kpi-max', this._fmt(d.maxPoint.energy, 1, u));
      set('#kpi-max-sub', `${d.maxPoint.dateStr} · ${this._fmt(d.maxPoint.temp, 1, '°C')}`);
    } else {
      set('#kpi-max', '—');
      set('#kpi-max-sub', '—');
    }

    if (d.trend) {
      set('#kpi-slope', this._fmt(Math.abs(d.trend.m), 2, `${u}/K`));
      const parts = [];
      if (Number.isFinite(d.trend.thresholdTemp)) parts.push(`Heizgrenze ~${this._fmt(d.trend.thresholdTemp, 1, '°C')}`);
      if (Number.isFinite(d.trend.r2)) parts.push(`R² ${this._fmt(d.trend.r2, 2)}`);
      set('#kpi-slope-sub', parts.join(' · ') || 'Lineare Regression');
    } else {
      set('#kpi-slope', '—');
      set('#kpi-slope-sub', 'Zu wenige Heiztage');
    }
  }

  _updateLiveTip() {
    if (this._hovering) return;
    const tip = this.shadowRoot.querySelector('#chart-tip');
    if (!tip) return;
    const d = this._data;
    const lbl = this._esc(this._config.energy_label);

    if (!d || !d.points.length) {
      tip.innerHTML = `<strong>${lbl}</strong> · Keine abgeschlossenen Tageswerte im Zeitraum`;
      return;
    }

    const last = d.points[d.points.length - 1];
    const slopeTxt = d.trend ? ` · Steigung: <b>${this._fmt(Math.abs(d.trend.m), 2, `${d.unit}/K`)}</b>` : '';
    tip.innerHTML = `<strong>Letzter Tag (${last.dateStr})</strong> · Außenmittel: <b class="c-blue">${this._fmt(last.temp, 1, '°C')}</b> · ${lbl}: <b class="c-orange">${this._fmt(last.energy, 1, d.unit)}</b>${slopeTxt}`;
  }

  _draw() {
    this._syncControls();
    this._paintChrome();
    this._paintKpis();

    const svg = this.shadowRoot.querySelector('#scatter-svg');
    const st = this.shadowRoot.querySelector('#status-line');
    if (!svg) return;

    const dark = this._isDark();
    const compact = this._isCompact();
    const W = compact ? 420 : 900;
    const H = compact ? 285 : 310;
    const L = compact ? 44 : 56;
    const R = compact ? 16 : 24;
    const T = compact ? 22 : 24;
    const B = compact ? 40 : 40;
    const plotW = W - L - R;
    const plotH = H - T - B;
    const fs = compact ? 12 : 11;
    const fsSmall = compact ? 10.5 : 10;

    const colGrid = dark ? '#2a3746' : '#e4ebf2';
    const colZero = dark ? '#4d6a87' : '#9eb7cc';
    const colMuted = dark ? '#90a6bc' : '#607487';
    const colText = dark ? '#e6eef6' : '#102844';
    const colDotFill = dark ? '#ffb74d' : '#f5a623';
    const colDotStroke = dark ? '#ff8a50' : '#d95016';
    const colLastFill = dark ? '#4ea1ff' : '#0869d6';
    const colLastStroke = dark ? '#0f1722' : '#ffffff';
    const colTrend = dark ? '#ff7043' : '#d95016';
    const colCross = dark ? '#7e97b0' : '#526f8e';

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    const d = this._data;
    if (!d || !d.points.length) {
      svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${colMuted}" font-size="${fs + 1}">Keine Langzeitstatistik-Daten im Zeitraum</text>`;
      if (st && !this._busy) {
        st.textContent = `Prüfe, ob ${this._config.energy_entity} & ${this._config.outdoor_entity} Langzeitstatistiken (state_class) erfassen.`;
      }
      this._updateLiveTip();
      return;
    }

    const pts = d.points;
    let minT = Math.min(...pts.map((p) => p.temp));
    let maxT = Math.max(...pts.map((p) => p.temp));
    if (maxT - minT < 4) { minT -= 2; maxT += 2; }
    const xStep = (maxT - minT) > 18 ? 5 : 2;
    minT = Math.floor((minT - 1) / xStep) * xStep;
    maxT = Math.ceil((maxT + 1) / xStep) * xStep;

    const rawMaxE = Math.max(5, ...pts.map((p) => p.energy));
    const niceSteps = [1, 2, 5, 10, 15, 20, 25, 50, 100];
    const targetStep = rawMaxE / 4;
    const yStep = niceSteps.find((s) => s >= targetStep) || Math.ceil(targetStep / 10) * 10;
    const maxE = Math.ceil((rawMaxE * 1.08) / yStep) * yStep;

    const inv = this._config.invert_x;
    const x = (t) => inv
      ? L + ((maxT - t) / (maxT - minT || 1)) * plotW
      : L + ((t - minT) / (maxT - minT || 1)) * plotW;
    const y = (e) => (H - B) - (e / (maxE || 1)) * plotH;

    let grid = '';
    for (let t = minT; t <= maxT; t += xStep) {
      const xx = x(t).toFixed(1);
      const isZero = t === 0;
      grid += `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${H - B}" stroke="${isZero ? colZero : colGrid}" stroke-width="${isZero ? '1.3' : '1'}"/>
               <text x="${xx}" y="${H - B + 17}" text-anchor="middle" fill="${isZero ? colText : colMuted}" font-size="${fs}" font-weight="${isZero ? '700' : '400'}">${t}°</text>`;
    }

    for (let e = 0; e <= maxE; e += yStep) {
      const yy = y(e).toFixed(1);
      grid += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${colGrid}" stroke-width="1"/>
               <text x="${L - 6}" y="${(y(e) + 4).toFixed(1)}" text-anchor="end" fill="${colMuted}" font-size="${fs}">${e}</text>`;
    }

    let trendSvg = '';
    if (this._config.show_trend && d.trend) {
      const { m, b, minT: tMin, maxT: tMax } = d.trend;
      let x1T = tMin;
      let x2T = tMax;
      let y1E = m * x1T + b;
      let y2E = m * x2T + b;
      if (y2E < 0 && m < -1e-6) { x2T = Math.min(maxT, -b / m); y2E = 0; }
      if (y1E < 0 && m > 1e-6) { x1T = Math.max(minT, -b / m); y1E = 0; }
      y1E = Math.max(0, Math.min(maxE, y1E));
      y2E = Math.max(0, Math.min(maxE, y2E));
      trendSvg = `<line x1="${x(x1T).toFixed(1)}" y1="${y(y1E).toFixed(1)}" x2="${x(x2T).toFixed(1)}" y2="${y(y2E).toFixed(1)}" stroke="${colTrend}" stroke-width="${compact ? 2.2 : 2}" stroke-dasharray="6 4" stroke-linecap="round"/>`;
    }

    const rDot = compact ? 4.3 : 4.6;
    const latestTs = pts[pts.length - 1].ts;
    const dotsSvg = pts.map((p) => {
      const isLast = p.ts === latestTs;
      const fill = isLast ? colLastFill : colDotFill;
      const stroke = isLast ? colLastStroke : colDotStroke;
      const r = isLast ? rDot + 1.2 : rDot;
      const op = isLast ? '1' : '0.78';
      return `<circle cx="${x(p.temp).toFixed(1)}" cy="${y(p.energy).toFixed(1)}" r="${r}" fill="${fill}" fill-opacity="${op}" stroke="${stroke}" stroke-width="${isLast ? 1.9 : 1}"/>`;
    }).join('');

    svg.innerHTML = `
      <text x="${L}" y="14" fill="${colMuted}" font-size="${fsSmall}">${this._esc(d.unit)} / Tag</text>
      ${grid}
      ${trendSvg}
      ${dotsSvg}
      <text x="${W / 2}" y="${H - 4}" text-anchor="middle" fill="${colMuted}" font-size="${fsSmall}">Mittlere Außentemperatur des Tages (°C)</text>
      <line id="sc-hx" x1="0" y1="${T}" x2="0" y2="${H - B}" stroke="${colCross}" stroke-dasharray="3 3" visibility="hidden"/>
      <line id="sc-hy" x1="${L}" y1="0" x2="${W - R}" y2="0" stroke="${colCross}" stroke-dasharray="3 3" visibility="hidden"/>
      <circle id="sc-hd" r="${rDot + 2.6}" fill="none" stroke="${colText}" stroke-width="2" visibility="hidden"/>`;

    this._meta = { pts, trend: d.trend, unit: d.unit, W, H, x, y };
    if (st) {
      st.textContent = `${pts.length} Tage · letzter Tag (blau): ${pts[pts.length - 1].dateStr} · Zeitraum: ${pts[0].dateStr} – ${pts[pts.length - 1].dateStr}`;
    }
    this._updateLiveTip();
  }

  _handleHover(clientX, clientY) {
    if (!this._meta) return;
    this._hovering = true;
    const svg = this.shadowRoot.querySelector('#scatter-svg');
    const tip = this.shadowRoot.querySelector('#chart-tip');
    if (!svg || !tip) return;

    const rect = svg.getBoundingClientRect();
    const { pts, trend, unit, W, H, x, y } = this._meta;
    const mx = ((clientX - rect.left) / rect.width) * W;
    const my = ((clientY - rect.top) / rect.height) * H;

    let best = pts[0];
    let bestD = Infinity;
    for (const p of pts) {
      const dist = Math.hypot(x(p.temp) - mx, y(p.energy) - my);
      if (dist < bestD) { best = p; bestD = dist; }
    }
    if (!best) return;

    const px = x(best.temp);
    const py = y(best.energy);
    const hx = svg.querySelector('#sc-hx');
    const hy = svg.querySelector('#sc-hy');
    const hd = svg.querySelector('#sc-hd');
    if (hx) { hx.setAttribute('x1', px); hx.setAttribute('x2', px); hx.setAttribute('visibility', 'visible'); }
    if (hy) { hy.setAttribute('y1', py); hy.setAttribute('y2', py); hy.setAttribute('visibility', 'visible'); }
    if (hd) { hd.setAttribute('cx', px); hd.setAttribute('cy', py); hd.setAttribute('visibility', 'visible'); }

    let trendStr = '';
    if (this._config.show_trend && trend) {
      const expected = Math.max(0, trend.m * best.temp + trend.b);
      const diff = best.energy - expected;
      trendStr = ` · Trend: ${this._fmt(expected, 1, unit)} (${diff >= 0 ? '+' : ''}${this._fmt(diff, 1)})`;
    }
    const lbl = this._esc(this._config.energy_label);
    tip.innerHTML = `<strong>${best.dateStr}</strong> · Außenmittel: <b class="c-blue">${this._fmt(best.temp, 1, '°C')}</b> · ${lbl}: <b class="c-orange">${this._fmt(best.energy, 1, unit)}</b>${trendStr}`;
  }

  _hideHover() {
    this._hovering = false;
    const svg = this.shadowRoot.querySelector('#scatter-svg');
    if (svg) ['#sc-hx', '#sc-hy', '#sc-hd'].forEach((id) => svg.querySelector(id)?.setAttribute('visibility', 'hidden'));
    this._updateLiveTip();
  }

  _setDays(days) {
    const d = Math.max(14, Math.min(1095, Math.round(Number(days) || 180)));
    this._days = d;
    this._syncControls();
    this._paintChrome();
    this._loadData(true);
  }

  // --- UI-Aufbau ---
  _build() {
    const rangeBtns = DAY_PRESETS.map((d) => `<button class="range-btn" data-days="${d}">${d}T</button>`).join('');

    this.shadowRoot.innerHTML = `<style>
      :host{
        display:block;width:100%;max-width:none;box-sizing:border-box;container-type:inline-size;
        font-family:var(--paper-font-body1_-_font-family,Arial,sans-serif);
        --bg:#ffffff;--box-bg:#f8fbfd;--tile-bg:#f4f7fa;--line:#dce5ed;
        --text:#102844;--muted:#526f8e;--accent:#0869d6;--orange:#d95016;
        --tip-bg:#edf7fd;--tip-line:#b5cde2;--btn-bg:#f0f4f8;--btn-act-bg:#edf7fd;--btn-act-line:#9bc4e8;
        color:var(--text);
      }
      :host([data-theme="dark"]){
        --bg:var(--ha-card-background,#161d26);--box-bg:#1c2531;--tile-bg:#1f2a37;--line:#2b3847;
        --text:#e6eef6;--muted:#93a8be;--accent:#4ea1ff;--orange:#ff8a50;
        --tip-bg:#1b2c3d;--tip-line:#2e4a66;--btn-bg:#222e3c;--btn-act-bg:#1b3148;--btn-act-line:#3b6b9c;
      }
      *{box-sizing:border-box}
      ha-card{
        display:block;padding:15px 15px 10px;border:1px solid var(--line);border-radius:16px;
        background:var(--bg);color:var(--text);box-shadow:var(--ha-card-box-shadow,none);
      }
      button{font:inherit;color:inherit;cursor:pointer;border:0;background:none}
      [hidden]{display:none!important}

      .head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
      .title-col{display:flex;flex-direction:column;gap:2px}
      .title{margin:0;font-size:17px;font-weight:750;color:var(--text)}
      .sub{font-size:12px;color:var(--muted)}
      .range-bar{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}
      .range-btn{
        padding:5px 10px;border-radius:8px;font-size:12px;font-weight:600;
        color:var(--muted);background:var(--btn-bg);border:1px solid transparent;transition:border-color .15s;
      }
      .range-btn.active{background:var(--btn-act-bg);color:var(--accent);border-color:var(--btn-act-line)}
      .range-btn:hover{border-color:var(--btn-act-line)}

      .kpi-row{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px}
      .kpi{
        display:flex;flex-direction:column;justify-content:flex-start;align-items:flex-start;
        border:1px solid var(--line);border-radius:11px;padding:10px 12px;background:var(--tile-bg);
        text-align:left;width:100%;transition:border-color .15s;
      }
      .kpi.click{cursor:pointer}
      .kpi.click:hover{border-color:var(--accent)}
      .kpi small{display:block;font-size:12px;font-weight:500;color:var(--muted);margin-bottom:4px;line-height:1.2}
      .kpi strong{display:block;font-size:16.5px;line-height:21px;font-weight:750;font-variant-numeric:tabular-nums;color:var(--text)}
      .kpi .ksub{display:block;font-size:11px;line-height:1.3;color:var(--muted);margin-top:3px}

      .chart-box{border:1px solid var(--line);border-radius:13px;padding:12px 13px;background:var(--box-bg)}
      .legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-bottom:8px;align-items:center}
      .legend span{display:inline-flex;align-items:center;gap:6px}
      .dot-l{display:inline-block;width:9px;height:9px;border-radius:50%}
      .dash-l{display:inline-block;width:16px;height:0;border-top:2px dashed var(--orange)}
      .tip{
        font-size:12.5px;color:var(--text);background:var(--tip-bg);border:1px solid var(--tip-line);
        border-radius:8px;padding:6px 11px;display:inline-block;line-height:1.4;margin-bottom:8px;
      }
      .c-blue{color:var(--accent)}
      .c-orange{color:var(--orange)}
      svg{width:100%;height:auto;display:block;touch-action:pan-y}
      .status{font-size:11.5px;color:var(--muted);margin-top:6px}

      .setup{
        border:1px dashed var(--line);border-radius:12px;padding:16px;background:var(--tile-bg);
        font-size:13px;line-height:1.5;color:var(--muted);
      }
      .setup strong{display:block;color:var(--text);font-size:14px;margin-bottom:4px}
      .setup code{background:var(--bg);padding:2px 6px;border-radius:5px;border:1px solid var(--line);color:var(--text);font-size:12px}

      .footer{display:flex;justify-content:flex-end;margin-top:8px}
      .ver{font-size:11px;color:var(--muted);opacity:.78;font-variant-numeric:tabular-nums}

      @container (max-width: 620px){
        ha-card{padding:11px 11px 8px}
        .kpi-row{grid-template-columns:repeat(2,1fr)}
        .chart-box{padding:10px}
        .tip{font-size:12px;width:100%}
      }
    </style>

    <ha-card>
      <div class="head">
        <div class="title-col">
          <h2 class="title" id="card-title">Heizungsstrom vs. Außentemperatur</h2>
          <span class="sub">Heizlast-Signatur · <span id="sub-range">180 Tage</span></span>
        </div>
        <div class="range-bar">${rangeBtns}</div>
      </div>

      <div class="setup" id="setup-box" hidden>
        <strong>Sensoren noch nicht konfiguriert</strong>
        Bitte im Karten-Editor <code>outdoor_entity</code> (Außentemperatur) und <code>energy_entity</code> (Heizungsstrom in kWh/Wh) auswählen. Beide Sensoren benötigen Home Assistant Langzeitstatistiken.
      </div>

      <div id="main-wrap">
        <div class="kpi-row" id="kpi-row">
          <button class="kpi click" id="btn-kpi-en">
            <small>Heiztage</small>
            <strong id="kpi-days">—</strong>
            <span class="ksub" id="kpi-days-sub">—</span>
          </button>
          <div class="kpi">
            <small>Ø pro Heiztag</small>
            <strong id="kpi-avg" class="c-orange">—</strong>
            <span class="ksub" id="kpi-avg-sub">—</span>
          </div>
          <button class="kpi click" id="btn-kpi-at">
            <small>Spitzentag</small>
            <strong id="kpi-max">—</strong>
            <span class="ksub" id="kpi-max-sub">—</span>
          </button>
          <div class="kpi">
            <small>Steigung (Trend)</small>
            <strong id="kpi-slope" class="c-blue">—</strong>
            <span class="ksub" id="kpi-slope-sub">—</span>
          </div>
        </div>

        <div class="chart-box">
          <div class="legend">
            <span><i class="dot-l" style="background:#f5a623;border:1px solid #d95016"></i><em id="leg-points" style="font-style:normal">Heizstrom (Tag)</em></span>
            <span><i class="dot-l" style="background:var(--accent)"></i>Letzter abgeschlossener Tag</span>
            <span id="leg-trend"><i class="dash-l"></i><em id="leg-trend-txt" style="font-style:normal">Trendlinie</em></span>
          </div>
          <div class="tip" id="chart-tip"><strong>Heizungsstrom</strong> · Langzeitstatistik wird geladen …</div>
          <svg id="scatter-svg" viewBox="0 0 900 310"></svg>
          <div class="status" id="status-line">Langzeitstatistik wird geladen …</div>
        </div>
      </div>

      <div class="footer">
        <span class="ver">v${WPHeizstromCard.version}</span>
      </div>
    </ha-card>`;

    this._bindEvents();
  }

  _bindEvents() {
    const r = this.shadowRoot;
    r.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-days]');
      if (btn) {
        this._setDays(btn.dataset.days);
        return;
      }
      if (ev.target.closest('#btn-kpi-en')) {
        this._moreInfo(this._config.energy_entity);
        return;
      }
      if (ev.target.closest('#btn-kpi-at')) {
        this._moreInfo(this._config.outdoor_entity);
      }
    });

    const svg = r.querySelector('#scatter-svg');
    if (svg) {
      svg.addEventListener('mousemove', (e) => this._handleHover(e.clientX, e.clientY));
      svg.addEventListener('touchmove', (e) => {
        if (e.touches[0]) this._handleHover(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });
      svg.addEventListener('mouseleave', () => this._hideHover());
      svg.addEventListener('touchend', () => this._hideHover());
    }
  }
}

if (!customElements.get('wp-heizstrom-card')) {
  customElements.define('wp-heizstrom-card', WPHeizstromCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === 'wp-heizstrom-card')) {
  window.customCards.push({
    type: 'wp-heizstrom-card',
    name: 'WP Heizstrom vs. Außentemperatur',
    description: 'Streudiagramm mit Trendlinie & Heizgrenze direkt aus der Home Assistant Langzeitstatistik',
    preview: true,
    documentationURL: 'https://github.com/Allgaeuer-Bua/wp-heizstrom-card',
  });
}

export { WPHeizstromCard };
