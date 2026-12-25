/**
 * Charts of the app: account line, columns per month and plan against actual. Each returns finished SVG as text, drawn
 * for the screen width, so nothing has to be calculated after inserting it. Plus the finger that selects a day or month
 * on a chart. Colours and their meaning are in app.css.
 */
import { addM, CUR, dParse, monthName, monthsBetween, MONTH_SHORT } from '../core/dates.js';
import { e0 } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { freeAt } from '../model/timeline.js';
import { rerender } from '../router.js';
import { draft } from './sheet.js';

/** A chart reaches to the edge of the column (.chart in app.css), the same width on the page and in a sheet */
export const chartWidth = () => Math.min(480, document.documentElement.clientWidth);
/** SVG element as text; numbers are rounded to one decimal, null attributes left out, the text content is escaped */
export const svgE = (tag, attributes, text) =>
  `<${tag} ${Object.entries(attributes)
    .filter(([, v]) => v != null)
    .map(([name, v]) => `${name}="${typeof v === 'number' ? Math.round(v * 10) / 10 : v}"`)
    .join(' ')}>${text == null ? '' : esc(text)}</${tag}>`;
const pencil = document.createElement('canvas').getContext('2d');
/** Width in pixels of a chart label: 13 px, or 15 px semi-bold */
export const textWidth = (text, isBold) => {
  pencil.font = `${isBold ? '600 15px' : '500 13px'} Geist, sans-serif`;
  return pencil.measureText(text).width;
};
/** Labels are measured: if the font isn’t loaded at the first draw, redraw once */
if (!document.fonts.check('500 13px Geist'))
  document.fonts
    .load('500 13px Geist')
    .then(() => {
      if (state && state.route && !draft && !document.body.classList.contains('wizard')) rerender();
    })
    .catch(() => {});
/**
 * Frame around an SVG body. options.finger: name of the selection if something in the chart can be selected (see
 * `finger`), otherwise options.aria describes the chart
 */
export function chartFrame(height, body, options = {}) {
  const width = chartWidth();
  const { finger: fingerName, aria } = options;
  return `<div class="chart"><svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ${fingerName ? 'aria-hidden="true"' : `role="img" aria-label="${esc(aria || '')}"`}>${body}</svg>${fingerName ? `<div class="finger" tabindex="0" role="slider" aria-label="${esc(fingerName)}"></div>` : ''}</div>`;
}
/**
 * Label in a chart. Options: a anchor (start, middle, end), g font size, w weight, f name of the colour variable.
 * Set as a style so that the general rule for .chart text does not win.
 */
export const svgText = (x, y, text, options = {}) => {
  const { a: anchor, g: size = 13, w: weight = 500, f: colour = 'ink2' } = options;
  const style = `font-size:${size}px;font-weight:${weight};fill:var(--${colour})`;
  return svgE('text', { x, y, 'text-anchor': anchor, style }, text);
};
/**
 * Path of a step line through [[x, y], …]: every jump with rounded corners (radius), changes under 5 px as a smooth
 * slope
 */
export function stepPath(points, radius = 5) {
  const fmt = v => v.toFixed(1);
  let [previousX, previousY] = points[0];
  let path = `M${fmt(previousX)} ${fmt(previousY)}`;
  points.slice(1).forEach(([x, y]) => {
    const dy = y - previousY;
    if (Math.abs(dy) < 5) path += `L${fmt(x)} ${fmt(y)}`;
    else {
      const r = Math.min(radius, (x - previousX) / 2, Math.abs(dy) / 2);
      const s = Math.sign(dy);
      path += `L${fmt(x - r)} ${fmt(previousY)}Q${fmt(x)} ${fmt(previousY)} ${fmt(x)} ${fmt(previousY + s * r)}V${fmt(y - s * r)}Q${fmt(x)} ${fmt(y)} ${fmt(x + r)} ${fmt(y)}`;
    }
    previousX = x;
    previousY = y;
  });
  return path;
}

/* ---------- Account line ---------- */

/** Geometry of the account line drawn last, for the crosshair at the selected day */
export let drawnLine = null;
export const setAccountChart = value => (drawnLine = value);
/** Makes the ids of gradients and clip paths unique */
let clipCount = 0;
/** 14 px semi-bold, measured via the 15 px one */
const textWidth14 = text => (textWidth(text, 1) * 14) / 15;

