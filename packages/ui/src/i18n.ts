/**
 * Interface strings, Arabic first.
 *
 * The game's language is Egyptian Arabic and the layout follows it. English is
 * a complete second locale rather than a fallback: every key exists in both, and
 * `tests` fail when one drifts, because a missing key in the shipped language is
 * how a menu ends up half-translated.
 */
export type Locale = "ar" | "en";
export type Direction = "rtl" | "ltr";

export const directionOf = (locale: Locale): Direction => (locale === "ar" ? "rtl" : "ltr");

export interface UiStrings {
  readonly gameTitle: string;
  readonly gameTitleLatin: string;
  readonly loading: string;
  readonly loadingLevel: string;
  readonly loadingAssets: string;
  readonly loadingMaterials: string;
  readonly loadingScene: string;
  readonly begin: string;
  readonly continueGame: string;
  readonly newGame: string;
  readonly settings: string;
  readonly quit: string;
  readonly back: string;
  readonly resume: string;
  readonly restart: string;
  readonly mainMenu: string;
  readonly paused: string;
  readonly menu: string;
  readonly sectionVideo: string;
  readonly qualityFull: string;
  readonly qualityReduced: string;
  readonly qualityOff: string;
  readonly sectionAudio: string;
  readonly sectionControls: string;
  readonly sectionInterface: string;
  readonly sectionAccessibility: string;
  readonly masterVolume: string;
  readonly footsteps: string;
  readonly music: string;
  readonly sensitivity: string;
  readonly invertY: string;
  readonly subtitles: string;
  readonly subtitleSize: string;
  readonly language: string;
  readonly uiScale: string;
  readonly reduceMotion: string;
  readonly highContrast: string;
  readonly on: string;
  readonly off: string;
  readonly apply: string;
  readonly close: string;
  readonly interact: string;
  readonly record: string;
  readonly hudRecorder: string;
  readonly hudSignal: string;
  readonly hudBearing: string;
  readonly hudClips: string;
  readonly hudEcho: string;
  readonly crosshair: string;
  readonly compass: string;
  readonly markerCamp: string;
  readonly markerDig: string;
  readonly millis: string;
  readonly cardinalN: string;
  readonly cardinalNE: string;
  readonly cardinalE: string;
  readonly cardinalSE: string;
  readonly cardinalS: string;
  readonly cardinalSW: string;
  readonly cardinalW: string;
  readonly cardinalNW: string;
  readonly play: string;
  readonly filter: string;
  readonly clip: string;
  readonly empty: string;
  readonly recorderReady: string;
  readonly recorderArming: string;
  readonly recorderRecording: string;
  readonly recorderCaptured: string;
  readonly recorderPlaying: string;
  readonly version: string;
  readonly errorTitle: string;
  readonly errorRuntime: string;
  readonly errorValidation: string;
  readonly errorRetry: string;
  readonly session: string;
}

