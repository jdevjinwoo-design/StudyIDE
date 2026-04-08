import { create } from 'zustand';
import * as pdfjsLib from 'pdfjs-dist';
import { saveSlideData, saveGlobalOverview, saveProjectPagesText } from '@/actions/projectActions';

export interface LogEntry {
  id: string;
  timestamp: string;
  type: 'info' | 'error' | 'warn' | 'success';
  message: string;
  data?: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  answerIndex?: number;
}

export interface SlideData {
  status: 'pending' | 'analyzed';
  summary: string;
  relation: string;
  transcript?: string;
  aiThreads: any[];
  quiz: {
    questions: QuizQuestion[];
    incorrect: any[];
    report: string;
  };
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

  // Project Integration
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  hydrateProject: (data: any) => void;
  hasSourcePdf: boolean;
  setHasSourcePdf: (val: boolean) => void;

  setPdfDoc: (doc: pdfjsLib.PDFDocumentProxy | null) => void;
  setTotalPages: (total: number) => void;
  setCurrentSlideIndex: (idx: number) => void;
  setPagesText: (items: SlideText[]) => void;
  addPageText: (item: SlideText) => void;
  clearPagesText: () => void;
  setGlobalOverview: (overview: string) => void;
  initSlideData: (page: number) => void;
  updateSlideData: (page: number, data: Partial<SlideData>) => void;
  addLog: (type: LogEntry['type'], msg: string, data?: any) => void;
  clearLogs: () => void;
  setPipelineStatus: (running: boolean, progress: number, title: string, detail: string) => void;
  setApiKey: (key: string) => void;
  clearAll: () => void;
}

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
  hasSourcePdf: false,
  setHasSourcePdf: (val) => set({ hasSourcePdf: val }),
  activeProjectId: null,
  setActiveProjectId: (id) => set({ activeProjectId: id }),
  hydrateProject: (data) => set({
    globalMetadata: data.global || { overview: "데이터 없음" },
    slidesData: data.slides || {},
    hasSourcePdf: data.hasPdf || false,
    pagesText: data.pagesText || []
  }),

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
  setGlobalOverview: (overview) => {
    set((state) => ({ globalMetadata: { ...state.globalMetadata, overview } }));
    const { activeProjectId } = useSlideStore.getState();
    if (activeProjectId) {
       saveGlobalOverview(activeProjectId, overview).catch(e => console.error("Global overview save error:", e));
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
        quiz: state.slidesData[page]?.quiz || { questions: [], incorrect: [], report: "" }
      }
    }
  })),
  updateSlideData: (page, data) => {
    set((state) => {
      const newData = { ...state.slidesData[page], ...data };
      const activeProjectId = state.activeProjectId;
      if (activeProjectId) {
         saveSlideData(activeProjectId, page, newData).catch(e => console.error("Slide data save error:", e));
      }
      return {
        slidesData: {
          ...state.slidesData,
          [page]: newData
        }
      };
    });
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
    isPipelineRunning: false,
    pipelineProgress: 0,
    pipelineStatusTitle: "대기중",
    pipelineStatusDetail: "대기 중"
  })
}));