/**
 * Room for labels: they are measured and never placed on top of each other or of a marked point; they give way, else
 * they are left out. `lineHits(left, right, top, bottom)` says how much of the curve runs through such a box.
 */
function labelLayout(width, baseline, lineHits) {
  /** Occupied boxes [left, right, top, bottom] */
  const boxes = [];
  const isTaken = (left, right, top, bottom) =>
    boxes.some(box => left < box[1] + 4 && right > box[0] - 4 && top < box[3] + 2 && bottom > box[2] - 2);
  const occupy = (x, y, r) => boxes.push([x - r, x + r, y - r, y + r]);
  /**
   * The label at the first free of the positions [[left, baseline]]. If the curve disturbs all of them, it is left out,
   * or with isRequired placed where the curve disturbs least.
   */
  const place = (text, positions, options, isRequired = false) => {
    const textSpan = textWidth(text, options.g >= 15);
    let best = null;
    for (const [wantedLeft, y] of positions) {
      const left = Math.min(width - 3 - textSpan, Math.max(3, wantedLeft));
      const box = [left, left + textSpan, y - (options.g || 13) * 0.85, y + 3];
      if (box[2] < 0 || box[3] > baseline - 1 || isTaken(...box)) continue;
      const hits = lineHits(...box);
      if (!best || hits < best.hits) best = { left, y, box, hits };
      if (!hits) break;
    }
    if (!best || (best.hits && !isRequired)) return '';
    boxes.push(best.box);
    return svgText(best.left, best.y, text, options).replace('<text ', '<text class="z" ');
  };
  return { boxes, isTaken, occupy, place };
}
/** Planned purchases as flags on top; flags that would get in each other’s way become one */
function purchaseFlags(marks, width, x, yAt, labels) {
  const groups = marks
    .map(mark => ({ i: mark.i, a: mark.a, name: mark.name, pieces: [mark] }))
    .sort((p, q) => p.i - q.i);
  const flagOf = group => {
    let name = group.pieces.length > 1 ? `${group.pieces.length} purchases` : group.name;
    let text = `${name} ${e0(group.a)}`;
    while (textWidth14(text) > width - 52 && name.length > 4) {
      name = `${name.slice(0, -2)}…`;
      text = `${name} ${e0(group.a)}`;
      name = name.slice(0, -1);
    }
    const flagWidth = textWidth14(text) + 28;
    const pole = x(group.i);
    const left = Math.max(Math.min(8, pole - 4), Math.min(width - 8 - flagWidth, pole - flagWidth + 24));
    return { text, flagWidth, pole, left: Math.min(left, pole - 4) < 4 ? 4 : left };
  };
  for (let j = 1; j < groups.length; j++) {
    const before = flagOf(groups[j - 1]);
    const flag = flagOf(groups[j]);
    const beforeEnd = before.left + before.flagWidth + 8;
    if (flag.left < beforeEnd || flag.pole < beforeEnd) {
      const group = groups[j - 1];
      group.a += groups[j].a;
      group.pieces = group.pieces.concat(groups[j].pieces);
      groups.splice(j, 1);
      j = Math.max(0, j - 2);
    }
  }
  let flags = '';
  groups.forEach(group => {
    const { text, flagWidth, pole, left } = flagOf(group);
    const y = yAt(group.i);
    labels.boxes.push([left, left + flagWidth, 8, 38]);
    flags +=
      svgE('path', {
        d: `M${pole.toFixed(1)} 38V${y.toFixed(1)}`,
        stroke: 'var(--ink)',
        'stroke-width': 1.6,
        class: 'mast',
      }) +
      svgE('rect', { x: left, y: 8, width: flagWidth, height: 30, rx: 15, fill: 'var(--ink)' }) +
      svgText(left + flagWidth / 2, 28, text, { a: 'middle', g: 14, w: 600, f: 'bg' });
    group.pieces.forEach(mark => {
      flags += svgE('circle', {
        cx: x(mark.i),
        cy: yAt(mark.i),
        r: 6,
        fill: 'var(--ink)',
        stroke: 'var(--bg)',
        'stroke-width': 2.2,
      });
      labels.occupy(x(mark.i), yAt(mark.i), 6);
    });
    labels.boxes.push([pole - 1, pole + 1, 38, y]);
  });
  return flags;
}
/** Time axis: for up to 60 days the Mondays, then month names, for long spans the initial letter of each month */
function timeAxis(days, monthIndex, from, to, x, baseline) {
  const width = chartWidth();
  const span = Math.max(1, to - from);
  let takenUpTo = -9;
  let axis = '';
  const tickMark = i => svgE('path', { d: `M${x(i).toFixed(1)} ${baseline}v5`, stroke: 'var(--line)' });
  /** Centred label, left out if it would stick out or touch the one before */
  const label = (centre, text) => {
    const textSpan = textWidth(text);
    const left = centre - textSpan / 2;
    const right = centre + textSpan / 2;
    if (left < 2 || right > width - 2 || left < takenUpTo + 6) return;
    takenUpTo = right;
    // data-x and data-b: the crosshair hides labels under its date
    axis += svgText(centre, baseline + 20, text, { a: 'middle' }).replace(
      '<text ',
      `<text data-x="${left.toFixed(1)}" data-b="${textSpan.toFixed(1)}" `,
    );
  };
  if (span <= 60) {
    let mondays = 0;
    for (let i = from; i <= to; i++) {
      const day = days[i];
      if (dParse(day).getDay() !== 1) continue;
      const date = +day.slice(8, 10);
      axis += tickMark(i);
      // The month on the second Monday and on the first one of a month
      const month = mondays === 1 || date < 8 ? `\u00a0${MONTH_SHORT[+day.slice(5, 7) - 1]}` : '';
      label(x(i), `${date}${month}`);
      mondays++;
    }
    return axis;
  }
  const starts = [from];
  for (let i = from + 1; i <= to; i++) if (days[i].endsWith('-01')) starts.push(i);
  starts.forEach((i, n) => {
    const end = starts[n + 1] ?? to + 1;
    const k = days[i].slice(0, 7);
    if (span > 200) {
      if (end - i > 15) {
        const middleOfMonth = monthIndex.get(`${k}-14`) >= from ? monthIndex.get(`${k}-14`) : i;
        label(x(Math.min(to, middleOfMonth)), MONTH_SHORT[+k.slice(5) - 1][0]);
      }
      return;
    }
    if (n) axis += tickMark(i);
    if (x(Math.min(to, end)) - x(i) > textWidth(monthName(k)) + 8)
      label((x(i) + x(Math.min(to, end))) / 2, monthName(k));
  });
  return axis;
}
/**
 * The account balance day by day as steps: grey has been, blue is still to come, coral is below zero.
 * - L: the timeline; a and b: first and last day shown (indexes into it); L.h is today
 * - purchaseMarks: planned purchases {i day, a amount, name} as flags
 * - ending: high and low are searched up to this day; rings: whether to mark them at all
 * - year: instead of the line with high and low, the areas reserve and “free”, the balance only as a thin line
 * Returns the SVG body and remembers its geometry in drawnLine.
 */
