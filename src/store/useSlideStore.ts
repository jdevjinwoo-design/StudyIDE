import { create } from 'zustand';
import * as pdfjsLib from 'pdfjs-dist';
import { saveSlideData, saveGlobalOverview, saveProjectPagesText } from '@/actions/projectActions';
import { ACTIVE_AI_PROVIDER } from '@/constants/aiModels';

export interface LogEntry {
  id: string;
  timestamp: string;
  type: 'info' | 'error' | 'warn' | 'success';
  message: string;
  data?: string;
}

export interface QuizQuestion {
  id: string;
  type: 'multiple' | 'essay';
  question: string;
  options?: string[];         // 객관식 전용
  answerIndex?: number;       // 객관식 전용 (0-based)
  correctAnswer?: string;     // 서술형 모범 답안 혹은 키워드
  userAnswer?: string | number; // 사용자가 선택/입력한 값
  aiFeedback?: string;        // 서술형 전용 AI 채점 결과
}

export interface SlideData {
  status: 'pending' | 'analyzed';
  summary: string;
  relation: string;
  transcript?: string;
  aiThreads: any[];
  quiz: {
    questions: QuizQuestion[];
    incorrect: string[]; // 틀린 문제 ID 목록
    report: string;      // 취약점 분석 리포트
  };
  isAsking?: boolean;    // 슬라이드별 질문 중 상태
  askStatus?: string;    // 슬라이드별 진행 상태 메시지
  memo?: string;         // 사용자 메모
  imageOverview?: string; // 시각적(이미지) 분석 결과 요약
  isAnalyzingImage?: boolean;  // 이미지 분석 진행 중 여부
  input_tokens?: number;
  output_tokens?: number;
  request?: any;
  response?: any;
  method?: string;
}

/** 진행 중인 "천천히 분석"(OpenAI Batch) 작업. 프로젝트 설정에 저장되어 탭을 닫아도 유지됩니다. */
export interface BatchJob {
  mode: 'lite' | 'deep';
  createdAt: string;
  batches: { id: string; pages: number[] }[];
}

export interface SlideText {
  page: number;
  text: string;
}

interface SlideStore {
  pdfDoc: pdfjsLib.PDFDocumentProxy | null;
  totalPages: number;
  currentSlideIndex: number;
  pagesText: SlideText[];
  globalMetadata: {
    overview: string;
    chapterMap?: string;
  };
  slidesData: Record<number, SlideData>;
  logs: LogEntry[];

  // Pipeline UI
  isPipelineRunning: boolean;
  pipelineProgress: number;
  pipelineStatusTitle: string;
  pipelineStatusDetail: string;
  apiKey: string;
  aiProvider: 'gemini' | 'gpt' | 'gemma';
  setAiProvider: (provider: 'gemini' | 'gpt' | 'gemma') => void;
  analysisMode: 'deep' | 'lite';
  setAnalysisMode: (mode: 'deep' | 'lite') => void;
  targetLanguage: string;
  setTargetLanguage: (lang: string) => void;
  apiLogs: any[];
  addApiLog: (log: any) => void;
  clearApiLogs: () => void;

  // Tokens Integration
  tokens: { purchased: number; remaining: number };
  setTokens: (tokens: { purchased: number; remaining: number }) => void;

  batchJob: BatchJob | null;
  setBatchJob: (job: BatchJob | null) => void;

  // Project Integration
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  hydrateProject: (data: any) => void;
  hasSourcePdf: boolean;
  setHasSourcePdf: (val: boolean) => void;
  hasSourceTranscript: boolean;
  setHasSourceTranscript: (val: boolean) => void;

  setPdfDoc: (doc: pdfjsLib.PDFDocumentProxy | null) => void;
  setTotalPages: (total: number) => void;
  setCurrentSlideIndex: (idx: number) => void;
  setPagesText: (items: SlideText[]) => void;
  addPageText: (item: SlideText) => void;
  clearPagesText: () => void;
  setGlobalOverview: (overview: string, chapterMap?: string) => void;
  initSlideData: (page: number) => void;
  /**
   * persist: true(기본) = 즉시 DB 저장, 'debounced' = 입력이 멈춘 뒤 1회 저장(메모 등),
   * false = 화면 상태만 변경(스트리밍 중간 청크, 로딩 표시 등 저장할 가치가 없는 변경)
   */
  updateSlideData: (page: number, data: Partial<SlideData>, options?: { persist?: boolean | 'debounced' }) => void;
  addLog: (type: LogEntry['type'], msg: string, data?: any) => void;
  clearLogs: () => void;
  setPipelineStatus: (running: boolean, progress: number, title: string, detail: string) => void;
  setApiKey: (key: string) => void;
  clearAll: () => void;
}

// 슬라이드별 지연 저장 타이머 (projectId:page)
const pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();

