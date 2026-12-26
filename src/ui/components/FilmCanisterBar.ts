import type { FilmStock, FilmStockId } from '../../shared/types';

export interface FilmCanisterBarOptions {
  stocks: readonly FilmStock[];
  selectedId: FilmStockId;
  onSelect: (stockId: FilmStockId) => void;
}

/**
 * Horizontal film canister selector bar presenting the 5 calibrated physical
 * film stocks with color-coded cartridge bands, ISO badges, and character tags.
 */
export class FilmCanisterBar {
  readonly element: HTMLElement;
  private readonly cards = new Map<FilmStockId, HTMLButtonElement>();
  private readonly activeLabelEl: HTMLElement;
  private readonly stocksById = new Map<FilmStockId, FilmStock>();
  private selectedId: FilmStockId;

  constructor(options: FilmCanisterBarOptions) {
    this.selectedId = options.selectedId;

    this.element = document.createElement('section');
    this.element.className = 'dk-canister-strip';
    this.element.setAttribute('aria-label', 'Film Stock Selector');

    const header = document.createElement('div');
    header.className = 'dk-canister-header';

    const kicker = document.createElement('span');
    kicker.className = 'dk-section-kicker';
    kicker.textContent = 'FILM · 胶卷';

    this.activeLabelEl = document.createElement('span');
    this.activeLabelEl.className = 'dk-section-kicker';
    this.activeLabelEl.style.color = 'var(--led-amber)';

    header.append(kicker, this.activeLabelEl);

    const scroller = document.createElement('div');
    scroller.className = 'dk-canister-scroll';
    scroller.setAttribute('role', 'radiogroup');
    scroller.setAttribute('aria-label', 'Available film stocks');

    for (const stock of options.stocks) {
      this.stocksById.set(stock.id, stock);
      const card = this.createCard(stock, options.onSelect);
      this.cards.set(stock.id, card);
      scroller.appendChild(card);
    }

    this.element.append(header, scroller);
    this.setSelected(options.selectedId);
  }

  setSelected(stockId: FilmStockId): void {
    this.selectedId = stockId;
    for (const [id, card] of this.cards.entries()) {
      const selected = id === stockId;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-checked', selected ? 'true' : 'false');
      if (selected) {
        card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    }
    const activeStock = this.stocksById.get(stockId);
    if (activeStock) {
      this.activeLabelEl.textContent = `${activeStock.name.toUpperCase()} · ISO ${activeStock.iso}${activeStock.isMonochrome ? ' BW' : ''}`;
    }
  }

  getSelected(): FilmStockId {
    return this.selectedId;
  }

  private createCard(
    stock: FilmStock,
    onSelect: (stockId: FilmStockId) => void,
  ): HTMLButtonElement {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'dk-canister-card';
    card.dataset.stockId = stock.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', 'false');
    card.style.setProperty('--canister-accent', stock.canisterAccent);
    card.title = `${stock.name} (${stock.subtitle}) — ISO ${stock.iso}`;

    const band = document.createElement('div');
    band.className = 'dk-canister-band';

    const body = document.createElement('div');
    body.className = 'dk-canister-body';

    const top = document.createElement('div');
    top.className = 'dk-canister-top';

    const name = document.createElement('span');
    name.className = 'dk-canister-name';
    name.textContent = stock.name;

    const iso = document.createElement('span');
    iso.className = 'dk-canister-iso';
    iso.textContent = `${stock.iso}`;

    top.append(name, iso);

    const tag = document.createElement('span');
    tag.className = 'dk-canister-tag';
    tag.textContent = stock.subtitle;

    body.append(top, tag);
    card.append(band, body);

    card.addEventListener('click', () => {
      this.setSelected(stock.id);
      onSelect(stock.id);
    });

    return card;
  }
}