export function balanceLine({
  L: timeline,
  a: from,
  b: to,
  height,
  ending = to,
  purchaseMarks = [],
  year = false,
  rings = true,
}) {
  const width = chartWidth();
  const span = Math.max(1, to - from);
  const reserve = Math.max(0, state.reserve);
  const today = Math.max(from, timeline.today);
  // Without a past, the point for today needs space on the left
  const left = year ? 20 : from >= timeline.today ? 14 : 0;
  const balanceAt = i => (Number.isFinite(timeline.balances[i]) ? timeline.balances[i] : 0);
  let highest = 1;
  let lowest = 0;
  for (let i = from; i <= to; i++) {
    highest = Math.max(highest, balanceAt(i));
    lowest = Math.min(lowest, balanceAt(i));
  }
  // A reserve far above everything would squash the line to the floor: then its mark is left out
  if (reserve <= highest * 2) highest = Math.max(highest, reserve);
  const baseline = height - 34;
  const top = purchaseMarks.length ? 66 : 42;
  const bottom = lowest < 0 ? baseline - 26 : baseline;
  const x = i => left + ((i - from) / span) * (width - left);
  const y = v => bottom - ((v - lowest) / (highest - lowest)) * (bottom - top);
  const yAt = i => y(balanceAt(i));
  const zeroY = y(0);
  const reserveY = y(reserve);
  const hasReserveMark = reserve > 0 && reserve <= highest;
  const points = (first, last) => {
    const out = [];
    for (let i = first; i <= last; i++) out.push([x(i), yAt(i)]);
    return out;
  };
  const fmt = v => v.toFixed(1);
  const aheadPath = stepPath(points(today, to), year ? 0 : 5);
  const pastPath = today > from ? stepPath(points(from, today), 5) : '';
  const id = ++clipCount;
  const linePath = (d, stroke, strokeWidth, extra = {}) =>
    svgE('path', { d, fill: 'none', stroke, 'stroke-width': strokeWidth, 'stroke-linejoin': 'round', ...extra });
  let out = `<defs><linearGradient id="kg${id}" x1="0" y1="${top}" x2="0" y2="${baseline}" gradientUnits="userSpaceOnUse"><stop offset="0" style="stop-color:var(--curve);stop-opacity:.2"/><stop offset="1" style="stop-color:var(--curve);stop-opacity:.015"/></linearGradient><clipPath id="ko${id}"><rect x="0" y="-20" width="${width}" height="${fmt(zeroY + 20)}"/></clipPath><clipPath id="ku${id}"><rect x="0" y="${fmt(zeroY)}" width="${width}" height="${height}"/></clipPath></defs>`;
  const goesNegative = lowest < -0.5;
  const aboveZero = `url(#ko${id})`;
  const belowZero = `url(#ku${id})`;
  if (year) {
    if (hasReserveMark)
      out += svgE('rect', {
        x: left,
        y: reserveY,
        width: width - left,
        height: baseline - reserveY,
        fill: 'var(--blue-w)',
      });
    // “free” sits as steps on the reserve: what may go out from that day
    const floor = hasReserveMark ? reserve : 0;
    const floorY = y(floor);
    let d = `M${fmt(x(today))} ${fmt(floorY)}`;
    let previous = null;
    for (let i = today; i <= to; i++) {
      const free = Math.max(0, freeAt(timeline, i));
      if (free !== previous) {
        d += `H${fmt(x(i))}V${fmt(y(Math.min(highest, floor + free)))}`;
        previous = free;
      }
    }
    out += svgE('path', { d: `${d}H${width}V${fmt(floorY)}Z`, fill: 'var(--blue)' });
  } else {
    const area = `${aheadPath}V${fmt(zeroY)}H${fmt(x(today))}Z`;
    out += svgE('path', { d: area, fill: `url(#kg${id})`, 'clip-path': aboveZero });
    if (goesNegative) out += svgE('path', { d: area, fill: 'var(--warn-h)', 'clip-path': belowZero });
  }
  out += svgE('path', { d: `M0 ${baseline}H${width}`, stroke: 'var(--line)' });
  if (goesNegative) out += svgE('path', { d: `M0 ${fmt(zeroY)}H${width}`, stroke: 'var(--ink3)' });
  if (hasReserveMark && !year)
    out += svgE('path', {
      d: `M0 ${fmt(reserveY)}H${width}`,
      stroke: 'var(--ink3)',
      'stroke-width': 1.2,
      'stroke-dasharray': '0 4.5',
      'stroke-linecap': 'round',
    });
  const [aheadStroke, aheadWidth] = year ? ['var(--blue-m)', 1.6] : ['var(--curve)', 2.5];
  if (pastPath) out += linePath(pastPath, 'var(--ink3)', 2);
  out += linePath(aheadPath, aheadStroke, aheadWidth);
  if (goesNegative) out += linePath(pastPath + aheadPath, 'var(--warn-r)', 2.5, { 'clip-path': belowZero });

  /** Roughly how many points of the box’s width the curve runs through */
  const lineHits = (boxLeft, boxRight, boxTop, boxBottom) => {
    let hits = 0;
    for (let px = boxLeft; px <= boxRight; px += 3) {
      const i = from + ((px - left) / (width - left)) * span;
      const day = Math.floor(i);
      if (day < from || day >= to) continue;
      const here = yAt(day);
      const next = yAt(day + 1);
      const isOnStep = here > boxTop - 2 && here < boxBottom + 2;
      const isOnJump =
        Math.min(here, next) < boxBottom + 2 &&
        Math.max(here, next) > boxTop - 2 &&
        (Math.abs(day + 1 - i) * (width - left)) / span < 3;
      if (isOnStep || isOnJump) hits++;
    }
    return hits;
  };
  // The order of placing decides who gives way: purchases, today, high and low, names
  const labels = labelLayout(width, baseline, lineHits);
  const flags = purchaseMarks.length ? purchaseFlags(purchaseMarks, width, x, yAt, labels) : '';

  const todayX = x(today);
  const todayY = yAt(today);
  const dotColour = balanceAt(today) < -0.5 ? 'var(--warn-r)' : 'var(--curve)';
  labels.occupy(todayX, todayY, 9);
  let markers =
    svgE('circle', { cx: todayX, cy: todayY, r: 10, fill: dotColour, opacity: 0.16 }) +
    svgE('circle', { cx: todayX, cy: todayY, r: 5.5, fill: dotColour, stroke: 'var(--bg)', 'stroke-width': 2 });
  const todayWidth = textWidth('today');
  const todayLabel = labels.place(
    'today',
    [
      [todayX - todayWidth / 2, todayY - 18],
      [todayX + 9 - todayWidth, todayY - 18],
      [todayX - 9, todayY - 18],
      [todayX - todayWidth / 2, todayY + 27],
      [todayX + 14, todayY + 5],
      [todayX - 14 - todayWidth, todayY + 5],
      [todayX - todayWidth / 2, todayY - 34],
      [todayX - todayWidth / 2, todayY + 42],
    ],
    { w: 600, f: 'ink' },
    true,
  );

  /** Ring with the amount at a high or low point */
  const ring = (i, isHighPoint) => {
    const cx =
      x(i) + (i < to && Math.abs(balanceAt(i + 1) - balanceAt(i)) < 1 ? Math.min(5, (width - left) / span) : 0);
    const cy = yAt(i);
    const amount = e0(balanceAt(i));
    const amountWidth = textWidth(amount, 1);
    if (labels.isTaken(cx - 5, cx + 5, cy - 5, cy + 5)) return '';
    labels.occupy(cx, cy, 5);
    const inner = cx < width / 2 ? [cx - 3, cx + 4 - amountWidth] : [cx + 4 - amountWidth, cx - 3];
    const lefts = [...inner, cx - amountWidth / 2];
    const rows = isHighPoint ? [cy - 13, cy + 24] : [cy + 24, cy - 13];
    const placeAmount = () =>
      labels.place(
        amount,
        rows.flatMap(row => lefts.map(l => [l, row])),
        { g: 15, w: 600, f: 'ink' },
      );
    // Keep the reserve line clear too if possible
    const reserveBox = [0, width, reserveY - 1, reserveY + 1];
    if (hasReserveMark) labels.boxes.push(reserveBox);
    const clearOfReserve = placeAmount();
    if (hasReserveMark) labels.boxes.splice(labels.boxes.indexOf(reserveBox), 1);
    return (
      svgE('circle', {
        cx,
        cy,
        r: 4,
        fill: 'var(--bg)',
        stroke: balanceAt(i) < -0.5 ? 'var(--warn-r)' : 'var(--curve)',
        'stroke-width': 2.2,
      }) + (clearOfReserve || placeAmount())
    );
  };
  // High (largest balance after today) and the low after it
  if (rings && !year && ending > today + 1) {
    let high = today + 1;
    for (let i = today + 1; i <= ending; i++) if (balanceAt(i) > balanceAt(high) + 0.004) high = i;
    let low = null;
    for (let i = high + 1; i <= ending; i++) if (low == null || balanceAt(i) <= balanceAt(low) + 0.004) low = i;
    if (balanceAt(high) > balanceAt(today) + 1 && high > today + 1) markers += ring(high, true);
    if (low != null && balanceAt(low) < balanceAt(high) - 1) markers += ring(low, false);
  }
  if (year) {
    // The names of the areas on the right, where they are tall enough
    const freeTop = y(Math.min(highest, (hasReserveMark ? reserve : 0) + Math.max(0, freeAt(timeline, to))));
    const floorY = hasReserveMark ? reserveY : baseline;
    if (floorY - freeTop >= 26) markers += svgText(width - 14, floorY - 9, 'free', { a: 'end', w: 600, f: 'up' });
    if (hasReserveMark && baseline - reserveY >= 20)
      markers += svgText(width - 14, reserveY + 16, 'Reserve', { a: 'end' });
  } else if (hasReserveMark) {
    const text = `Reserve ${e0(reserve)}`;
    const textSpan = textWidth(text);
    const positions = [];
    for (const row of [reserveY - 8, reserveY + 18])
      for (let l = width - 20 - textSpan; l >= 16; l -= 12) positions.push([l, row]);
    markers += labels.place(text, positions, {});
  }

  out += markers + flags + todayLabel + timeAxis(timeline.days, timeline.dayIndex, from, to, x, baseline);
  out += `<g id="crosshair" visibility="hidden">${year ? svgE('rect', { x: 0, y: 0, width: 0, height: baseline - 1, fill: 'var(--bg)', opacity: 0.68 }) : ''}<path d="M0 6V${baseline}" stroke="var(--ink)" stroke-width="1.5"/><circle r="6.5" fill="var(--ink)" stroke="var(--bg)" stroke-width="2.5"/><rect y="${baseline + 4}" height="25" rx="12.5" fill="var(--ink)"/><text y="${baseline + 21}" text-anchor="middle" style="font-size:14px;font-weight:600;fill:var(--bg)"></text></g>`;
  drawnLine = { x, y, a: from, b: to, s: timeline.balances, days: timeline.days, x0: left };
  return out;
}
/**
 * Crosshair at day i of the account line with the date on the axis; null hides it. In the year view everything left of
 * it is dimmed.
 */
