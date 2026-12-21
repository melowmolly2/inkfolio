import { getLocaleCode, type Language } from '../i18n/translations';

export interface LandingCopy {
  metaTitle: string;
  navFeatures: string;
  navGestures: string;
  navSync: string;
  navDownload: string;
  openWeb: string;
  githubAria: string;
  themeButton: string;
  themeSystem: string;
  languageButton: string;

  heroBadge: string;
  heroTitle: string;
  heroDesc: string;
  downloadDesktop: string;
  microsoftStore: string;
  heroImgAlt: string;

  featuresHeading: string;
  featuresSub: string;
  feat1Title: string;
  feat1Desc: string;
  feat2Title: string;
  feat2Desc: string;
  feat3Title: string;
  feat3Desc: string;
  feat4Title: string;
  feat4Desc: string;
  feat4ImgAlt: string;
  feat5Title: string;
  feat5Desc: string;
  feat6Title: string;
  feat6Desc: string;

  gesturesHeading: string;
  gesturesSub: string;
  gesture1Title: string;
  gesture1Desc: string;
  gesture2Title: string;
  gesture2Desc: string;
  gesture3Title: string;
  gesture3Desc: string;
  themesLiveHint: string;

  syncHeading: string;
  sync1Title: string;
  sync1Desc: string;
  sync2Title: string;
  sync2Desc: string;
  sync3Title: string;
  sync3Desc: string;

  ctaTitle: string;
  ctaDesc: string;
  viewSource: string;
  wingetLabel: string;
  copied: string;
  copy: string;
  footerWebApp: string;
}

