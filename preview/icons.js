// 操作画面の絵記号。32×32、線の色は文字の色に従う
const wave = (a, y = 18) => `M2 ${y}q3.5 ${-a} 7 0t7 0 7 0 7 0`;
const grid = 'M5 11.5h22M5 20.5h22M11.5 5v22M20.5 5v22M5 11.5 11.5 5M5 20.5 20.5 5M5 27 27 5M11.5 27 27 11.5M20.5 27l6.5-6.5';
const sun = (x, y, r = 4) =>
  `<circle cx="${x}" cy="${y}" r="${r}"/>` +
  `<path d="${[0, 1, 2, 3, 4, 5, 6, 7]
    .map((i) => {
      const c = Math.cos((i * Math.PI) / 4),
        s = Math.sin((i * Math.PI) / 4),
        f = (v) => v.toFixed(1);
      return `M${f(x + c * (r + 2.2))} ${f(y + s * (r + 2.2))}L${f(x + c * (r + 4.4))} ${f(y + s * (r + 4.4))}`;
    })
    .join('')}"/>`;
const dots = (...p) => p.map(([x, y, r = 1]) => `<circle class="f" cx="${x}" cy="${y}" r="${r}"/>`).join('');
const rings = (...p) => p.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('');
const mouse = '<rect x="9" y="4" width="14" height="24" rx="7"/><path d="M9 14h14M16 4v10"/>';
const I = {
  sand: `<path d="M2 12q3-3.4 6 0t6 0"/><path d="M2 27 30 13v14z"/>${dots([14, 24.5], [19, 22], [24, 23.5], [25, 19], [20, 25.3])}`,
  rock: '<path d="M2 27 7 15l5 2.5L17 5l6.5 8L30 27z"/><path d="m17 5 .8 9.5L13 21M17.800 14.500l5.200 4.500"/>',
  low: `<path d="${wave(4)}"/><path d="M4 26h24" opacity=".45"/>`,
  mid: `<path d="${wave(10)}"/><path d="M4 26h24" opacity=".45"/>`,
  high: `<path d="${wave(16, 15)}"/><path d="M4 26h24" opacity=".45"/>${dots([12, 4], [20, 3], [26, 5])}`,
  auto: '<path d="M2 21c6 0 7-8 12-8s5 8 11 8h5"/><path d="M23 3.500v8M19 7.500h8M20.300 4.700l5.400 5.600M25.700 4.700l-5.400 5.600"/><path d="M4 27h24" opacity=".45"/>',
  spilling: `<path d="M2 21c6 0 7-9 12-9 4 0 6 6 9 8 2 1 4 1 7 1"/>${rings([17, 10.5, 1.8], [20.5, 13.5, 2.1], [23.8, 17, 1.7])}<path d="M4 27h24" opacity=".45"/>`,
  plunging:
    '<path d="M2 22C9 22 9 7 17.500 7 24 7 27 12 25 17.500 23.800 13.500 20.500 12 18 13.500c-3.500 2-2.500 8.500 3 8.500h9"/><path d="M4 27h24" opacity=".45"/>',
  collapsing: `<path d="M2 21C8 21 8 8 15 8c3.500 0 3.500 4 3.500 7"/><path d="M28 21h2"/>${rings([19, 19.3, 2.6], [23.6, 18.5, 2], [25.8, 21.3, 1.4])}<path d="M4 27h24" opacity=".45"/>`,
  surging: '<path d="M2 15c6-1 9 0 13 1.500s6 1 9-3.500"/><path d="M19 14.500 24.500 12l.8 6"/><path d="M4 27 30 15"/>',
  std: `<path d="M2 11h13"/><path d="M2 25 30 8"/><path d="M2 25h28V8" opacity=".45"/>`,
  cove: `<path d="M12 3c13 3 13 23 0 26"/><path d="M12 3h17v26H12" opacity=".45"/><path d="M3 12q2-2.500 4 0t4 0M3 20q2-2.500 4 0t4 0"/>`,
  isle: `<path d="M9 17c0-4 4-6 8-6s7 3 7 6-4 5-8 5-7-2-7-5z"/><path d="M4 17c0-7 6-11 13-11s12 5 12 11-6 10-13 10S4 23 4 17z" opacity=".45"/>`,
  file: `<rect x="4" y="6" width="24" height="20" rx="2"/><circle cx="11" cy="12.500" r="2"/><path d="m4 23 7.500-6 5 4 5-6.500L28 21"/>`,
  duck: `<path d="M4 16.500c3 1.500 6 1 8.500-.5-1.800-1.500-2.500-3.300-2.500-5a6 6 0 0 1 12 0c0 2.500-1.500 4-1.500 5.500 4 .8 6.500 3 6.500 5.500 0 3.500-4 5-10.500 5C9 27 4 23.500 4 16.500z"/><path d="M22 10.500l5.500 1.200-5.700 2"/>${dots([17.5, 9.5, 1.2])}`,
  wood: '<path d="M6.500 27 27 12.500M3.500 21.500 15.500 13l-1.500-7M19.500 10.200 23.800 7"/><path d="m14 6 3.800-.8 1.700 5"/><ellipse cx="25.500" cy="9.700" rx="2.300" ry="3.300" transform="rotate(-35 25.500 9.700)"/><path d="M3.500 21.500c-1.500 2.500.5 5.800 3 5.500M9.500 22l6-4.300"/>',
  weed: '<path d="M16 28c-3-5 3-8 0-13s1-7 1-11c3 4 3 7 1.500 11s2.500 8-.5 13M10 28c-1-4-5-5-4-10 .4-2.500-.5-4-1.500-6 4 1.500 5 4 4.500 7s3.500 5 3.500 9M22 28c0-4 4-5 3.500-9-.3-2.500 1-4 2.500-5.500.5 3.500-.3 5-.3 7.500 0 3.500-2.700 4-2.700 7"/><path d="M4 28h24"/>',
  mNone: '<rect x="5" y="5" width="22" height="22" rx="1.500"/><path d="M5 19q2.800-4 5.500 0t5.500 0 5.500 0 5.500 0"/>',
  mSplit:
    '<rect x="5" y="5" width="22" height="22" rx="1.500"/><path d="M16 3v26"/><path d="M5 12.300h11M5 19.600h11M10.500 5v22M5 12.300 10.500 5M5 19.600 16 5M5 27 16 12.300M10.500 27l5.500-7.400" stroke-width="1"/>',
  mLens:
    '<circle cx="16" cy="16" r="11"/><path d="M6 11.500h20M6 20.500h20M11.500 6v20M20.500 6v20M6 17 17 6M8.500 24.500l16-16M15 26.500 26.500 15" stroke-width="1"/>',
  mAll: `<rect x="5" y="5" width="22" height="22" rx="1.500"/><path d="${grid}" stroke-width="1"/>`,
  sunUp: `<path d="M3 26h26"/><path d="M9 26a7 7 0 0 1 14 0"/><path d="M16 15V4M12 8l4-4 4 4M5.500 17.500 7.500 19M26.500 17.500 24.500 19"/>`,
  sunTurn: `${sun(16, 16, 3.4)}<path d="M5.500 20.500a12 12 0 0 1 3-14M26.500 11.500a12 12 0 0 1-3 14"/><path d="M5 5.800l3.700.5-.4 3.700M27 26.200l-3.700-.5.4-3.700"/>`,
  bright: '<circle cx="16" cy="16" r="10"/><path class="f" d="M16 6a10 10 0 0 1 0 20z"/>',
  dropFull: '<path class="f" d="M16 4c5 6.500 8 10 8 14.500a8 8 0 0 1-16 0C8 14 11 10.500 16 4z"/>',
  drop: '<path d="M16 4c5 6.500 8 10 8 14.500a8 8 0 0 1-16 0C8 14 11 10.500 16 4z"/><path d="M12 19a4 4 0 0 0 3.500 4"/>',
  pause: '<path d="M11 7v18M21 7v18" stroke-width="3.400"/>',
  play: '<path class="f" d="M10 6.500v19L25.500 16z"/>',
  reset: '<path d="M7 9.500a11 11 0 1 1-2 6.500"/><path d="M6 3.500v6.500h6.500"/>',
  home: '<path d="M4 11V5.500A1.500 1.500 0 0 1 5.500 4H11M21 4h5.500A1.500 1.500 0 0 1 28 5.500V11M28 21v5.500a1.500 1.500 0 0 1-1.500 1.500H21M11 28H5.500A1.500 1.500 0 0 1 4 26.500V21"/><path d="m16 10 6 3.300v5.900L16 22.500l-6-3.300v-5.900zM10 13.300l6 3.200 6-3.200M16 16.500v6"/>',
  tune: '<path d="M4 9h13M25 9h3M4 23h3M15 23h13"/><circle cx="21" cy="9" r="3.600"/><circle cx="11" cy="23" r="3.600"/>',
  mouseL: `${mouse}<path class="f" d="M16 4v10H9v-3a7 7 0 0 1 7-7z"/>`,
  mouseR: `${mouse}<path class="f" d="M16 4v10h7v-3a7 7 0 0 0-7-7z"/>`,
  mouseW: '<rect x="9" y="4" width="14" height="24" rx="7"/><path d="M16 8.500v5" stroke-width="3.200"/>',
  one: '<circle class="f" cx="16" cy="16" r="3.500"/><path d="M5 16h4M23 16h4M7.500 13 4.500 16l3 3M24.500 13l3 3-3 3"/>',
  two: '<circle class="f" cx="11" cy="21" r="3.200"/><circle class="f" cx="21" cy="11" r="3.200"/><path d="M6 26l-2 2M26 6l2-2M4 24v4h4M28 8V4h-4"/>',
};
export const icon = (k) =>
  `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round">${I[k]}</svg>`;