export function showCrosshair(i) {
  const crosshair = document.getElementById('crosshair');
  if (!crosshair || !drawnLine) return;
  const isShown = !(i == null || i < drawnLine.a || i > drawnLine.b);
  const axisLabels = crosshair.parentNode.querySelectorAll('text[data-x]');
  crosshair.setAttribute('visibility', isShown ? 'visible' : 'hidden');
  if (!isShown) {
    axisLabels.forEach(label => label.removeAttribute('visibility'));
    return;
  }
  const x = drawnLine.x(i);
  const day = drawnLine.days[i];
  const text = `${+day.slice(8, 10)}\u00a0${monthName(day.slice(0, 7))}`;
  const pillWidth = textWidth14(text) + 22;
  const middle = Math.min(chartWidth() - 4 - pillWidth / 2, Math.max(4 + pillWidth / 2, x));
  const part = selector => crosshair.querySelector(selector);
  const dimmed = part(':scope > rect[fill="var(--bg)"]');
  if (dimmed) dimmed.setAttribute('width', x.toFixed(1));
  part('path').setAttribute('transform', `translate(${x.toFixed(1)} 0)`);
  part('circle').setAttribute('transform', `translate(${x.toFixed(1)} ${drawnLine.y(drawnLine.s[i]).toFixed(1)})`);
  const pill = part('rect[rx]');
  pill.setAttribute('x', (middle - pillWidth / 2).toFixed(1));
  pill.setAttribute('width', pillWidth.toFixed(1));
  const date = part('text');
  date.setAttribute('x', middle.toFixed(1));
  date.textContent = text;
  axisLabels.forEach(label => {
    const left = +label.dataset.x;
    const isCovered = left < middle + pillWidth / 2 + 4 && left + +label.dataset.b > middle - pillWidth / 2 - 4;
    label.setAttribute('visibility', isCovered ? 'hidden' : 'visible');
  });
}