export const useSlideStore = create<SlideStore>((set) => ({
  pdfDoc: null,
  totalPages: 0,
  currentSlideIndex: 1,
  pagesText: [],
  globalMetadata: { overview: "데이터 없음", chapterMap: "" },
  slidesData: {},
  logs: [],
  isPipelineRunning: false,
  pipelineProgress: 0,
  pipelineStatusTitle: "대기중",
  pipelineStatusDetail: "대기 중",
  apiKey: "",
  aiProvider: ACTIVE_AI_PROVIDER,
  setAiProvider: (provider) => set({ aiProvider: provider }),
  analysisMode: 'lite',
  setAnalysisMode: (mode) => set({ analysisMode: mode }),
  targetLanguage: '한국어',
  setTargetLanguage: (lang) => set({ targetLanguage: lang }),
  apiLogs: [],
  addApiLog: (log) => set((state) => ({ apiLogs: [...state.apiLogs, { ...log, timestamp: new Date().toISOString() }] })),
  clearApiLogs: () => set({ apiLogs: [] }),
  tokens: { purchased: 1400, remaining: 1400 },
  setTokens: (toks) => set({ tokens: toks }),
  batchJob: null,
  setBatchJob: (job) => set({ batchJob: job }),
  hasSourcePdf: false,
  setHasSourcePdf: (val) => set({ hasSourcePdf: val }),
  hasSourceTranscript: false,
  setHasSourceTranscript: (val) => set({ hasSourceTranscript: val }),
  activeProjectId: null,
  setActiveProjectId: (id) => set({ activeProjectId: id }),
  hydrateProject: (data) => {
    const slides = { ...(data.slides || {}) };
    // 휘발성 상태(로딩 중 등) 초기화
    Object.keys(slides).forEach(key => {
      const pageNum = parseInt(key, 10);
      slides[pageNum] = {
        ...slides[pageNum],
        isAsking: false,
        askStatus: ''
      };
    });
    set({
      pdfDoc: null,
      totalPages: 0,
      currentSlideIndex: 1,
      globalMetadata: data.global || { overview: "데이터 없음", chapterMap: "" },
      slidesData: slides,
      hasSourcePdf: data.hasPdf || false,
      hasSourceTranscript: data.hasTranscript || false,
      pagesText: data.pagesText || [],
      tokens: data.tokens || { purchased: 1400, remaining: 1400 },
      batchJob: data.batchJob || null
    });
  },

  setPdfDoc: (doc) => set({ pdfDoc: doc }),
  setTotalPages: (total) => set({ totalPages: total }),
  setCurrentSlideIndex: (idx) => set({ currentSlideIndex: idx }),
  setPagesText: (items) => {
    set({ pagesText: items });
    const { activeProjectId } = useSlideStore.getState();
    if (activeProjectId && items.length > 0) {
      saveProjectPagesText(activeProjectId, items).catch(e => console.error("Save pages logic failed"));
    }
  },
  addPageText: (item) => set((state) => ({ pagesText: [...state.pagesText, item] })),
  clearPagesText: () => set({ pagesText: [] }),
  setGlobalOverview: (overview, chapterMap) => {
    set((state) => ({ globalMetadata: { ...state.globalMetadata, overview, chapterMap: chapterMap || state.globalMetadata.chapterMap } }));
    const { activeProjectId } = useSlideStore.getState();
    if (activeProjectId) {
      saveGlobalOverview(activeProjectId, overview, chapterMap).catch(e => console.error("Global overview save error:", e));
    }
  },
  initSlideData: (page) => set((state) => ({
    slidesData: {
      ...state.slidesData,
      [page]: {
        ...state.slidesData[page],
        status: 'pending',
        summary: "상세 분석이 필요합니다.",
        relation: "",
        transcript: state.slidesData[page]?.transcript || "",
        aiThreads: state.slidesData[page]?.aiThreads || [],
        quiz: state.slidesData[page]?.quiz || { questions: [], incorrect: [], report: "" },
        isAsking: state.slidesData[page]?.isAsking || false,
        askStatus: state.slidesData[page]?.askStatus || "",
        memo: state.slidesData[page]?.memo || ""
      }
    }
  })),
  updateSlideData: (page, data, options) => {
    set((state) => ({
      slidesData: {
        ...state.slidesData,
        [page]: { ...state.slidesData[page], ...data }
      }
    }));

    const persist = options?.persist ?? true;
    const projectId = useSlideStore.getState().activeProjectId;
    if (!persist || !projectId) return;

    const key = `${projectId}:${page}`;
    const flush = () => {
      pendingSaves.delete(key);
      const state = useSlideStore.getState();
      const latest = state.slidesData[page];
      // 다른 프로젝트로 이동한 뒤에는 저장하지 않음
      if (!latest || state.activeProjectId !== projectId) return;
      saveSlideData(projectId, page, latest).catch(e => console.error("Slide data save error:", e));
    };

    const existing = pendingSaves.get(key);
    if (existing) clearTimeout(existing);
    if (persist === 'debounced') {
      pendingSaves.set(key, setTimeout(flush, 1000));
    } else {
      flush();
    }
  },
  addLog: (type, message, data) => set((state) => {
    const time = new Date().toLocaleTimeString('en-GB', { hour12: false, fractionalSecondDigits: 3 });
    const logStr = data ? (typeof data === 'object' ? JSON.stringify(data).substring(0, 80) + '...' : String(data)) : undefined;
    const newLog: LogEntry = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: time,
      type,
      message,
      data: logStr
    };
    if (type === 'error') console.error(`[${time}] [ERROR] ${message}`, data || '');
    else console.log(`[${time}] [${type.toUpperCase()}] ${message}`, data || '');
    return { logs: [...state.logs, newLog] };
  }),
  clearLogs: () => set({ logs: [] }),
  setPipelineStatus: (running, progress, title, detail) => set({
    isPipelineRunning: running,
    pipelineProgress: progress,
    pipelineStatusTitle: title,
    pipelineStatusDetail: detail
  }),
  setApiKey: (key) => set({ apiKey: key }),
  clearAll: () => set({
    pdfDoc: null,
    totalPages: 0,
    currentSlideIndex: 1,
    pagesText: [],
    globalMetadata: { overview: "데이터 없음" },
    slidesData: {},
    batchJob: null,
    isPipelineRunning: false,
    pipelineProgress: 0,
    pipelineStatusTitle: "대기중",
    pipelineStatusDetail: "대기 중"
  })
}));