const en: LandingCopy = {
  metaTitle: 'InkFolio — Lightweight Handwriting Notebook for Desktop, Android & Web',
  navFeatures: 'Features',
  navGestures: 'Gestures & Themes',
  navSync: 'Sync & Privacy',
  navDownload: 'Download',
  openWeb: 'Open Web App',
  githubAria: 'GitHub Repository',
  themeButton: 'Theme',
  themeSystem: 'System (Auto)',
  languageButton: 'Language',

  heroBadge: '16 Languages · 11 Themes · Local-First',
  heroTitle: 'Natural handwriting, ultra-light on every page.',
  heroDesc:
    'Fluid stylus note-taking inspired by Microsoft Journal — with Multi-tab & Split View, PDF Outline & text search, Markdown/KaTeX math, WebDAV sync, and Handwriting OCR.',
  downloadDesktop: 'Download Desktop',
  microsoftStore: 'Microsoft Store',
  heroImgAlt: 'InkFolio handwriting workspace with a stylus on a tablet',

  featuresHeading: 'As simple as a paper notebook, built for serious study',
  featuresSub:
    'Everything you need for daily notes, lectures, and STEM problem-solving in a calm, ad-free, zero-lag workspace.',
  feat1Title: '4 expressive pens with pressure & tilt',
  feat1Desc:
    'Ballpoint, Fountain, Pencil, and Highlighter powered by 240Hz coalesced input, stylus tail-eraser, smart palm rejection, interactive ruler, and 1-click math stamps.',
  feat2Title: 'Tiny ~6.6 MB Tauri v2 desktop app',
  feat2Desc:
    'Instant startup, low RAM footprint, and smooth 60+ FPS Path2D-cached canvas on Windows, macOS, Linux, Android, and Web PWA.',
  feat3Title: 'Markdown, KaTeX Math & Handwriting OCR',
  feat3Desc:
    'Mix typed Markdown & KaTeX equations with ink. Convert handwritten notes or math formulas to Text/LaTeX via local Ollama (100% offline), Gemini, or OpenAI.',
  feat4Title: 'PDF Annotation, Outline (TOC) & Full-Text Search',
  feat4Desc:
    'Annotate multi-page PDFs, jump through hierarchical PDF outlines, search original PDF text & OCR index via Ctrl+K, and export crisp PDF, PNG, or vector SVG.',
  feat4ImgAlt: 'Annotating PDFs and writing math formulas in InkFolio',
  feat5Title: 'Multi-tab & Split View side-by-side',
  feat5Desc:
    'Open multiple notebooks in tabs and drag the split divider to read lecture slides or textbooks on one side while handwriting notes on the other.',
  feat6Title: 'Open format interoperability',
  feat6Desc:
    'Import Microsoft Journal (.ink), Xournal++ (.xopp), Excalidraw, InkML, Notability, GoodNotes, Samsung Notes, and export cleanly without vendor lock-in.',

  gesturesHeading: 'Smart gestures & 11 adaptive themes',
  gesturesSub:
    'Stay in flow with direct ink gestures and switch across 11 paper themes plus the Okabe-Ito colorblind-safe ink palette.',
  gesture1Title: 'Instant Scratch-out',
  gesture1Desc:
    'Scribble back and forth 3 times over any mistake to erase it immediately without switching tools.',
  gesture2Title: 'Hold-to-Shape snapping',
  gesture2Desc:
    'Draw a line, arrow, circle, triangle, or rectangle and pause briefly to snap it into clean geometry.',
  gesture3Title: '11 Themes & Smart Ink Adaptation',
  gesture3Desc:
    'Switch between Light, Sepia, Matcha, Catppuccin, Charcoal, OLED, Dracula, Monokai, Nord, and High Contrast — dark ink automatically adapts for readability.',
  themesLiveHint: 'Try any theme live on this page:',

  syncHeading: 'Local-first storage & cross-device sync',
  sync1Title: 'OneDrive & Obsidian Folder Sync',
  sync1Desc:
    'Pick any local folder. InkFolio automatically mirrors lossless .inkfolio.json backups alongside Obsidian-ready .md notes with YAML frontmatter.',
  sync2Title: 'WebDAV Cross-Device Sync',
  sync2Desc:
    'Sync notebooks seamlessly between Windows, macOS, Linux, Android, and Web using your own Nextcloud, OwnCloud, Koofr, or Synology NAS.',
  sync3Title: '100% Private & Offline-First',
  sync3Desc:
    'No mandatory account, no telemetry, no third-party cloud lock-in. All notebooks work completely offline in IndexedDB with 1-click backups.',

  ctaTitle: 'Ready to write with InkFolio?',
  ctaDesc:
    'Install from Microsoft Store, WinGet, or GitHub Releases (Windows, macOS, Linux, Android) — or launch the Web App directly in your browser.',
  viewSource: 'View Source',
  wingetLabel: 'Install on Windows via WinGet:',
  copied: 'Copied',
  copy: 'Copy',
  footerWebApp: 'Web App',
};