/* ---------- Columns per month ---------- */

/** Invisible areas over the whole height of each column: a tap triggers the action with the month in data-k */
function tapAreas(rows, action, edge, slot, height) {
  return rows
    .map(
      (row, i) =>
        `<rect x="${(edge + i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${height}" fill="transparent" data-act="${action}" data-k="${row.k}"/>`,
    )
    .join('');
}
/**
 * One column per row {k month, v value, warn, plan (only still to come, light), t label instead of the month}.
 * selected: highlighted month. label(row): text at the column, empty for none. refLine {v, t}: dashed line with its
 * label at the top left, e.g. the budget. tapAction: action on tap.
 */
export function columns({ rows, selected, label, refLine, height = 190, tapAction }) {
  const width = chartWidth();
  const edge = 12;
  const slot = (width - 2 * edge) / rows.length;
  const columnWidth = Math.min(36, slot * 0.64);
  const topMargin = refLine ? 50 : 30;
  const highest = Math.max(1, ...rows.map(r => r.v), refLine ? refLine.v : 0);
  const lowest = Math.min(0, ...rows.map(r => r.v));
  const y = v => topMargin + ((highest - v) / (highest - lowest)) * (height - topMargin - (lowest < 0 ? 50 : 32));
  let out = '';
  let numbers = '';
  rows.forEach((row, i) => {
    const centre = edge + i * slot + slot / 2;
    const isPositive = row.v >= 0;
    const columnHeight = Math.max(3, Math.abs(y(row.v) - y(0)));
    const isSelected = row.k === selected;
    const number = label(row);
    if (isSelected)
      out += svgE('rect', { x: edge + i * slot, y: 0, width: slot, height: height - 4, rx: 12, fill: 'var(--fill)' });
    out += svgE('rect', {
      x: centre - columnWidth / 2,
      y: isPositive ? y(0) - columnHeight : y(0),
      width: columnWidth,
      height: columnHeight,
      rx: 4,
      fill: row.warn ? 'var(--warn-r)' : row.plan ? 'var(--blue-h)' : 'var(--curve)',
    });
    out += svgE(
      'text',
      { x: centre, y: height - 13, 'text-anchor': 'middle', class: isSelected ? 'k' : null },
      row.t ?? MONTH_SHORT[+row.k.slice(5) - 1],
    );
    // The numbers come last and with a margin above the line so they don’t look struck through
    if (number) {
      const halfWidth = textWidth(number) / 2 + 2;
      numbers += svgE(
        'text',
        {
          x: Math.min(width - 4 - halfWidth, Math.max(4 + halfWidth, centre)),
          y: isPositive ? y(0) - columnHeight - 9 : y(0) + columnHeight + 16,
          'text-anchor': 'middle',
          class: isSelected ? 'z on' : 'z',
        },
        number,
      );
    }
  });
  out += svgE('path', { d: `M${edge} ${y(0).toFixed(1)}H${width - edge}`, stroke: 'var(--line)' });
  if (refLine)
    out +=
      svgE('path', {
        d: `M${edge} ${y(refLine.v).toFixed(1)}H${width - edge}M20 12H44`,
        stroke: 'var(--ink)',
        'stroke-width': 1.5,
        'stroke-dasharray': '6 4',
      }) + svgE('text', { x: 52, y: 17 }, refLine.t);
  out += numbers;
  if (tapAction) out += tapAreas(rows, tapAction, edge, slot, height);
  return out;
}

