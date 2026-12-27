import type { FilmStock, FilmStockId } from '../../shared/types';

export interface FilmCanisterBarOptions {
  stocks: readonly FilmStock[];
  selectedId: FilmStockId;
  onSelect: (stockId: FilmStockId) => void;
}

/**
 * Horizontal film canister selector bar with smooth wheel-to-horizontal scrolling,
 * subtle left/right navigation arrows & edge fades, and keyboard arrow support
 * so browsing 12+ film presets feels effortless in both wide Lab and narrow PS docks.
 */
export class FilmCanisterBar {
  readonly element: HTMLElement;
  private readonly stocks: readonly FilmStock[];
  private readonly cards = new Map<FilmStockId, HTMLButtonElement>();
  private readonly stocksById = new Map<FilmStockId, FilmStock>();
  private readonly activeLabelEl: HTMLElement;
  private readonly scroller: HTMLDivElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly leftFade: HTMLDivElement;
  private readonly rightFade: HTMLDivElement;
  private readonly onSelect: (stockId: FilmStockId) => void;
  private readonly resizeObserver: ResizeObserver | null = null;
  private selectedId: FilmStockId;

  constructor(options: FilmCanisterBarOptions) {
    this.stocks = options.stocks;
    this.selectedId = options.selectedId;
    this.onSelect = options.onSelect;

    this.element = document.createElement('section');
    this.element.className = 'dk-canister-strip';
    this.element.setAttribute('aria-label', '胶卷选择');

    const header = document.createElement('div');
    header.className = 'dk-canister-header';

    const kicker = document.createElement('span');
    kicker.className = 'dk-section-kicker';
    kicker.textContent = `FILM · 胶卷 (${options.stocks.length})`;

    this.activeLabelEl = document.createElement('span');
    this.activeLabelEl.className = 'dk-section-kicker';
    this.activeLabelEl.style.color = 'var(--led-amber)';

    header.append(kicker, this.activeLabelEl);

    const carousel = document.createElement('div');
    carousel.className = 'dk-canister-carousel';

    this.prevBtn = document.createElement('button');
    this.prevBtn.type = 'button';
    this.prevBtn.className = 'dk-canister-nav';
    this.prevBtn.textContent = '‹';
    this.prevBtn.title = '向左滚动胶卷';
    this.prevBtn.setAttribute('aria-label', '向左滚动胶卷');
    this.prevBtn.addEventListener('click', () => {
      this.scroller.scrollBy({ left: -380, behavior: 'smooth' });
    });

    this.nextBtn = document.createElement('button');
    this.nextBtn.type = 'button';
    this.nextBtn.className = 'dk-canister-nav';
    this.nextBtn.textContent = '›';
    this.nextBtn.title = '向右滚动胶卷';
    this.nextBtn.setAttribute('aria-label', '向右滚动胶卷');
    this.nextBtn.addEventListener('click', () => {
      this.scroller.scrollBy({ left: 380, behavior: 'smooth' });
    });

    const viewport = document.createElement('div');
    viewport.className = 'dk-canister-viewport';

    this.scroller = document.createElement('div');
    this.scroller.className = 'dk-canister-scroll';
    this.scroller.setAttribute('role', 'radiogroup');
    this.scroller.setAttribute('aria-label', '可用胶卷预设');

    this.leftFade = document.createElement('div');
    this.leftFade.className = 'dk-canister-fade left';

    this.rightFade = document.createElement('div');
    this.rightFade.className = 'dk-canister-fade right';

    for (const stock of options.stocks) {
      this.stocksById.set(stock.id, stock);
      const card = this.createCard(stock);
      this.cards.set(stock.id, card);
      this.scroller.appendChild(card);
    }

    viewport.append(this.scroller, this.leftFade, this.rightFade);
    carousel.append(this.prevBtn, viewport, this.nextBtn);
    this.element.append(header, carousel);

    this.bindScrollAndKeyboard();
    this.setSelected(options.selectedId);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateScrollHints());
      this.resizeObserver.observe(this.scroller);
    }
    requestAnimationFrame(() => this.updateScrollHints());
  }

  setSelected(stockId: FilmStockId): void {
    this.selectedId = stockId;
    for (const [id, card] of this.cards.entries()) {
      const selected = id === stockId;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-checked', selected ? 'true' : 'false');
      card.tabIndex = selected ? 0 : -1;
      if (selected) {
        card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    }
    const activeStock = this.stocksById.get(stockId);
    if (activeStock) {
      this.activeLabelEl.textContent = `${activeStock.name.toUpperCase()} · ISO ${activeStock.iso}${activeStock.isMonochrome ? ' BW' : ''}`;
    }
    requestAnimationFrame(() => this.updateScrollHints());
  }

  getSelected(): FilmStockId {
    return this.selectedId;
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
  }

  private createCard(stock: FilmStock): HTMLButtonElement {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'dk-canister-card';
    card.dataset.stockId = stock.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', 'false');
    card.tabIndex = -1;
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
      this.onSelect(stock.id);
    });

    return card;
  }

  private bindScrollAndKeyboard(): void {
    this.scroller.addEventListener('scroll', () => this.updateScrollHints(), { passive: true });

    // Convert vertical mouse wheel over the canister strip into smooth horizontal scroll
    this.element.addEventListener(
      'wheel',
      (e) => {
        if (this.scroller.scrollWidth <= this.scroller.clientWidth + 1) return;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta === 0) return;
        e.preventDefault();
        this.scroller.scrollLeft += delta;
      },
      { passive: false },
    );

    // Keyboard navigation across film presets (ArrowLeft / ArrowRight / Home / End)
    this.scroller.addEventListener('keydown', (e) => {
      const idx = this.stocks.findIndex((s) => s.id === this.selectedId);
      if (idx < 0) return;

      let nextIdx = idx;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIdx = (idx + 1) % this.stocks.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIdx = (idx - 1 + this.stocks.length) % this.stocks.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = this.stocks.length - 1;
      } else {
        return;
      }

      e.preventDefault();
      const nextStock = this.stocks[nextIdx];
      this.setSelected(nextStock.id);
      this.cards.get(nextStock.id)?.focus({ preventScroll: true });
      this.onSelect(nextStock.id);
    });
  }

  private updateScrollHints(): void {
    const maxScroll = Math.max(0, this.scroller.scrollWidth - this.scroller.clientWidth);
    const hasOverflow = maxScroll > 2;
    const atStart = this.scroller.scrollLeft <= 2;
    const atEnd = this.scroller.scrollLeft >= maxScroll - 2;

    this.prevBtn.style.display = hasOverflow ? 'inline-flex' : 'none';
    this.nextBtn.style.display = hasOverflow ? 'inline-flex' : 'none';
    this.prevBtn.disabled = atStart;
    this.nextBtn.disabled = atEnd;

    this.leftFade.classList.toggle('visible', hasOverflow && !atStart);
    this.rightFade.classList.toggle('visible', hasOverflow && !atEnd);
  }
}
