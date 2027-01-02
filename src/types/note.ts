export interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  /** Optional stylus barrel rotation in degrees [0..359] (e.g. Wacom Art Pen, Apple Pencil Pro) */
  twist?: number;
  t: number;
}

export type PenTool = 'ballpoint' | 'fountain' | 'pencil' | 'highlighter';
export type ActiveTool =
  | PenTool
  | 'eraser'
  | 'lasso'
  | 'snip'
  | 'text'
  | 'pan'
  | 'laser'
  | 'tape'
  | 'shape';
export type ShapePresetKind =
  | 'line'
  | 'arrow'
  | 'doubleArrow'
  | 'rectangle'
  | 'roundedRect'
  | 'circle'
  | 'ellipse'
  | 'triangle'
  | 'rightTriangle'
  | 'diamond'
  | 'star';
export type EraserMode = 'stroke' | 'partial' | 'highlighter';
export type ScratchOutSensitivity = 'strict' | 'balanced' | 'sensitive';
export type TextFontFamily = 'sans' | 'mono' | 'serif';

export type PaperTemplate =
  | 'blank'
  | 'ruled'
  | 'grid'
  | 'dot'
  | 'cornell'
  | 'isometric'
  | 'music'
  | 'two-column'
  | 'weekly'
  | 'hanzi'
  | 'engineering';
export type PageSize = 'a4' | 'letter' | 'wide' | 'infinite';

export const PAGE_DIMENSIONS: Record<PageSize, { width: number; height: number; label: string }> = {
  a4: { width: 794, height: 1123, label: 'A4 Dọc (794 × 1123)' },
  letter: { width: 816, height: 1056, label: 'Letter (816 × 1056)' },
  wide: { width: 1123, height: 794, label: 'A4 Ngang (1123 × 794)' },
  infinite: { width: 1600, height: 2000, label: 'Canvas mở rộng (1600 × 2000+)' },
};

export interface ShapeData {
  kind:
    | 'line'
    | 'arrow'
    | 'doubleArrow'
    | 'circle'
    | 'ellipse'
    | 'rectangle'
    | 'triangle'
    | 'diamond'
    | 'polygon';
  points: { x: number; y: number }[];
  cx?: number;
  cy?: number;
  rx?: number;
  ry?: number;
  rotation?: number;
  dashed?: boolean;
  fillOpacity?: number;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Stroke {
  id: string;
  tool: PenTool;
  color: string;
  size: number;
  opacity: number;
  points: StrokePoint[];
  bbox: BBox;
  shape?: ShapeData;
  usePressure?: boolean;
  /** Recording ID active when this stroke was drawn (Time-Synced Ink) */
  audioRecordingId?: string;
  /** Milliseconds elapsed from the start of audioRecordingId when this stroke began */
  audioOffsetMs?: number;
}

export type MermaidThemeOption = 'auto' | 'dark' | 'default' | 'forest' | 'neutral';
export type MermaidCurveOption = 'basis' | 'linear' | 'stepAfter';

export interface MermaidOptions {
  fontSize?: number;
  padding?: number;
  scale?: number;
  wrappingWidth?: number;
  nodeSpacing?: number;
  rankSpacing?: number;
  curve?: MermaidCurveOption;
  theme?: MermaidThemeOption;
}

export interface TextBlock {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  content: string;
  fontSize: number;
  fontFamily?: TextFontFamily;
  color: string;
  bgColor: string;
  locked?: boolean;
  mermaidOptions?: MermaidOptions;
}

export interface PdfClipRegion {
  pageIndex: number;
  sourcePageWidth: number;
  sourcePageHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageCropRect {
  /** Normalized 0..1 source rectangle fractions */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageBlock {
  id: string;
  assetId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked?: boolean;
  opacity?: number;
  rotation?: number;
  smartDarkInvert?: boolean;
  pdfClip?: PdfClipRegion;
  crop?: ImageCropRect;
}

export interface AudioRecording {
  id: string;
  assetId: string;
  name: string;
  startedAt: number;
  durationMs: number;
}

export interface TapeBlock {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  revealed?: boolean;
}

export interface Page {
  id: string;
  width: number;
  height: number;
  template: PaperTemplate;
  lineSpacing: number;
  bookmarked?: boolean;
  bookmarkTitle?: string;
  customTemplateAssetId?: string;
  pdfAssetId?: string;
  pdfPageIndex?: number;
  strokes: Stroke[];
  textBlocks: TextBlock[];
  imageBlocks: ImageBlock[];
  tapeBlocks?: TapeBlock[];
  audioRecordings?: AudioRecording[];
  ocrText?: string;
  ocrFingerprint?: string;
}

export interface Notebook {
  id: string;
  title: string;
  folderId: string | null;
  tags: string[];
  coverColor: string;
  defaultTemplate: PaperTemplate;
  defaultPageSize: PageSize;
  defaultLineSpacing?: number;
  starred: boolean;
  createdAt: number;
  updatedAt: number;
  pages: Page[];
  conflictOfNotebookId?: string;
  trashedAt?: number;
}

export interface Folder {
  id: string;
  name: string;
  color: string;
  parentId?: string | null;
  createdAt: number;
}

export interface AssetRecord {
  id: string;
  mimeType: string;
  name: string;
  blob: Blob;
  createdAt: number;
  sha256?: string;
}

export interface ToolConfig {
  color: string;
  size: number;
  opacity: number;
}

export interface PenPreset {
  id: string;
  name: string;
  tool: PenTool;
  color: string;
  size: number;
  opacity: number;
}

export interface CustomStamp {
  id: string;
  name: string;
  width: number;
  height: number;
  strokes: Stroke[];
  createdAt: number;
}

export interface CustomPaperTemplate {
  id: string;
  name: string;
  /** IndexedDB binary asset ID storing the background template image */
  assetId: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface RulerState {
  visible: boolean;
  x: number;
  y: number;
  angle: number;
  length: number;
}

export interface SelectionState {
  pageId: string;
  strokeIds: string[];
  textIds: string[];
  imageIds: string[];
  bbox: BBox;
}