/* ---------- Plan of an item or a category ---------- */

/**
 * Per row {k month, plan, actual (null while nothing is known)}: light the plan, solid what was; where it is above the
 * plan, a mark shows the plan. warn: more than planned is bad (spending).
 */
export function planChart({ rows, selected, warn, height = 150, tapAction }) {
  const width = chartWidth();
  const edge = 20;
  const slot = (width - 2 * edge) / rows.length;
  const columnWidth = Math.min(24, slot * 0.72);
  const highest = Math.max(1, ...rows.map(r => Math.max(r.plan, r.actual || 0)));
  const y = v => 10 + ((highest - v) / highest) * (height - 52);
  let out = '';
  rows.forEach((row, i) => {
    const left = edge + i * slot + (slot - columnWidth) / 2;
    const column = (v, colour) =>
      v > 0.004
        ? svgE('rect', {
            x: left,
            y: Math.min(y(v), y(0) - 2),
            width: columnWidth,
            height: Math.max(2, y(0) - y(v)),
            rx: 4,
            fill: colour,
          })
        : '';
    const isAbovePlan = row.actual > row.plan + 0.5;
    if (row.k === selected)
      out += svgE('rect', { x: edge + i * slot, y: 0, width: slot, height, rx: 8, fill: 'var(--fill)' });
    out += column(row.plan, 'var(--blue-h)');
    if (row.actual != null) out += column(row.actual, warn && isAbovePlan ? 'var(--warn-r)' : 'var(--curve)');
    if (isAbovePlan)
      out += svgE('path', {
        d: `M${(left - 2).toFixed(1)} ${y(row.plan).toFixed(1)}h${(columnWidth + 4).toFixed(1)}`,
        stroke: 'var(--ink)',
        'stroke-width': 2,
      });
    out += svgE(
      'text',
      {
        x: left + columnWidth / 2,
        y: height - 26,
        'text-anchor': 'middle',
        class: row.k === selected || row.k === CUR ? 'k' : null,
      },
      MONTH_SHORT[+row.k.slice(5) - 1][0],
    );
    if (!i || row.k.endsWith('-01')) out += svgE('text', { x: left, y: height - 8 }, row.k.slice(0, 4));
  });
  out += svgE('path', { d: `M${edge} ${y(0).toFixed(1)}H${width - edge}`, stroke: 'var(--line)' });
  if (tapAction) out += tapAreas(rows, tapAction, edge, slot, height);
  return out;
}

