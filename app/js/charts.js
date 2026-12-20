// Small dependency-free SVG charts with a tap/hover tooltip.
// Colours come from CSS variables (--series-1.. --series-4), validated categorical slots.

import { fromISO, shortDate } from './dates.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function niceMax(v) {
  if (v <= 5) return 5;
  const mag = 10 ** Math.floor(Math.log10(v));
  const n = v / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * mag;
}

/**
 * Render a line chart into `el`.
 * series: [{name, points:[{date:'YYYY-MM-DD', value:number}]}]
 */
export function lineChart(el, series, { unit = '', height = 220 } = {}) {
  const all = series.flatMap((s) => s.points);
  if (!all.length) { el.innerHTML = '<p class="muted chart-empty">No data in this range yet.</p>'; return; }
  const width = Math.max(300, el.clientWidth || 340);
  const pad = { l: 34, r: 12, t: 12, b: 26 };
  const times = all.map((p) => fromISO(p.date).getTime());
  let t0 = Math.min(...times); let t1 = Math.max(...times);
  if (t0 === t1) { t0 -= 86400000 * 3; t1 += 86400000 * 3; }
  const yMax = niceMax(Math.max(...all.map((p) => p.value)) * 1.1);
  const x = (d) => pad.l + ((fromISO(d).getTime() - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const y = (v) => pad.t + (1 - v / yMax) * (height - pad.t - pad.b);

  const ticks = [0, yMax / 2, yMax];
  let svg = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="Line chart">`;
  for (const t of ticks) {
    svg += `<line x1="${pad.l}" x2="${width - pad.r}" y1="${y(t)}" y2="${y(t)}" class="grid"/>`;
    svg += `<text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end" class="tick">${Math.round(t)}</text>`;
  }
  const firstDate = all.reduce((a, p) => (p.date < a ? p.date : a), all[0].date);
  const lastDate = all.reduce((a, p) => (p.date > a ? p.date : a), all[0].date);
  svg += `<text x="${pad.l}" y="${height - 6}" class="tick">${shortDate(firstDate)}</text>`;
  if (lastDate !== firstDate) svg += `<text x="${width - pad.r}" y="${height - 6}" text-anchor="end" class="tick">${shortDate(lastDate)}</text>`;
  series.forEach((s, i) => {
    const pts = s.points.map((p) => `${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`);
    if (pts.length > 1) svg += `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--series-${i + 1})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    for (const p of s.points) svg += `<circle cx="${x(p.date).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="4" fill="var(--series-${i + 1})" stroke="var(--surface)" stroke-width="2"/>`;
  });
  svg += `<line class="crosshair" x1="0" x2="0" y1="${pad.t}" y2="${height - pad.b}" visibility="hidden"/>`;
  svg += `<rect class="hit" x="${pad.l}" y="0" width="${width - pad.l - pad.r}" height="${height}" fill="transparent"/>`;
  svg += '</svg>';

  const legend = series.length > 1
    ? `<div class="legend">${series.map((s, i) => `<span><i style="background:var(--series-${i + 1})"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  el.innerHTML = `<div class="chart">${legend}${svg}<div class="tooltip" hidden></div></div>`;

  // Tooltip: nearest date to the pointer, listing every series' value on that date.
  const dates = [...new Set(all.map((p) => p.date))].sort();
  const root = el.querySelector('.chart');
  const svgEl = root.querySelector('svg');
  const tip = root.querySelector('.tooltip');
  const cross = root.querySelector('.crosshair');
  const show = (evt) => {
    const rect = svgEl.getBoundingClientRect();
    const px = ((evt.clientX - rect.left) / rect.width) * width;
    let best = dates[0];
    for (const d of dates) if (Math.abs(x(d) - px) < Math.abs(x(best) - px)) best = d;
    const rows = series.map((s, i) => {
      const p = s.points.find((q) => q.date === best);
      return p ? `<div><i style="background:var(--series-${i + 1})"></i>${esc(s.name)}: <b>${p.value}${unit}</b></div>` : '';
    }).join('');
    tip.innerHTML = `<div class="tip-date">${shortDate(best)}</div>${rows}`;
    tip.hidden = false;
    const cx = x(best);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    const left = (cx / width) * rect.width;
    tip.style.left = `${Math.min(Math.max(left, 60), rect.width - 60)}px`;
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  svgEl.addEventListener('pointermove', show);
  svgEl.addEventListener('pointerdown', show);
  svgEl.addEventListener('pointerleave', hide);
}

/** Bar chart of weekly counts. data: [{label, value, title}] */
export function barChart(el, data, { height = 140, max = null } = {}) {
  const width = Math.max(300, el.clientWidth || 340);
  const pad = { l: 22, r: 6, t: 10, b: 22 };
  const yMax = max || Math.max(3, ...data.map((d) => d.value));
  const bw = (width - pad.l - pad.r) / data.length;
  const y = (v) => pad.t + (1 - v / yMax) * (height - pad.t - pad.b);
  let svg = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="Bar chart">`;
  for (const t of [0, yMax]) {
    svg += `<line x1="${pad.l}" x2="${width - pad.r}" y1="${y(t)}" y2="${y(t)}" class="grid"/>`;
    svg += `<text x="${pad.l - 5}" y="${y(t) + 4}" text-anchor="end" class="tick">${t}</text>`;
  }
  data.forEach((d, i) => {
    const bx = pad.l + i * bw + 2;
    const w = Math.max(2, bw - 4);
    const top = y(d.value);
    const h = height - pad.b - top;
    if (d.value > 0) svg += `<path d="M${bx},${height - pad.b} v${-(h - 4)} q0,-4 4,-4 h${w - 8} q4,0 4,4 v${h - 4} z" fill="var(--series-1)"><title>${esc(d.title)}</title></path>`;
    svg += `<rect x="${bx}" y="0" width="${w}" height="${height}" fill="transparent" data-i="${i}" class="bar-hit"/>`;
    if ((data.length - 1 - i) % 4 === 0 || data.length <= 6) svg += `<text x="${bx + w / 2}" y="${height - 6}" text-anchor="middle" class="tick">${esc(d.label)}</text>`;
  });
  svg += '</svg>';
  el.innerHTML = `<div class="chart">${svg}<div class="tooltip" hidden></div></div>`;
  const tip = el.querySelector('.tooltip');
  const svgEl = el.querySelector('svg');
  el.querySelectorAll('.bar-hit').forEach((r) => {
    const showTip = () => {
      const d = data[Number(r.dataset.i)];
      tip.textContent = d.title;
      tip.hidden = false;
      const rect = svgEl.getBoundingClientRect();
      const cx = (pad.l + (Number(r.dataset.i) + 0.5) * bw) / width * rect.width;
      tip.style.left = `${Math.min(Math.max(cx, 70), rect.width - 70)}px`;
    };
    r.addEventListener('pointerenter', showTip);
    r.addEventListener('pointerdown', showTip);
    r.addEventListener('pointerleave', () => { tip.hidden = true; });
  });
}
