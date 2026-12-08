import type { QuizQuestion } from './types';

const PALETTE: Record<'orange' | 'blue' | 'red' | 'green' | 'yellow', string> = {
  orange: '#ff5722',
  blue: '#2563eb',
  red: '#dc2626',
  green: '#16a34a',
  yellow: '#eab308',
};

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Renders the 320×200 tactical paper SVG diagram for a QuizQuestion. */
export function renderQuizDiagramSvg(q: QuizQuestion): string {
  const d = q?.diagram;
  if (!d) return '<svg viewBox="0 0 320 200" aria-label="战术板示意图"></svg>';
  const losY = d.losY ?? 135;
  const endzoneY = 28;
  const noRunY = 52;
  const rushY = Math.max(endzoneY + 6, losY - 53);

  const parts: string[] = [];

  // Endzone band
  if (d.showEndzone) {
    parts.push(
      `<rect x="4" y="4" width="312" height="${endzoneY - 4}" rx="4" fill="rgba(37,99,235,0.14)" stroke="#2563eb" stroke-width="1.2"/>`,
      `<text x="160" y="${endzoneY - 8}" text-anchor="middle" font-size="9" font-weight="900" fill="#1d4ed8" letter-spacing="2">END ZONE 达阵区</text>`,
    );
  }

  // No-Run Zone band
  if (d.showNoRunZone) {
    parts.push(
      `<rect x="4" y="${endzoneY}" width="312" height="${noRunY - endzoneY}" fill="rgba(234,179,8,0.18)" stroke="#ca8a04" stroke-dasharray="4 3" stroke-width="1"/>`,
      `<text x="160" y="${noRunY - 6}" text-anchor="middle" font-size="8.5" font-weight="900" fill="#a16207">NO-RUN ZONE 禁跑区</text>`,
    );
  }

  // 7-yard Rush Line
  if (d.showRushLine) {
    parts.push(
      `<line x1="8" y1="${rushY}" x2="312" y2="${rushY}" stroke="#dc2626" stroke-width="1.3" stroke-dasharray="4 4" opacity="0.72"/>`,
      `<text x="12" y="${rushY - 3}" font-size="8" font-weight="800" fill="#dc2626">7YD 冲传线</text>`,
    );
  }

  // Line of Scrimmage (LOS)
  parts.push(
    `<line x1="6" y1="${losY}" x2="314" y2="${losY}" stroke="#2563eb" stroke-width="2" stroke-dasharray="6 4"/>`,
    `<text x="12" y="${losY - 4}" font-size="8.5" font-weight="900" fill="#1d4ed8">LOS 开球线</text>`,
  );

  // Coverage Zones
  for (const z of d.zones ?? []) {
    const col = PALETTE[z.color] ?? PALETTE.blue;
    parts.push(
      `<ellipse cx="${z.cx}" cy="${z.cy}" rx="${z.rx}" ry="${z.ry}" fill="${col}" fill-opacity="0.18" stroke="${col}" stroke-width="1.6" stroke-dasharray="4 3"/>`,
    );
    if (z.label) {
      parts.push(
        `<text x="${z.cx}" y="${z.cy + 3}" text-anchor="middle" font-size="8.5" font-weight="900" fill="${col}">${esc(z.label)}</text>`,
      );
    }
  }

  // Routes + arrowheads
  for (const r of d.routes) {
    if (r.points.length < 2) continue;
    const col = PALETTE[r.color] ?? PALETTE.orange;
    const pathD = r.points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
    const dashAttr = r.dashed ? ' stroke-dasharray="5 3.5"' : '';
    parts.push(
      `<path d="${pathD}" fill="none" stroke="${col}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"${dashAttr}/>`,
    );
    if (r.arrow !== false) {
      const [x2, y2] = r.points[r.points.length - 1];
      const [x1, y1] = r.points[r.points.length - 2];
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const sz = 7;
      const ax1 = (x2 - Math.cos(ang - 0.55) * sz).toFixed(1);
      const ay1 = (y2 - Math.sin(ang - 0.55) * sz).toFixed(1);
      const ax2 = (x2 - Math.cos(ang + 0.55) * sz).toFixed(1);
      const ay2 = (y2 - Math.sin(ang + 0.55) * sz).toFixed(1);
      parts.push(
        `<path d="M${ax1} ${ay1}L${x2} ${y2}L${ax2} ${ay2}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
  }

  // Defense Players (X marks + labels)
  for (const p of d.defensePlayers) {
    if (p.highlight) {
      parts.push(
        `<circle cx="${p.x}" cy="${p.y}" r="11.5" fill="rgba(220,38,38,0.16)" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="3 2"/>`,
      );
    }
    parts.push(
      `<circle cx="${p.x}" cy="${p.y}" r="8" fill="#fee2e2" stroke="#991b1b" stroke-width="2"/>`,
      `<text x="${p.x}" y="${p.y + 3}" text-anchor="middle" font-size="8" font-weight="900" fill="#7f1d1d">${esc(p.label)}</text>`,
    );
  }

  // Offense Players (circles + labels)
  for (const p of d.offensePlayers) {
    if (p.highlight) {
      parts.push(
        `<circle cx="${p.x}" cy="${p.y}" r="12" fill="rgba(255,87,34,0.2)" stroke="#ff5722" stroke-width="2"/>`,
      );
    }
    parts.push(
      `<circle cx="${p.x}" cy="${p.y}" r="8.5" fill="#fffdf7" stroke="#1b1230" stroke-width="2.2"/>`,
      `<text x="${p.x}" y="${p.y + 3}" text-anchor="middle" font-size="8.2" font-weight="900" fill="#1b1230">${esc(p.label)}</text>`,
    );
  }

  return `<svg viewBox="0 0 320 200" aria-label="战术板示意图">${parts.join('')}</svg>`;
}