/* ---------- The finger ---------- */

/**
 * The selection on the chart of the current page, set by the page when drawing: min and max (range of indexes),
 * current() selected index, isSelected() whether the user picked one, indexAt(x) index under the finger, select(i)
 * takes
 * it and redraws only what changes, valueText() for VoiceOver. The .finger surface itself has to stay in place,
 * otherwise the iPhone loses the touch.
 */
export let finger = null;
export const setFinger = value => (finger = value);
/** The running touch: {surface, x, isDragging} */
let touch = null;
/** Brings the slider’s ARIA values up to date */
export function updateFinger() {
  const surface = document.querySelector('.finger');
  if (!surface || !finger) return;
  surface.setAttribute('aria-valuemin', finger.min);
  surface.setAttribute('aria-valuemax', finger.max);
  surface.setAttribute('aria-valuenow', finger.current());
  surface.setAttribute('aria-valuetext', finger.valueText());
}
/** Selects index i, kept within the range */
export function moveFinger(i) {
  const index = Math.min(finger.max, Math.max(finger.min, i));
  if (index === finger.current() && finger.isSelected()) return;
  finger.select(index);
  updateFinger();
}
const moveFingerTo = e => {
  const box = touch.surface.getBoundingClientRect();
  moveFinger(finger.indexAt(((e.clientX - box.left) / box.width) * chartWidth()));
};
// Only a tap or a horizontal drag selects. Scrolling down on the chart changes nothing.
document.addEventListener('pointerdown', e => {
  const surface = e.target.closest && e.target.closest('.finger');
  touch = surface && finger ? { surface, x: e.clientX, isDragging: false } : null;
});
document.addEventListener('pointermove', e => {
  if (!touch || !finger) return;
  if (!touch.isDragging && Math.abs(e.clientX - touch.x) > 6) touch.isDragging = true;
  if (touch.isDragging) moveFingerTo(e);
});
document.addEventListener('pointerup', e => {
  if (touch && finger && !touch.isDragging) moveFingerTo(e);
  touch = null;
});
document.addEventListener('pointercancel', () => {
  touch = null;
});
document.addEventListener('keydown', e => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step || !finger || !document.activeElement.classList.contains('finger')) return;
  e.preventDefault();
  moveFinger(finger.isSelected() ? finger.current() + step : finger.current());
});
/**
 * Rewrites the page header while the finger is on the chart: it never gets smaller, otherwise the chart jumps under the
 * finger. html: what masthead() returns or only its content
 */