const vi: LandingCopy = {
  metaTitle: 'InkFolio — Ứng dụng viết tay siêu nhẹ cho Windows, macOS, Linux, Android & Web',
  navFeatures: 'Tính năng',
  navGestures: 'Cử chỉ & Giao diện',
  navSync: 'Lưu trữ & Đồng bộ',
  navDownload: 'Tải về',
  openWeb: 'Mở bản Web',
  githubAria: 'Mã nguồn GitHub',
  themeButton: 'Giao diện',
  themeSystem: 'Theo hệ thống',
  languageButton: 'Ngôn ngữ',

  heroBadge: '16 ngôn ngữ · 11 giao diện · Local-First',
  heroTitle: 'Viết tay tự nhiên, siêu nhẹ trên mọi trang giấy.',
  heroDesc:
    'Ghi chú bằng bút stylus mượt mà như Microsoft Journal — tích hợp mở nhiều tab & Split View, mục lục & tìm chữ trong PDF, Markdown/KaTeX, đồng bộ WebDAV và OCR chữ viết tay.',
  downloadDesktop: 'Tải bản Desktop',
  microsoftStore: 'Microsoft Store',
  heroImgAlt: 'Không gian viết tay trên máy tính bảng với bút stylus của InkFolio',

  featuresHeading: 'Gọn nhẹ như sổ giấy, mạnh mẽ cho học tập và công việc',
  featuresSub:
    'Mọi công cụ cần thiết cho ghi chú bài giảng, giải toán STEM và đọc tài liệu gói gọn trong giao diện yên tĩnh, không quảng cáo, không độ trễ.',
  feat1Title: '4 ngòi bút phản hồi lực nhấn và độ nghiêng',
  feat1Desc:
    'Bút bi, bút máy thanh đậm, bút chì nghiêng nét và dạ quang 240Hz; hỗ trợ nút tẩy đuôi bút, chống tỳ tay, thước kẻ xoay và stamp hệ trục Oxy/Oxyz.',
  feat2Title: 'Bộ cài Desktop siêu nhẹ ~6.6 MB (Tauri v2)',
  feat2Desc:
    'Khởi động tức thì, ít tốn RAM và render Canvas Path2D mượt 60+ FPS trên Windows, macOS, Linux, Android và Web PWA.',
  feat3Title: 'Markdown, KaTeX & OCR chữ viết tay / công thức',
  feat3Desc:
    'Kết hợp văn bản Markdown + LaTeX song song nét viết tay. Chuyển chữ viết tay & công thức sang Text/KaTeX qua Ollama cục bộ (100% offline), Gemini hoặc OpenAI.',
  feat4Title: 'Chú thích PDF, Mục lục (TOC) & Tìm chữ trong PDF',
  feat4Desc:
    'Viết tay trực tiếp lên PDF nhiều trang, nhảy nhanh theo mục lục PDF, tìm chữ gốc trong PDF & chỉ mục OCR bằng Ctrl+K và xuất PDF/PNG/SVG sắc nét.',
  feat4ImgAlt: 'Ghi chú và đánh dấu trực tiếp trên tài liệu PDF bằng InkFolio',
  feat5Title: 'Mở nhiều tab & Chia đôi màn hình (Split View)',
  feat5Desc:
    'Mở nhiều sổ cùng lúc trên thanh tab và kéo chia đôi màn hình để vừa đọc slide/giáo trình PDF bên phải vừa ghi chú bên trái.',
  feat6Title: 'Tương thích đa định dạng mở, không khóa dữ liệu',
  feat6Desc:
    'Nhập trực tiếp Microsoft Journal (.ink), Xournal++ (.xopp), Excalidraw, InkML, Notability, GoodNotes, Samsung Notes và xuất file linh hoạt.',

  gesturesHeading: 'Cử chỉ thông minh & 11 giao diện thích ứng',
  gesturesSub:
    'Giữ mạch viết liền lạc nhờ cử chỉ trực tiếp trên nét mực, kèm 11 bộ theme giấy và bảng màu Okabe-Ito thân thiện người mù màu.',
  gesture1Title: 'Gạch xóa tức thì (Scratch-out)',
  gesture1Desc:
    'Quệt qua lại ba nhịp trực tiếp lên nét chữ viết sai để xóa ngay lập tức mà không cần chuyển sang công cụ tẩy.',
  gesture2Title: 'Giữ tay nắn hình (Hold-to-Shape)',
  gesture2Desc:
    'Vẽ đường thẳng, mũi tên, hình tròn, tam giác hay chữ nhật rồi giữ bút khoảng nửa giây để nét tự nắn thẳng vuông vắn.',
  gesture3Title: '11 Theme & Đảo màu mực thông minh',
  gesture3Desc:
    'Chuyển nhanh giữa Sáng, Sepia, Matcha, Catppuccin, Charcoal, OLED, Dracula, Monokai, Nord và Tương phản cao — nét mực tự động cân sáng rõ nét.',
  themesLiveHint: 'Thử trực tiếp giao diện ngay trên trang này:',

  syncHeading: 'Lưu trữ cục bộ & Đồng bộ đa thiết bị',
  sync1Title: 'Đồng bộ thư mục OneDrive & Obsidian',
  sync1Desc:
    'Chọn bất kỳ thư mục nào trên máy tính để tự động lưu song song bản gốc .inkfolio.json và ghi chú .md có YAML frontmatter cho Obsidian.',
  sync2Title: 'Đồng bộ đám mây qua WebDAV',
  sync2Desc:
    'Đồng bộ sổ tay 2 chiều giữa Windows, macOS, Linux, Android và Web qua máy chủ Nextcloud, OwnCloud, Koofr hoặc Synology NAS của riêng bạn.',
  sync3Title: 'Riêng tư tuyệt đối & Hoạt động Offline',
  sync3Desc:
    'Không bắt đăng nhập tài khoản, không đẩy dữ liệu lên máy chủ bên thứ ba. Mọi sổ tay lưu an toàn trong IndexedDB và sao lưu một chạm.',

  ctaTitle: 'Sẵn sàng trải nghiệm InkFolio ngay hôm nay',
  ctaDesc:
    'Cài đặt từ Microsoft Store, WinGet hoặc GitHub Releases (Windows, macOS, Linux, Android), hoặc mở trực tiếp phiên bản Web ngay trên trình duyệt.',
  viewSource: 'Xem mã nguồn',
  wingetLabel: 'Cài nhanh trên Windows bằng WinGet:',
  copied: 'Đã sao chép',
  copy: 'Sao chép',
  footerWebApp: 'Ứng dụng Web',
};

