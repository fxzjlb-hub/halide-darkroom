import type { FilmStock, FilmStockCategory, FilmStockId } from '../../shared/types';

export type FilmCategoryFilter = 'all' | FilmStockCategory;

const CATEGORY_TABS: readonly { id: FilmCategoryFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'color-neg', label: '彩负' },
  { id: 'cinema', label: '电影' },
  { id: 'slide', label: '反转' },
  { id: 'bw', label: '黑白' },
];

export interface FilmCanisterBarOptions {
  stocks: readonly FilmStock[];
  selectedId: FilmStockId;
  onSelect: (stockId: FilmStockId) => void;
}

/**
 * Horizontal film canister selector bar with category filter pills
 * (`全部 / 彩负 / 电影 / 反转 / 黑白`), wheel-to-horizontal scrolling, subtle
 * left/right navigation arrows & edge fades, and keyboard arrow navigation.
 */
export class FilmCanisterBar {
  readonly element: HTMLElement;
  private readonly stocks: readonly FilmStock[];
  private readonly cards = new Map<FilmStockId, HTMLButtonElement>();
  private readonly stocksById = new Map<FilmStockId, FilmStock>();
  private readonly filterButtons = new Map<FilmCategoryFilter, HTMLButtonElement>();
  private readonly kickerEl: HTMLElement;
  private readonly activeLabelEl: HTMLElement;
  private readonly scroller: HTMLDivElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly leftFade: HTMLDivElement;
  private readonly rightFade: HTMLDivElement;
  private readonly onSelect: (stockId: FilmStockId) => void;
  private readonly resizeObserver: ResizeObserver | null = null;
  private selectedId: FilmStockId;
  private activeCategory: FilmCategoryFilter = 'all';

  constructor(options: FilmCanisterBarOptions) {
    this.stocks = options.stocks;
    this.selectedId = options.selectedId;
    this.onSelect = options.onSelect;

    this.element = document.createElement('section');
    this.element.className = 'dk-canister-strip';
    this.element.setAttribute('aria-label', '胶卷选择');

    const header = document.createElement('div');
    header.className = 'dk-canister-header';

    const headerLeft = document.createElement('div');
    headerLeft.className = 'dk-canister-header-left';

    this.kickerEl = document.createElement('span');
    this.kickerEl.className = 'dk-section-kicker';
    this.kickerEl.textContent = `FILM · 胶卷 (${options.stocks.length})`;

    const filterGroup = document.createElement('div');
    filterGroup.className = 'dk-canister-filters';
    filterGroup.setAttribute('role', 'tablist');
    filterGroup.setAttribute('aria-label', '胶卷分类筛选');

    for (const tab of CATEGORY_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dk-filter-pill';
      btn.dataset.category = tab.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', tab.id === 'all' ? 'true' : 'false');
      const count =
        tab.id === 'all'
          ? options.stocks.length
          : options.stocks.filter((s) => s.category === tab.id).length;
      btn.textContent = tab.label;
      btn.title = `${tab.label} (${count})`;
      btn.addEventListener('click', () => this.setCategory(tab.id));
      this.filterButtons.set(tab.id, btn);
      filterGroup.appendChild(btn);
    }

    headerLeft.append(this.kickerEl, filterGroup);

    this.activeLabelEl = document.createElement('span');
    this.activeLabelEl.className = 'dk-section-kicker';
    this.activeLabelEl.style.color = 'var(--led-amber)';

    header.append(headerLeft, this.activeLabelEl);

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
    this.applyCategoryFilter('all', false);
    this.setSelected(options.selectedId);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.updateScrollHints());
      this.resizeObserver.observe(this.scroller);
    }
    requestAnimationFrame(() => this.updateScrollHints());
  }

  getCategory(): FilmCategoryFilter {
    return this.activeCategory;
  }

  setCategory(category: FilmCategoryFilter): void {
    this.applyCategoryFilter(category, true);
  }

  setSelected(stockId: FilmStockId): void {
    this.selectedId = stockId;
    const activeStock = this.stocksById.get(stockId);

    // If the selected stock is hidden by the active category filter, auto-switch back to `全部`
    if (
      activeStock &&
      this.activeCategory !== 'all' &&
      activeStock.category !== this.activeCategory
    ) {
      this.applyCategoryFilter('all', false);
    }

    for (const [id, card] of this.cards.entries()) {
      const selected = id === stockId;
      card.classList.toggle('selected', selected);
      card.setAttribute('aria-checked', selected ? 'true' : 'false');
      card.tabIndex = selected ? 0 : -1;
      if (selected) {
        card.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    }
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

  private getVisibleStocks(): FilmStock[] {
    if (this.activeCategory === 'all') {
      return [...this.stocks];
    }
    return this.stocks.filter((s) => s.category === this.activeCategory);
  }

  private applyCategoryFilter(category: FilmCategoryFilter, resetScroll: boolean): void {
    this.activeCategory = category;

    for (const [id, btn] of this.filterButtons.entries()) {
      const active = id === category;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    let visibleCount = 0;
    let firstVisibleCard: HTMLButtonElement | null = null;
    let selectedVisible = false;

    for (const stock of this.stocks) {
      const card = this.cards.get(stock.id);
      if (!card) continue;
      const visible = category === 'all' || stock.category === category;
      card.style.display = visible ? '' : 'none';
      if (visible) {
        visibleCount++;
        if (!firstVisibleCard) firstVisibleCard = card;
        if (stock.id === this.selectedId) selectedVisible = true;
      }
    }

    // Keep roving tabIndex reachable even when the selected card is hidden by filter
    if (!selectedVisible && firstVisibleCard) {
      for (const card of this.cards.values()) {
        card.tabIndex = -1;
      }
      firstVisibleCard.tabIndex = 0;
    }

    this.kickerEl.textContent = `FILM · 胶卷 (${visibleCount})`;

    if (resetScroll) {
      this.scroller.scrollLeft = 0;
    }
    requestAnimationFrame(() => this.updateScrollHints());
  }

  private createCard(stock: FilmStock): HTMLButtonElement {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'dk-canister-card';
    card.dataset.stockId = stock.id;
    card.dataset.category = stock.category;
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

    // Keyboard navigation across currently visible film presets
    this.scroller.addEventListener('keydown', (e) => {
      const visibleStocks = this.getVisibleStocks();
      if (visibleStocks.length === 0) return;

      const idx = visibleStocks.findIndex((s) => s.id === this.selectedId);
      let nextIdx = idx;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIdx = idx < 0 ? 0 : (idx + 1) % visibleStocks.length;
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIdx = idx < 0 ? visibleStocks.length - 1 : (idx - 1 + visibleStocks.length) % visibleStocks.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = visibleStocks.length - 1;
      } else {
        return;
      }

      e.preventDefault();
      const nextStock = visibleStocks[nextIdx];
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
