/**
 * Strict TypeScript ambient declarations for Adobe Photoshop UXP (manifestVersion 5, PS 24.4+).
 * Covers `photoshop` (`app`, `core`, `action`, `imaging`, `constants`), `uxp`, and UXP `<webview>`.
 */

declare module 'photoshop' {
  export interface PhotoshopRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }

  export interface PhotoshopTargetSize {
    width?: number;
    height?: number;
  }

  export interface PhotoshopImageDataGetDataOptions {
    chunky?: boolean;
    fullRange?: boolean;
  }

  export interface PhotoshopImageData {
    readonly width: number;
    readonly height: number;
    readonly components: number;
    readonly componentSize: 8 | 16 | 32;
    readonly colorSpace: string;
    readonly colorProfile?: string;
    readonly chunky: boolean;
    readonly hasAlpha: boolean;
    getData(options?: PhotoshopImageDataGetDataOptions): Promise<Uint8Array | Uint16Array | Float32Array>;
    dispose(): void;
  }

  export interface GetPixelsOptions {
    documentID?: number;
    layerID?: number;
    sourceBounds?: PhotoshopRect;
    targetSize?: PhotoshopTargetSize;
    componentSize?: 8 | 16 | 32;
    applyAlpha?: boolean;
    colorSpace?: 'RGB' | 'Grayscale' | 'Lab';
    colorProfile?: string;
  }

  export interface GetPixelsResult {
    imageData: PhotoshopImageData;
    sourceBounds: PhotoshopRect;
  }

  export interface PutPixelsOptions {
    documentID?: number;
    layerID: number;
    imageData: PhotoshopImageData;
    targetBounds?: {
      left: number;
      top: number;
      right?: number;
      bottom?: number;
    };
    replace?: boolean;
    commandName?: string;
  }

  export interface CreateImageDataFromBufferOptions {
    width: number;
    height: number;
    components: number;
    colorSpace: 'RGB' | 'Grayscale' | 'Lab';
    componentSize?: 8 | 16 | 32;
    chunky?: boolean;
    colorProfile?: string;
  }

  export interface PhotoshopImaging {
    getPixels(options: GetPixelsOptions): Promise<GetPixelsResult>;
    putPixels(options: PutPixelsOptions): Promise<void>;
    createImageDataFromBuffer(
      buffer: Uint8Array | Uint16Array | Float32Array,
      options: CreateImageDataFromBufferOptions,
    ): Promise<PhotoshopImageData>;
  }

  export interface ExecutionContextHostControl {
    suspendHistory(options: { documentID: number; name: string }): Promise<unknown>;
    resumeHistory(suspensionID: unknown, commit?: boolean): Promise<void>;
  }

  export interface ExecutionContext {
    readonly isCancelled: boolean;
    onCancel?: () => void;
    reportProgress(options: {
      value?: number;
      commandName?: string;
    }): void;
    readonly hostControl: ExecutionContextHostControl;
  }

  export interface ExecuteAsModalOptions {
    commandName: string;
    interactive?: boolean;
    descriptor?: Record<string, unknown>;
  }

  export interface PhotoshopCore {
    executeAsModal<T>(
      targetFunction: (executionContext: ExecutionContext, descriptor?: Record<string, unknown>) => Promise<T> | T,
      options: ExecuteAsModalOptions,
    ): Promise<T>;
  }

  export type ActionDescriptor = Record<string, unknown>;

  export interface BatchPlayOptions {
    synchronousExecution?: boolean;
    modalBehavior?: 'execute' | 'wait' | 'fail';
    historyStateInfo?: {
      name: string;
      target: ActionDescriptor;
    };
  }

  export type NotificationListener = (event: string, descriptor: ActionDescriptor) => void;

  export interface PhotoshopAction {
    batchPlay(commands: ActionDescriptor[], options?: BatchPlayOptions): Promise<ActionDescriptor[]>;
    addNotificationListener(events: string[], callback: NotificationListener): Promise<void>;
    removeNotificationListener(events: string[], callback: NotificationListener): Promise<void>;
  }

  export interface PhotoshopLayer {
    readonly id: number;
    name: string;
    visible: boolean;
    opacity: number;
    readonly kind?: string | number;
    readonly isBackgroundLayer?: boolean;
    readonly allLocked?: boolean;
    readonly pixelsLocked?: boolean;
  }

  export interface PhotoshopDocument {
    readonly id: number;
    readonly title: string;
    readonly width: number;
    readonly height: number;
    readonly resolution: number;
    readonly bitsPerChannel: number | string;
    readonly mode?: string;
    readonly colorProfileName?: string;
    readonly activeLayers: PhotoshopLayer[];
    readonly layers: PhotoshopLayer[];
    createLayer(options?: {
      name?: string;
      opacity?: number;
      blendMode?: string;
    }): Promise<PhotoshopLayer | null>;
  }

  export interface PhotoshopApp {
    readonly activeDocument: PhotoshopDocument | null;
    readonly documents: PhotoshopDocument[];
  }

  export const app: PhotoshopApp;
  export const core: PhotoshopCore;
  export const action: PhotoshopAction;
  export const imaging: PhotoshopImaging;
}

declare module 'uxp' {
  export interface UxpEntrypointPanel {
    show?: (event?: unknown) => void | Promise<void>;
    hide?: (event?: unknown) => void | Promise<void>;
    destroy?: () => void | Promise<void>;
    invokeMenu?: (id: string) => void | Promise<void>;
  }

  export interface UxpEntrypoints {
    setup(config: {
      panels?: Record<string, UxpEntrypointPanel>;
      commands?: Record<string, () => void | Promise<void>>;
    }): void;
  }

  export interface UxpHostInfo {
    readonly name: string;
    readonly version: string;
    readonly uiLocale?: string;
  }

  export const entrypoints: UxpEntrypoints;
  export const host: UxpHostInfo;
  export const versions: {
    uxp: string;
    plugin?: string;
  };
}

/**
 * UXP `<webview>` DOM element interface (available in UXP host document).
 */
interface UxpWebViewMessageEvent extends Event {
  readonly message: unknown;
}

interface UxpWebViewLoadErrorEvent extends Event {
  readonly url?: string;
  readonly code?: number;
  readonly message?: string;
}

interface UxpWebViewElement extends HTMLElement {
  src: string;
  postMessage(message: unknown, targetOrigin?: string): void;
  addEventListener(type: 'message', listener: (ev: UxpWebViewMessageEvent) => void): void;
  addEventListener(type: 'loadstart' | 'loadstop', listener: (ev: Event) => void): void;
  addEventListener(type: 'loaderror', listener: (ev: UxpWebViewLoadErrorEvent) => void): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
}
