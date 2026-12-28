import { COLOR_SPACE_LIST } from '../../shared/colorSpaces';
import type { ColorSpaceId, DarkroomParams, FilmFormat } from '../../shared/types';
import { getFilmStock } from '../../stocks/index';

export interface DarkroomDrawerOptions {
  initialParams: DarkroomParams;
  onChange: (patch: Partial<DarkroomParams>) => void;
}

interface SliderBinding {
  input: HTMLInputElement;
  valEl: HTMLSpanElement;
  format: (v: number) => string;
  key: keyof DarkroomParams;
  defaultValue: number;
}

/**
 * Collapsible accordion darkroom fine-tuning drawer.
 * All three sections start collapsed by default to keep the enlarger workspace uncluttered.
 */
export class DarkroomDrawer {
  readonly element: HTMLElement;
  private readonly sliders: SliderBinding[] = [];
  private readonly accordions = new Map<string, HTMLElement>();
  private readonly formatButtons = new Map<FilmFormat, HTMLButtonElement>();
  private readonly inputCsSelect: HTMLSelectElement;
  private readonly outputCsSelect: HTMLSelectElement;
  private readonly halationToggle: HTMLButtonElement;
  private readonly halationSliders: HTMLInputElement[] = [];
  private readonly borderToggle: HTMLButtonElement;
  private params: DarkroomParams;
  private readonly onChange: (patch: Partial<DarkroomParams>) => void;

