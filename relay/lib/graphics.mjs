import { Resvg } from '@resvg/resvg-js';
import { readFileSync } from 'node:fs';
import { graphicSvg as drawGraphic } from '../../web/score-graphic.mjs';
export { xml } from '../../web/score-graphic.mjs';
const brandLogo = 'data:image/png;base64,' + readFileSync(new URL('../../web/assets/mk97.png', import.meta.url)).toString('base64');
export const graphicSvg = (score, event = null, showScore = true, dimensions, style = 'gold', ticker = '') => drawGraphic(score, event, showScore, brandLogo, dimensions, style, ticker);
export class GraphicRenderer {
  constructor(font, dimensions, style = 'gold', ticker = '') {
    this.dimensions = dimensions; this.font = font; this.style = style || 'gold'; this.ticker = ticker || ''; this.cache = new Map();
    this._last = null;
  }
  frame(score, event, showScore, style = this.style, ticker = this.ticker) {
    if (this._last && this._last.score === score && this._last.event === event &&
      this._last.showScore === showScore && this._last.style === style && this._last.ticker === ticker) {
      return this._last.png;
    }
    const compact = score ? (({ fetchedAt, error, commentary, ...rest }) => rest)(score) : null;
    const drawing = event ? { type: event.type, title: event.title, subtitle: event.subtitle, milestone: event.milestone, over: event.over, overBreak: Boolean(event.overBreak), cards: event.cards } : null;
    const key = JSON.stringify([compact, drawing, showScore, style, ticker]);
    let png = this.cache.get(key);
    if (!png) {
      png = new Resvg(graphicSvg(score, event, showScore, this.dimensions, style, ticker), { font: { fontFiles: [this.font], loadSystemFonts: false, defaultFontFamily: this.font.includes('DejaVu') ? 'DejaVu Sans' : 'Arial' } }).render().asPng();
      if (this.cache.size >= 4) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(key, png);
    }
    this._last = { score, event, showScore, style, ticker, png };
    return png;
  }
}