const ja: Partial<LandingCopy> = {
  metaTitle: 'InkFolio — 軽量・高応答な手書きノートアプリ (Windows / macOS / Linux / Android / Web)',
  navFeatures: '機能',
  navGestures: 'ジェスチャー & テーマ',
  navSync: '同期 & プライバシー',
  navDownload: 'ダウンロード',
  openWeb: 'Web版を開く',
  themeButton: 'テーマ',
  themeSystem: 'システム連動',
  languageButton: '言語',
  heroBadge: '16言語 · 11テーマ · ローカルファースト',
  heroTitle: '紙のように自然で、驚くほど軽快な手書きノート。',
  heroDesc:
    'スタイラス対応の滑らかな書き心地に、複数タブ・画面分割、PDF目次＆本文検索、Markdown/KaTeX数式、WebDAV同期、手書きOCRを統合。',
  downloadDesktop: 'デスクトップ版を入手',
  microsoftStore: 'Microsoft Store',
  featuresHeading: '紙ノートの気軽さと、学習・研究に耐える高機能',
  gesturesHeading: '直感的なジェスチャーと11種類のテーマ',
  themesLiveHint: 'このページでテーマをライブ体験：',
  ctaTitle: '今すぐ InkFolio を使い始めよう',
  viewSource: 'ソースコード',
  footerWebApp: 'Webアプリ',
};

const ko: Partial<LandingCopy> = {
  metaTitle: 'InkFolio — 가볍고 빠른 크로스 플랫폼 필기 노트',
  navFeatures: '기능',
  navGestures: '제스처 & 테마',
  navSync: '동기화 & 보안',
  navDownload: '다운로드',
  openWeb: '웹 앱 열기',
  themeButton: '테마',
  themeSystem: '시스템 자동',
  languageButton: '언어',
  heroBadge: '16개 언어 · 11개 테마 · 로컬 우선',
  heroTitle: '종이처럼 자연스럽고, 놀랍도록 가벼운 필기 경험.',
  heroDesc:
    '스타일러스 필압 지원, 멀티 탭 및 화면 분할, PDF 목차·텍스트 검색, Markdown/KaTeX 수식, WebDAV 동기화 및 손글씨 OCR까지 모두 담았습니다.',
  downloadDesktop: '데스크톱 다운로드',
  microsoftStore: 'Microsoft Store',
  featuresHeading: '종이 노트의 간편함, 학습을 위한 강력한 도구',
  gesturesHeading: '스마트 제스처와 11가지 적응형 테마',
  themesLiveHint: '이 페이지에서 테마를 바로 체험해보세요:',
  ctaTitle: '지금 InkFolio를 시작해 보세요',
  viewSource: '소스 보기',
  footerWebApp: '웹 앱',
};