const AR: UiStrings = {
  gameTitle: "الصدى الأخير",
  gameTitleLatin: "THE LAST ECHO",
  loading: "بيتحمّل",
  loadingLevel: "المستوى",
  loadingAssets: "الملفات",
  loadingMaterials: "المواد",
  loadingScene: "المشهد",
  begin: "ابدأ",
  continueGame: "كمّل",
  newGame: "لعبة جديدة",
  settings: "الإعدادات",
  quit: "اقفل اللعبة",
  back: "رجوع",
  resume: "كمّل اللعب",
  restart: "من الأول",
  mainMenu: "القائمة الرئيسية",
  paused: "وقفة",
  menu: "القائمة",
  sectionVideo: "الصورة",
  qualityFull: "كامل",
  qualityReduced: "مخفّف",
  qualityOff: "مقفول",
  sectionAudio: "الصوت",
  sectionControls: "التحكم",
  sectionInterface: "الواجهة",
  sectionAccessibility: "إمكانية الوصول",
  masterVolume: "الصوت العام",
  footsteps: "الخطوات",
  music: "الموسيقى",
  sensitivity: "حساسية النظر",
  invertY: "اعكس المحور الرأسي",
  subtitles: "الترجمة",
  subtitleSize: "حجم الترجمة",
  language: "اللغة",
  uiScale: "حجم الواجهة",
  reduceMotion: "قلّل الحركة",
  highContrast: "تباين عالي",
  on: "مفتوح",
  off: "مقفول",
  apply: "طبّق",
  close: "أغلق",
  interact: "تفاعل",
  record: "سجّل",
  hudRecorder: "المسجل",
  hudSignal: "الإشارة",
  hudBearing: "الاتجاه",
  hudClips: "المقاطع",
  hudEcho: "الارتداد",
  crosshair: "مؤشر التصويب",
  compass: "البوصلة",
  markerCamp: "المخيم",
  markerDig: "الحفر",
  millis: "مللي",
  cardinalN: "شمال",
  cardinalNE: "شمال شرق",
  cardinalE: "شرق",
  cardinalSE: "جنوب شرق",
  cardinalS: "جنوب",
  cardinalSW: "جنوب غرب",
  cardinalW: "غرب",
  cardinalNW: "شمال غرب",
  play: "شغّل",
  filter: "فلتر",
  clip: "مقطع",
  empty: "فاضي",
  recorderReady: "جاهز",
  recorderArming: "بيستعد",
  recorderRecording: "بيسجّل",
  recorderCaptured: "مسجّل",
  recorderPlaying: "بيشغّل",
  version: "نسخة",
  errorRuntime: "المحرّك ما قدرش يبدأ",
  errorValidation: "المستوى ما عدّاش التحقق",
  errorRetry: "حاول تاني",
  session: "جلسة",
  errorTitle: "اللعبة ما قامتش",
};

const EN: UiStrings = {
  gameTitle: "الصدى الأخير",
  gameTitleLatin: "THE LAST ECHO",
  loading: "Loading",
  loadingLevel: "Level",
  loadingAssets: "Assets",
  loadingMaterials: "Materials",
  loadingScene: "Scene",
  begin: "Begin",
  continueGame: "Continue",
  newGame: "New game",
  settings: "Settings",
  quit: "Quit",
  back: "Back",
  resume: "Resume",
  restart: "Restart",
  mainMenu: "Main menu",
  paused: "Paused",
  menu: "Menu",
  sectionVideo: "Video",
  qualityFull: "Full",
  qualityReduced: "Reduced",
  qualityOff: "Off",
  sectionAudio: "Audio",
  sectionControls: "Controls",
  sectionInterface: "Interface",
  sectionAccessibility: "Accessibility",
  masterVolume: "Master",
  footsteps: "Footsteps",
  music: "Music",
  sensitivity: "Look sensitivity",
  invertY: "Invert vertical",
  subtitles: "Subtitles",
  subtitleSize: "Subtitle size",
  language: "Language",
  uiScale: "UI scale",
  reduceMotion: "Reduce motion",
  highContrast: "High contrast",
  on: "On",
  off: "Off",
  apply: "Apply",
  close: "Close",
  interact: "Interact",
  record: "Record",
  hudRecorder: "Recorder",
  hudSignal: "Signal",
  hudBearing: "Bearing",
  hudClips: "Clips",
  hudEcho: "Echo",
  crosshair: "Crosshair",
  compass: "Compass",
  markerCamp: "Camp",
  markerDig: "The dig",
  millis: "ms",
  cardinalN: "north",
  cardinalNE: "north-east",
  cardinalE: "east",
  cardinalSE: "south-east",
  cardinalS: "south",
  cardinalSW: "south-west",
  cardinalW: "west",
  cardinalNW: "north-west",
  play: "Play",
  filter: "Filter",
  clip: "Clip",
  empty: "Empty",
  recorderReady: "Ready",
  recorderArming: "Arming",
  recorderRecording: "Recording",
  recorderCaptured: "Captured",
  recorderPlaying: "Playing",
  version: "Build",
  errorRuntime: "The runtime could not start",
  errorValidation: "The level did not pass validation",
  errorRetry: "Try again",
  session: "Session",
  errorTitle: "The game did not start",
};

export const strings: Readonly<Record<Locale, UiStrings>> = { ar: AR, en: EN };

export const t = (locale: Locale): UiStrings => strings[locale];
