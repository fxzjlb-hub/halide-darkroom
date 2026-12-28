/**
 * Halide Darkroom — Native WebGL2 Physical Film Engine Public Exports
 */

export {
  FilmBorderRenderer,
  notchStyleToFloat,
  type FilmBorderTextures,
} from './FilmBorderRenderer';

export {
  FramebufferPool,
  KAWASE_LEVELS,
  computePyramidLevelSize,
  type FramebufferFormatConfig,
  type RenderTarget,
} from './FramebufferPool';

export {
  HistogramAnalyzer,
  type HistogramAnalyzerOptions,
} from './HistogramAnalyzer';

export {
  WebGLFilmEngine,
  type CompareMode,
  type EngineOptions,
  type PreviewRenderOptions,
} from './WebGLFilmEngine';

export {
  TiledExporter,
  ExportCancelledError,
  extractSubBuffer,
  type StitchedExportResult,
  type StreamedExportOptions,
  type StreamedExportSummary,
  type TiledExportOptions,
} from './TiledExporter';

export { SHADERS, SHADER_UNIFORMS, type ShaderKey } from './shaders';