const zh: Partial<LandingCopy> = {
  metaTitle: 'InkFolio — 轻量、流畅的跨平台手写笔记本',
  navFeatures: '功能特性',
  navGestures: '手势与主题',
  navSync: '存储与同步',
  navDownload: '下载',
  openWeb: '打开网页版',
  themeButton: '主题',
  themeSystem: '跟随系统',
  languageButton: '语言',
  heroBadge: '16 种语言 · 11 套主题 · 本地优先',
  heroTitle: '自然顺滑的手写体验，轻盈覆盖每一页。',
  heroDesc:
    '支持压感手写笔、多标签页与分屏对照、PDF 目录与全文检索、Markdown/KaTeX 公式、WebDAV 跨设备同步与手写 OCR。',
  downloadDesktop: '下载桌面版',
  microsoftStore: 'Microsoft Store',
  featuresHeading: '如纸本般轻巧，为高效学习与科研而生',
  gesturesHeading: '智能手势与 11 套自适应主题',
  themesLiveHint: '在此页面实时预览主题：',
  ctaTitle: '立即体验 InkFolio',
  viewSource: '查看源码',
  footerWebApp: '网页版',
};

const es: Partial<LandingCopy> = {
  navFeatures: 'Funciones',
  navGestures: 'Gestos y Temas',
  navSync: 'Sincronización',
  navDownload: 'Descargar',
  openWeb: 'Abrir App Web',
  themeButton: 'Tema',
  themeSystem: 'Sistema (Auto)',
  languageButton: 'Idioma',
  heroBadge: '16 idiomas · 11 temas · Local-First',
  heroTitle: 'Escritura a mano natural y ultraligera en cada página.',
  downloadDesktop: 'Descargar Escritorio',
  themesLiveHint: 'Prueba cualquier tema en vivo en esta página:',
  ctaTitle: '¿Listo para escribir con InkFolio?',
  viewSource: 'Ver código',
};

const fr: Partial<LandingCopy> = {
  navFeatures: 'Fonctionnalités',
  navGestures: 'Gestes & Thèmes',
  navSync: 'Synchro & Privacité',
  navDownload: 'Télécharger',
  openWeb: 'Ouvrir Web App',
  themeButton: 'Thème',
  themeSystem: 'Système (Auto)',
  languageButton: 'Langue',
  heroBadge: '16 langues · 11 thèmes · Local-First',
  heroTitle: 'Écriture manuscrite naturelle et ultra-légère sur chaque page.',
  downloadDesktop: 'Télécharger Desktop',
  themesLiveHint: 'Essayez un thème en direct sur cette page :',
  ctaTitle: 'Prêt à écrire avec InkFolio ?',
  viewSource: 'Code source',
};

const de: Partial<LandingCopy> = {
  navFeatures: 'Funktionen',
  navGestures: 'Gesten & Themes',
  navSync: 'Sync & Datenschutz',
  navDownload: 'Download',
  openWeb: 'Web-App öffnen',
  themeButton: 'Design',
  themeSystem: 'System (Auto)',
  languageButton: 'Sprache',
  heroBadge: '16 Sprachen · 11 Themes · Local-First',
  heroTitle: 'Natürliche Handschrift, ultraleicht auf jeder Seite.',
  downloadDesktop: 'Desktop herunterladen',
  themesLiveHint: 'Theme direkt auf dieser Seite testen:',
  ctaTitle: 'Bereit für InkFolio?',
  viewSource: 'Quellcode',
};

const LANDING_OVERRIDES: Partial<Record<Language, Partial<LandingCopy>>> = {
  vi,
  en,
  ja,
  ko,
  zh,
  es,
  fr,
  de,
};

export function getLandingCopy(lang: Language): LandingCopy {
  const override = LANDING_OVERRIDES[lang];
  if (!override) return en;
  return { ...en, ...override };
}

export function applyLandingLocaleMeta(lang: Language, copy: LandingCopy): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = getLocaleCode(lang);
  document.title = copy.metaTitle;
}