  constructor(options: DarkroomDrawerOptions) {
    this.params = { ...options.initialParams };
    this.onChange = options.onChange;

    this.element = document.createElement('div');
    this.element.className = 'dk-drawer';
    this.element.setAttribute('aria-label', 'Darkroom Fine-Tuning Controls');

    // ------------------------------------------------------------------
    // Section 1: Development (显影)
    // ------------------------------------------------------------------
    const dev = this.createAccordion('development', 'DEV', '显影');
    this.addSlider(dev.body, {
      label: '冷暖色温',
      key: 'temperature',
      min: -1.0,
      max: 1.0,
      step: 0.01,
      defaultValue: 0,
      className: 'dk-slider-temp',
      format: (v) => {
        const n = Math.round(v * 100);
        if (n === 0) return '0';
        return n > 0 ? `暖 +${n}` : `冷 ${n}`;
      },
    });
    this.addSlider(dev.body, {
      label: '对比度',
      key: 'contrast',
      min: -1.0,
      max: 1.0,
      step: 0.01,
      defaultValue: 0,
      format: (v) => {
        const n = Math.round(v * 100);
        return n > 0 ? `+${n}` : `${n}`;
      },
    });
    this.addSlider(dev.body, {
      label: '饱和度',
      key: 'saturation',
      min: -1.0,
      max: 1.0,
      step: 0.01,
      defaultValue: 0,
      format: (v) => {
        const n = Math.round(v * 100);
        return n > 0 ? `+${n}` : `${n}`;
      },
    });
    this.addSlider(dev.body, {
      label: '迫冲 / 迫降',
      key: 'pushPull',
      min: -2.0,
      max: 2.0,
      step: 0.25,
      defaultValue: 0,
      format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`,
    });
    this.addSlider(dev.body, {
      label: '高光柔化',
      key: 'shoulderOffset',
      min: -0.5,
      max: 0.5,
      step: 0.02,
      defaultValue: 0,
      format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`,
    });
    this.addSlider(dev.body, {
      label: '暗部黑位',
      key: 'shadowDMinOffset',
      min: -0.08,
      max: 0.12,
      step: 0.005,
      defaultValue: 0,
      format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(3)}`,
    });

    const colorGrid = document.createElement('div');
    colorGrid.className = 'dk-color-grid';

    const inWrap = document.createElement('div');
    inWrap.className = 'dk-param';
    const inLbl = document.createElement('span');
    inLbl.className = 'dk-param-label';
    inLbl.textContent = '输入色彩空间';
    this.inputCsSelect = this.createColorSpaceSelect('inputColorSpace');
    inWrap.append(inLbl, this.inputCsSelect);

    const outWrap = document.createElement('div');
    outWrap.className = 'dk-param';
    const outLbl = document.createElement('span');
    outLbl.className = 'dk-param-label';
    outLbl.textContent = '输出色彩空间';
    this.outputCsSelect = this.createColorSpaceSelect('outputColorSpace');
    outWrap.append(outLbl, this.outputCsSelect);

    colorGrid.append(inWrap, outWrap);
    dev.body.appendChild(colorGrid);

    // ------------------------------------------------------------------
    // Section 2: Optics (光学)
    // ------------------------------------------------------------------
    const optics = this.createAccordion('optics', 'OPT', '光学');

    const toggleRow = document.createElement('div');
    toggleRow.className = 'dk-param-row';
    const toggleLabel = document.createElement('span');
    toggleLabel.className = 'dk-param-label';
    toggleLabel.textContent = '高光光晕';
    this.halationToggle = document.createElement('button');
    this.halationToggle.type = 'button';
    this.halationToggle.className = 'dk-toggle';
    this.halationToggle.setAttribute('role', 'switch');
    this.halationToggle.setAttribute('aria-label', '开关高光光晕');
    const knob = document.createElement('span');
    knob.className = 'dk-toggle-knob';
    this.halationToggle.appendChild(knob);
    this.halationToggle.addEventListener('click', () => {
      const next = !this.params.halationEnabled;
      this.params.halationEnabled = next;
      this.syncHalationToggle();
      this.onChange({ halationEnabled: next });
    });
    toggleRow.append(toggleLabel, this.halationToggle);
    optics.body.appendChild(toggleRow);

    this.halationSliders.push(
      this.addSlider(optics.body, {
        label: '光晕强度',
        key: 'halationIntensityScale',
        min: 0.0,
        max: 2.5,
        step: 0.05,
        defaultValue: 1.0,
        format: (v) => `${Math.round(v * 100)}%`,
      }),
      this.addSlider(optics.body, {
        label: '光晕范围',
        key: 'halationRadiusScale',
        min: 0.25,
        max: 2.5,
        step: 0.05,
        defaultValue: 1.0,
        format: (v) => `${v.toFixed(2)}×`,
      }),
      this.addSlider(optics.body, {
        label: '光晕阈值',
        key: 'halationThresholdOffset',
        min: -0.4,
        max: 0.8,
        step: 0.02,
        defaultValue: 0.0,
        format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`,
      }),
    );

    this.addSlider(optics.body, {
      label: '柔光',
      key: 'bloomScale',
      min: 0.0,
      max: 2.5,
      step: 0.05,
      defaultValue: 1.0,
      format: (v) => `${Math.round(v * 100)}%`,
    });
    this.addSlider(optics.body, {
      label: '暗角',
      key: 'vignetteScale',
      min: 0.0,
      max: 2.0,
      step: 0.05,
      defaultValue: 1.0,
      format: (v) => `${Math.round(v * 100)}%`,
    });
    this.addSlider(optics.body, {
      label: '镜头柔化',
      key: 'mtfSoftnessScale',
      min: 0.0,
      max: 2.0,
      step: 0.05,
      defaultValue: 1.0,
      format: (v) => `${Math.round(v * 100)}%`,
    });

    const borderRow = document.createElement('div');
    borderRow.className = 'dk-param-row';
    const borderLabel = document.createElement('span');
    borderLabel.className = 'dk-param-label';
    borderLabel.textContent = '胶片扫描边框';
    this.borderToggle = document.createElement('button');
    this.borderToggle.type = 'button';
    this.borderToggle.className = 'dk-toggle';
    this.borderToggle.dataset.paramKey = 'filmBorderEnabled';
    this.borderToggle.setAttribute('role', 'switch');
    this.borderToggle.setAttribute('aria-label', '开关胶片扫描边框');
    const borderKnob = document.createElement('span');
    borderKnob.className = 'dk-toggle-knob';
    this.borderToggle.appendChild(borderKnob);
    this.borderToggle.addEventListener('click', () => {
      const next = !this.params.filmBorderEnabled;
      this.params.filmBorderEnabled = next;
      this.syncBorderToggle();
      this.onChange({ filmBorderEnabled: next });
    });
    borderRow.append(borderLabel, this.borderToggle);
    optics.body.appendChild(borderRow);

    // ------------------------------------------------------------------
    // Section 3: Grain (颗粒)
    // ------------------------------------------------------------------
    const grain = this.createAccordion('grain', 'GRN', '颗粒');
    this.addSlider(grain.body, {
      label: '颗粒强度',
      key: 'grainIntensityScale',
      min: 0.0,
      max: 2.5,
      step: 0.05,
      defaultValue: 1.0,
      format: (v) => `${Math.round(v * 100)}%`,
    });

    const formatParam = document.createElement('div');
    formatParam.className = 'dk-param';
    const formatLbl = document.createElement('span');
    formatLbl.className = 'dk-param-label';
    formatLbl.textContent = '胶片画幅';

    const seg = document.createElement('div');
    seg.className = 'dk-segmented';
    seg.setAttribute('role', 'radiogroup');
    const formats: Array<{ id: FilmFormat; label: string; title: string }> = [
      { id: '135', label: '135', title: '135 全画幅' },
      { id: 'half-frame', label: '半格', title: '半格画幅（颗粒更粗）' },
      { id: '120', label: '120', title: '120 中画幅（颗粒更细腻）' },
    ];
    for (const item of formats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dk-seg-btn';
      btn.textContent = item.label;
      btn.title = item.title;
      btn.dataset.filmFormat = item.id;
      btn.addEventListener('click', () => {
        this.params.filmFormat = item.id;
        this.syncFormatButtons();
        this.onChange({ filmFormat: item.id });
      });
      this.formatButtons.set(item.id, btn);
      seg.appendChild(btn);
    }
    formatParam.append(formatLbl, seg);
    grain.body.appendChild(formatParam);

    this.element.append(dev.root, optics.root, grain.root);
    this.update(options.initialParams);
  }

  update(params: DarkroomParams): void {
    this.params = { ...params };
    const isMono = getFilmStock(params.stockId).isMonochrome;
    for (const binding of this.sliders) {
      const raw = params[binding.key];
      const numVal = typeof raw === 'number' && Number.isFinite(raw) ? raw : binding.defaultValue;
      binding.input.value = String(numVal);
      if (binding.key === 'saturation' && isMono) {
        binding.input.disabled = true;
        binding.input.title = '黑白胶卷不适用饱和度';
        binding.valEl.textContent = '黑白';
        binding.valEl.style.opacity = '0.45';
        binding.valEl.title = '黑白胶卷不适用饱和度';
      } else {
        if (binding.key === 'saturation') {
          binding.input.disabled = false;
          binding.input.title = '';
          binding.valEl.style.opacity = '';
          binding.valEl.title = '双击归零';
        }
        binding.valEl.textContent = binding.format(numVal);
      }
    }
    this.inputCsSelect.value = params.inputColorSpace;
    this.outputCsSelect.value = params.outputColorSpace;
    this.syncHalationToggle();
    this.syncBorderToggle();
    this.syncFormatButtons();
  }

  setSectionOpen(id: 'development' | 'optics' | 'grain', open: boolean): void {
    const el = this.accordions.get(id);
    if (!el) return;
    el.classList.toggle('open', open);
    const trigger = el.querySelector('.dk-accordion-trigger');
    trigger?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  setAllOpen(open: boolean): void {
    for (const key of this.accordions.keys()) {
      this.setSectionOpen(key as 'development' | 'optics' | 'grain', open);
    }
  }

  private createAccordion(
    id: string,
    code: string,
    label: string,
  ): { root: HTMLElement; body: HTMLElement } {
    const root = document.createElement('section');
    root.className = 'dk-accordion';
    root.dataset.section = id;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'dk-accordion-trigger';
    trigger.setAttribute('aria-expanded', 'false');

    const titleWrap = document.createElement('span');
    titleWrap.className = 'dk-accordion-title';

    const codeEl = document.createElement('span');
    codeEl.className = 'dk-accordion-code';
    codeEl.textContent = code;

    const textEl = document.createElement('span');
    textEl.textContent = label;

    titleWrap.append(codeEl, textEl);

    const chevron = document.createElement('span');
    chevron.className = 'dk-accordion-chevron';
    chevron.textContent = '▸';

    trigger.append(titleWrap, chevron);

    const body = document.createElement('div');
    body.className = 'dk-accordion-body';

    trigger.addEventListener('click', () => {
      const nextOpen = !root.classList.contains('open');
      root.classList.toggle('open', nextOpen);
      trigger.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    root.append(trigger, body);
    this.accordions.set(id, root);
    return { root, body };
  }

  private addSlider(
    container: HTMLElement,
    cfg: {
      label: string;
      key: keyof DarkroomParams;
      min: number;
      max: number;
      step: number;
      defaultValue: number;
      className?: string;
      format: (v: number) => string;
    },
  ): HTMLInputElement {
    const wrap = document.createElement('div');
    wrap.className = 'dk-param';

    const row = document.createElement('div');
    row.className = 'dk-param-row';

    const lbl = document.createElement('span');
    lbl.className = 'dk-param-label';
    lbl.textContent = cfg.label;

    const valEl = document.createElement('span');
    valEl.className = 'dk-param-val';
    valEl.title = '双击归零';

    const input = document.createElement('input');
    input.type = 'range';
    input.className = cfg.className ? `dk-slider ${cfg.className}` : 'dk-slider';
    input.min = String(cfg.min);
    input.max = String(cfg.max);
    input.step = String(cfg.step);
    input.dataset.paramKey = String(cfg.key);

    const commitSlider = () => {
      if (input.disabled) return;
      const v = Number(input.value);
      valEl.textContent = cfg.format(v);
      (this.params as unknown as Record<string, unknown>)[cfg.key] = v;
      this.onChange({ [cfg.key]: v } as Partial<DarkroomParams>);
    };

    input.addEventListener('input', commitSlider);
    input.addEventListener('change', commitSlider);

    valEl.addEventListener('dblclick', () => {
      if (input.disabled) return;
      input.value = String(cfg.defaultValue);
      valEl.textContent = cfg.format(cfg.defaultValue);
      (this.params as unknown as Record<string, unknown>)[cfg.key] = cfg.defaultValue;
      this.onChange({ [cfg.key]: cfg.defaultValue } as Partial<DarkroomParams>);
    });

    row.append(lbl, valEl);
    wrap.append(row, input);
    container.appendChild(wrap);

    this.sliders.push({
      input,
      valEl,
      format: cfg.format,
      key: cfg.key,
      defaultValue: cfg.defaultValue,
    });
    return input;
  }

  private createColorSpaceSelect(key: 'inputColorSpace' | 'outputColorSpace'): HTMLSelectElement {
    const select = document.createElement('select');
    select.className = 'dk-select';
    select.dataset.paramKey = key;
    for (const cs of COLOR_SPACE_LIST) {
      const opt = document.createElement('option');
      opt.value = cs.id;
      opt.textContent = cs.shortLabel;
      select.appendChild(opt);
    }
    select.addEventListener('change', () => {
      const value = select.value as ColorSpaceId;
      this.params[key] = value;
      this.onChange({ [key]: value });
    });
    return select;
  }

  private syncHalationToggle(): void {
    const on = this.params.halationEnabled;
    this.halationToggle.classList.toggle('on', on);
    this.halationToggle.setAttribute('aria-checked', on ? 'true' : 'false');
    for (const slider of this.halationSliders) {
      slider.disabled = !on;
    }
  }

  private syncBorderToggle(): void {
    const on = Boolean(this.params.filmBorderEnabled);
    this.borderToggle.classList.toggle('on', on);
    this.borderToggle.setAttribute('aria-checked', on ? 'true' : 'false');
  }

  private syncFormatButtons(): void {
    for (const [id, btn] of this.formatButtons.entries()) {
      btn.classList.toggle('active', id === this.params.filmFormat);
    }
  }
}