export function redrawMasthead(id, html) {
  const header = document.getElementById(id);
  const template = document.createElement('template');
  template.innerHTML = html;
  const first = template.content.firstElementChild;
  header.style.minHeight = `${Math.max(parseFloat(header.style.minHeight) || 0, header.offsetHeight)}px`;
  header.innerHTML = first && first.matches('header.masthead') ? first.innerHTML : html;
}

/* ---------- Years under the loan charts ---------- */

/**
 * Axis over `months` months from month `from`: ticks at January, the year centred in its visible stretch.
 * xOf(n) is the x of the n-th month.
 */
export function yearAxis(from, months, xOf, baseline) {
  const [firstYear, lastYear] = [from, addM(from, Math.max(0, months - 1))].map(k => +k.slice(0, 4));
  // If a year is narrower than its number, label only every second, third …
  const everyNth = Math.max(1, Math.ceil((textWidth('2026') + 8) / (xOf(12) - xOf(0))));
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, n) => {
    const yearNumber = firstYear + n;
    const january = monthsBetween(from, `${yearNumber}-01`);
    const left = xOf(Math.max(0, january));
    const right = xOf(Math.min(months, january + 12));
    const tick =
      january > 0 ? svgE('path', { d: `M${xOf(january).toFixed(1)} ${baseline}v5`, stroke: 'var(--line)' }) : '';
    const isLeftOut =
      n % everyNth ||
      (right - left) * everyNth < textWidth(String(yearNumber)) + 6 ||
      (left + right + textWidth(String(yearNumber))) / 2 > chartWidth() - 2;
    return tick + (isLeftOut ? '' : svgText((left + right) / 2, baseline + 20, String(yearNumber), { a: 'middle' }));
  });
  return years.join('') + svgE('path', { d: `M0 ${baseline}H${chartWidth()}`, stroke: 'var(--line)' });
}
