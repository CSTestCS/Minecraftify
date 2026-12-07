// Inline SVG icons (24x24 viewBox, stroked).
const svg = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
export const ICONS = {
  rect: svg('<rect x="4" y="5" width="16" height="14" stroke-dasharray="3 2"/>'),
  ellipse: svg('<ellipse cx="12" cy="12" rx="8.5" ry="6.5" stroke-dasharray="3 2"/>'),
  lasso: svg('<path d="M6 15c-3-3 0-9 6-9s9 3 8 6-6 4-9 3" stroke-dasharray="3 2"/><path d="M9 15c-1 2 0 4 2 5"/>'),
  poly: svg('<path d="M4 18 7 5l7 4 6-2-2 12z" stroke-dasharray="3 2"/>'),
  wand: svg('<path d="M4 20 15 9"/><path d="m15 4 1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/><path d="M19 12v2M18 13h2"/>'),
  colorsel: svg('<rect x="4" y="4" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/><rect x="13" y="4" width="7" height="7" stroke-dasharray="2 2"/><rect x="4" y="13" width="7" height="7" stroke-dasharray="2 2"/>'),
  selbrush: svg('<path d="M14 4l6 6-8 8H6v-6z" stroke-dasharray="3 2"/><path d="M4 21h8"/>'),
  matbrush: svg('<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12c-3 0-5 2-5 5 0 2-1 3-2 4 4 0 9-1 9-6"/><path d="M14 18h2v2h-2zM18 16h2v2h-2zM17 20h2"/>'),
  pencil: svg('<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>'),
  eraser: svg('<path d="M3 15l9-9 7 7-6 6H8z"/><path d="M8 19h12"/><path d="M8 10l7 7"/>'),
  line: svg('<path d="M5 19 19 5"/><rect x="3" y="17" width="4" height="4"/><rect x="17" y="3" width="4" height="4"/>'),
  fill: svg('<path d="M5 11l7-7 7 7-7 7z"/><path d="M5 11h14"/><path d="M20 15s-2 3-2 4a2 2 0 0 0 4 0c0-1-2-4-2-4z"/>'),
  shade: svg('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="#cfd5de"/>'),
  picker: svg('<path d="M15 4l5 5-2 2-5-5z"/><path d="M13 7l-8 8-1 5 5-1 8-8"/>'),
  pan: svg('<path d="M8 12V6a1.5 1.5 0 0 1 3 0v5V4a1.5 1.5 0 0 1 3 0v7V6a1.5 1.5 0 0 1 3 0v8c0 4-3 7-6 7s-4-1-6-4l-3-4a1.5 1.5 0 0 1 2.5-1.5z"/>')
};
