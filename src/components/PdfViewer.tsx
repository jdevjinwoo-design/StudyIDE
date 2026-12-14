'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
import { useSlideStore } from '@/store/useSlideStore';
import { logger } from '@/utils/logger';
import { uploadProjectPDF } from '@/actions/projectActions';
import { supabase } from '@/lib/auth';
import { getCachedPdf, setCachedPdf } from '@/utils/pdfCache';

// 확대 배율: 1 = 뷰어 너비에 맞춤
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const SIDE_PAD = 24;   // 슬라이드 좌우 여백(px)
const PAGE_GAP = 28;   // 슬라이드 사이 간격(px)
const MAX_CANVAS_WIDTH = 4096;          // 캔버스 한 장의 최대 픽셀 너비
const MAX_CANVAS_AREA = 4096 * 4096;    // 캔버스 한 장의 최대 픽셀 수 (메모리 보호)

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** 확대 기준점: 어느 슬라이드의 어느 비율 지점이 화면의 (ax, ay)에 있었는지 */
type ZoomAnchor = { page: number; fx: number; fy: number; ax: number; ay: number };

export default function PdfViewer() {
  const { setPdfDoc, setTotalPages, setCurrentSlideIndex, addPageText, clearPagesText, initSlideData, currentSlideIndex, totalPages, activeProjectId, hasSourcePdf, setHasSourcePdf } = useSlideStore();
  const pdfDoc = useSlideStore(state => state.pdfDoc);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [canvases, setCanvases] = useState<number[]>([]);

  // ---- 확대/이동 상태 ----
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  const [renderZoom, setRenderZoom] = useState(1); // 확대가 멈춘 뒤 캔버스를 다시 그릴 배율
  const [viewportW, setViewportW] = useState(0);
  const [aspects, setAspects] = useState<Record<number, number>>({}); // 페이지별 세로/가로 비율
  const [isPanning, setIsPanning] = useState(false);
  const anchorRef = useRef<ZoomAnchor | null>(null);
  const hoverRef = useRef(false);
  const dragRef = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  const fitWidth = Math.max(160, viewportW - SIDE_PAD * 2);
  const pageW = Math.round(fitWidth * zoom);
  const defaultAspect = aspects[1] ?? 9 / 16;
  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

  // 뷰어 너비 추적 (패널 폭 조절·창 크기 변경 대응)
  useEffect(() => {
    const c = containerRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => setViewportW(c.clientWidth));
    ro.observe(c);
    setViewportW(c.clientWidth);
    return () => ro.disconnect();
  }, []);

  // 페이지별 비율을 미리 읽어 레이아웃이 렌더링 전후로 흔들리지 않게 함
  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    (async () => {
      const next: Record<number, number> = {};
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        if (cancelled) return;
        const vp = page.getViewport({ scale: 1 });
        next[i] = vp.height / vp.width;
      }
      if (!cancelled) setAspects(next);
    })().catch(console.error);
    return () => { cancelled = true; };
  }, [pdfDoc]);

  // 확대가 멈추고 180ms 뒤에 선명하게 다시 그림 (확대 중에는 기존 그림을 늘려서 보여줌)
  useEffect(() => {
    const t = setTimeout(() => setRenderZoom(zoom), 180);
    return () => clearTimeout(t);
  }, [zoom]);

  /** 화면 좌표 (ax, ay) 아래에 있는 슬라이드와 그 안의 상대 위치 */
  const anchorAt = useCallback((ax: number, ay: number): ZoomAnchor | null => {
    const c = containerRef.current;
    if (!c) return null;
    const cr = c.getBoundingClientRect();
    const y = cr.top + ay;
    let best: HTMLElement | null = null;
    let bestDist = Infinity;
    c.querySelectorAll<HTMLElement>('.pdf-wrapper').forEach(w => {
      const r = w.getBoundingClientRect();
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < bestDist) { bestDist = d; best = w; }
    });
    if (!best) return null;
    const r = (best as HTMLElement).getBoundingClientRect();
    return {
      page: Number((best as HTMLElement).dataset.page),
      fx: (cr.left + ax - r.left) / r.width,
      fy: (y - r.top) / r.height,
      ax, ay,
    };
  }, []);

  /** 배율 변경. 기준점(기본: 화면 중앙)에 있던 내용이 그 자리에 그대로 남도록 스크롤을 보정 */
  const zoomTo = useCallback((next: number, ax?: number, ay?: number) => {
    const c = containerRef.current;
    if (!c) return;
    const z = clampZoom(next);
    if (Math.abs(z - zoomRef.current) < 0.001) return;
    anchorRef.current = anchorAt(ax ?? c.clientWidth / 2, ay ?? c.clientHeight / 2);
    zoomRef.current = z;
    setZoom(z);
  }, [anchorAt]);

  const stepZoom = useCallback((dir: 1 | -1) => {
    const cur = zoomRef.current;
    const next = dir > 0
      ? ZOOM_STEPS.find(s => s > cur + 0.01) ?? MAX_ZOOM
      : [...ZOOM_STEPS].reverse().find(s => s < cur - 0.01) ?? MIN_ZOOM;
    zoomTo(next);
  }, [zoomTo]);

  // 레이아웃이 바뀐 직후(화면에 그리기 전) 스크롤을 맞춰서 튀지 않게 함
  useLayoutEffect(() => {
    const a = anchorRef.current;
    const c = containerRef.current;
    if (!a || !c) return;
    anchorRef.current = null;
    const el = c.querySelector<HTMLElement>(`.pdf-wrapper[data-page="${a.page}"]`);
    if (!el) return;
    const cr = c.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const sl = r.left - cr.left + c.scrollLeft + a.fx * r.width - a.ax;
    const st = r.top - cr.top + c.scrollTop + a.fy * r.height - a.ay;
    if (Number.isFinite(sl)) c.scrollLeft = sl;
    if (Number.isFinite(st)) c.scrollTop = st;
  }, [zoom]);

  // Ctrl/⌘ + 휠, 트랙패드 핀치 → 커서 위치 기준 확대. 일반 휠은 평소처럼 스크롤.
  useEffect(() => {
    const c = containerRef.current;
    if (!c) return;
    let factor = 1;
    let point = { x: 0, y: 0 };
    let raf = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const cr = c.getBoundingClientRect();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      factor *= Math.exp(-dy * 0.0025);
      point = { x: e.clientX - cr.left, y: e.clientY - cr.top };
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          zoomTo(zoomRef.current * factor, point.x, point.y);
          factor = 1;
        });
      }
    };

    // 터치스크린 두 손가락 핀치
    let pinch: { d0: number; z0: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        pinch = { d0: dist(e.touches), z0: zoomRef.current };
        e.preventDefault();
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const cr = c.getBoundingClientRect();
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - cr.left;
      const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - cr.top;
      zoomTo(pinch.z0 * dist(e.touches) / pinch.d0, mx, my);
    };
    const onTouchEnd = (e: TouchEvent) => { if (e.touches.length < 2) pinch = null; };

    // Safari 트랙패드 핀치 (Safari는 Ctrl+휠 대신 gesture 이벤트를 보냄)
    let gesture: { z0: number } | null = null;
    type GestureLike = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => { e.preventDefault(); gesture = { z0: zoomRef.current }; };
    const onGestureChange = (e: Event) => {
      if (!gesture) return;
      e.preventDefault();
      const g = e as GestureLike;
      const cr = c.getBoundingClientRect();
      zoomTo(gesture.z0 * g.scale, g.clientX - cr.left, g.clientY - cr.top);
    };
    const onGestureEnd = (e: Event) => { e.preventDefault(); gesture = null; };
    c.addEventListener('gesturestart', onGestureStart, { passive: false });
    c.addEventListener('gesturechange', onGestureChange, { passive: false });
    c.addEventListener('gestureend', onGestureEnd, { passive: false });

    c.addEventListener('wheel', onWheel, { passive: false });
    c.addEventListener('touchstart', onTouchStart, { passive: false });
    c.addEventListener('touchmove', onTouchMove, { passive: false });
    c.addEventListener('touchend', onTouchEnd);
    c.addEventListener('touchcancel', onTouchEnd);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      c.removeEventListener('wheel', onWheel);
      c.removeEventListener('gesturestart', onGestureStart);
      c.removeEventListener('gesturechange', onGestureChange);
      c.removeEventListener('gestureend', onGestureEnd);
      c.removeEventListener('touchstart', onTouchStart);
      c.removeEventListener('touchmove', onTouchMove);
      c.removeEventListener('touchend', onTouchEnd);
      c.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [zoomTo]);

  // 키보드: ←/→, PageUp/PageDown 슬라이드 이동 · 뷰어 위에서 Ctrl/⌘ + '+' '-' '0' 확대/축소/맞춤
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;

      if ((e.ctrlKey || e.metaKey) && hoverRef.current) {
        if (e.key === '=' || e.key === '+') { e.preventDefault(); stepZoom(1); }
        else if (e.key === '-' || e.key === '_') { e.preventDefault(); stepZoom(-1); }
        else if (e.key === '0') { e.preventDefault(); zoomTo(1); }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      let delta = 0;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') delta = 1;
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') delta = -1;
      if (delta === 0) return;

      const { currentSlideIndex: current, totalPages: total } = useSlideStore.getState();
      const next = Math.min(Math.max(1, current + delta), total);
      if (next === current) return;
      const c = containerRef.current;
      const wrapper = c?.querySelector<HTMLElement>(`.pdf-wrapper[data-page="${next}"]`);
      if (c && wrapper) {
        e.preventDefault();
        // 슬라이드가 화면보다 크면 위쪽부터, 아니면 가운데에 맞춤
        wrapper.scrollIntoView({ behavior: 'smooth', block: wrapper.offsetHeight > c.clientHeight ? 'start' : 'center', inline: 'nearest' });
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [stepZoom, zoomTo]);

  // 확대 상태에서 마우스로 끌어서 이동
  const canPan = zoom > 1.001;
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canPan || e.button !== 0 || e.pointerType === 'touch') return;
    const c = containerRef.current;
    if (!c) return;
    dragRef.current = { x: e.clientX, y: e.clientY, sl: c.scrollLeft, st: c.scrollTop, moved: false };
  };
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const c = containerRef.current;
    if (!d || !c) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 4) return;
      d.moved = true;
      setIsPanning(true);
      c.setPointerCapture(e.pointerId);
    }
    c.scrollLeft = d.sl - dx;
    c.scrollTop = d.st - dy;
  };
  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.moved) {
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 0);
      setIsPanning(false);
      const c = containerRef.current;
      if (c?.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
    }
  };

  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlePageDoubleClick = (e: React.MouseEvent) => {
    const c = containerRef.current;
    if (!c) return;
    if (clickTimerRef.current) { clearTimeout(clickTimerRef.current); clickTimerRef.current = null; }
    window.getSelection()?.removeAllRanges();
    const cr = c.getBoundingClientRect();
    zoomTo(zoomRef.current < 1.75 ? 2 : 1, e.clientX - cr.left, e.clientY - cr.top);
  };

  const handlePageClick = (e: React.MouseEvent<HTMLElement>) => {
    if (suppressClickRef.current || zoomRef.current > 1.001 || e.detail > 1) return;
    // 더블클릭(확대)과 겹치지 않도록 잠깐 기다렸다가 가운데로 이동
    const el = e.currentTarget;
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      if (zoomRef.current <= 1.001) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 250);
  };



  useEffect(() => {
    // 프로젝트 ID가 있고, 화면에 PDF가 없는데, 서버에 PDF가 저장되어 있다고 판단되면 자동 로드 시작
    if (activeProjectId && hasSourcePdf && totalPages === 0 && !isRendering) {
      setIsRendering(true);
      logger.info("PDF 자동 로드를 시도합니다...");

      const loadPdf = async () => {
        try {
          // 1. 브라우저 로컬 캐시(IndexedDB)에서 먼저 찾기
          const cachedBuffer = await getCachedPdf(activeProjectId);
          let buffer: ArrayBuffer;

          if (cachedBuffer) {
            logger.success("로컬 브라우저 캐시에서 PDF를 성공적으로 로드했습니다.");
            buffer = cachedBuffer;
          } else {
            // 2. 캐시가 없으면 Supabase Storage에서 다운로드
            logger.info("로컬 캐시가 없어 클라우드에서 다운로드를 시작합니다...");
            const { data: userData } = await supabase.auth.getUser();
            if (!userData?.user) throw new Error("로그인이 필요합니다.");
            
            const path = `${userData.user.id}/${activeProjectId}/document.pdf`;
            const { data, error } = await supabase.storage.from('project-files').download(path);
            if (error || !data) throw new Error("PDF 파일을 클라우드에서 찾을 수 없습니다.");
            
            buffer = await data.arrayBuffer();
            
            // 3. 다음 로딩 속도 향상을 위해 로컬 캐시에 저장
            await setCachedPdf(activeProjectId, buffer);
            logger.success("클라우드에서 다운로드한 PDF를 로컬 캐시에 저장했습니다.");
          }

          const typedarray = new Uint8Array(buffer);
          const doc = await pdfjsLib.getDocument({ data: typedarray }).promise;
          
          setPdfDoc(doc as any);
          setTotalPages(doc.numPages);
          
          const cachedPagesText = useSlideStore.getState().pagesText;
          const pages = [];

          if (cachedPagesText && cachedPagesText.length >= doc.numPages) {
            // 캐시된 텍스트가 있다면 파싱 생략 (초고속 로딩)
            for (let i = 1; i <= doc.numPages; i++) pages.push(i);
            logger.success(`[자동 복구] ${doc.numPages}장 PDF 및 분석 데이터 로드 완료`);
          } else {
             // 텍스트 캐시가 없으면 리파싱
             const textItems = [];
             for (let i = 1; i <= doc.numPages; i++) {
               const page = await doc.getPage(i);
               const textContent = await page.getTextContent();
               const text = textContent.items.map((item: any) => item.str).join(' ');
               textItems.push({ page: i, text });
               pages.push(i);
             }
             useSlideStore.getState().setPagesText(textItems);
             logger.success(`[자동 복구] PDF 복원 및 텍스트 캐싱 완료`);
          }

          setCanvases(pages);
          setCurrentSlideIndex(1);
          setIsRendering(false);
        } catch (err: any) {
          logger.error(`자동 복구 실패: ${err.message}`);
          setIsRendering(false);
        }
      };

      loadPdf();
    }
  }, [hasSourcePdf, totalPages, activeProjectId, isRendering, setPdfDoc, setTotalPages, setCurrentSlideIndex]);

  useEffect(() => {
    if (!containerRef.current || canvases.length === 0) return;
    
    // To prevent bouncing and skipping, we track intersection ratios of all visible elements
    const visibilityRefs = new Map<number, number>();
    
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        const pageNum = parseInt((entry.target as HTMLElement).dataset.page || "1");
        if (entry.isIntersecting) {
          visibilityRefs.set(pageNum, entry.intersectionRatio);
        } else {
          visibilityRefs.delete(pageNum);
        }
      });

      let maxRatio = 0;
      let targetPage = -1;
      visibilityRefs.forEach((ratio, page) => {
        // Add a slight bias to the topmost visible element to feel more natural scrolling down
        const adjustedRatio = ratio + (1 / page) * 0.001; 
        if (adjustedRatio > maxRatio) {
          maxRatio = adjustedRatio;
          targetPage = page;
        }
      });

      if (targetPage !== -1) {
        setCurrentSlideIndex(targetPage);
      }
    }, { 
      root: containerRef.current, 
      threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]
    });
    
    const canvasElements = containerRef.current.querySelectorAll('.pdf-page-canvas');
    canvasElements.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, [canvases, setCurrentSlideIndex]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsRendering(true);
    setCanvases([]);
    clearPagesText();
    logger.info(`PDF 로드 시작: ${file.name}`);
    const reader = new FileReader();
    reader.onload = async function (evt) {
      try {
        const typedarray = new Uint8Array(evt.target?.result as ArrayBuffer);
        const doc = await pdfjsLib.getDocument({ data: typedarray }).promise;
        setPdfDoc(doc as any);
        setTotalPages(doc.numPages);
        const pages = [];
        const textItems = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const textContent = await page.getTextContent();
          const text = textContent.items.map((item: any) => item.str).join(' ');
          textItems.push({ page: i, text });
          initSlideData(i);
          pages.push(i);
        }
        
        useSlideStore.getState().setPagesText(textItems);

        setCanvases(pages);
        setCurrentSlideIndex(1);
        setIsRendering(false);
        logger.success(`총 ${doc.numPages}장 렌더링 및 텍스트 파싱 완료`);

        if (activeProjectId) {
           const formData = new FormData();
           formData.append("file", file);
           const uploadRes = await uploadProjectPDF(activeProjectId, formData);
           if (uploadRes.success) {
             setHasSourcePdf(true);
             logger.success("PDF 원본을 프로젝트 저장소에 백업했습니다.");
             
             // 로컬 브라우저 캐시에 저장
             await setCachedPdf(activeProjectId, typedarray.buffer);
             logger.success("PDF 원본을 로컬 캐시에 저장했습니다.");
           } else {
             logger.error(`서버 백업 실패: ${uploadRes.error}`);
           }
        }
      } catch (err: any) {
        logger.error(`PDF 에러: ${err.message}`);
        setIsRendering(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const lowResWidth = Math.min(MAX_CANVAS_WIDTH, Math.round(fitWidth * dpr));
  const sharpWidth = Math.min(MAX_CANVAS_WIDTH, Math.round(fitWidth * renderZoom * dpr));
  const contentW = Math.max(viewportW, pageW + SIDE_PAD * 2);

  return (
    <div className="w-full flex flex-col h-full border-r border-slate-200 bg-slate-50 relative">
        <div className="flex justify-between items-center p-4 bg-white border-b border-slate-200 shrink-0 shadow-sm z-10 w-full gap-3">
            <h2 className="text-lg font-bold text-slate-700 flex items-center shrink-0">
                <i className="fa-solid fa-file-pdf mr-2 text-red-500"></i>
                <span>PDF 뷰어</span>
            </h2>

            <div className="flex items-center gap-2 min-w-0">
                {totalPages > 0 && (
                  <div
                    className="flex items-center bg-slate-50 border border-slate-200 rounded-lg shadow-sm overflow-hidden"
                    title="Ctrl(⌘)+휠 또는 핀치로 확대 · 확대 중엔 드래그로 이동 · 슬라이드 더블클릭으로 2배/원래대로"
                  >
                    <button
                      type="button"
                      onClick={() => stepZoom(-1)}
                      disabled={zoom <= MIN_ZOOM + 0.001}
                      className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 transition-colors"
                      aria-label="축소"
                    >
                      <i className="fa-solid fa-minus text-[11px]"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => zoomTo(1)}
                      className="min-w-[56px] h-8 px-1 text-xs font-extrabold text-slate-700 hover:bg-slate-100 border-x border-slate-200 tabular-nums transition-colors"
                      aria-label="너비에 맞춤"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => stepZoom(1)}
                      disabled={zoom >= MAX_ZOOM - 0.001}
                      className="w-8 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-30 transition-colors"
                      aria-label="확대"
                    >
                      <i className="fa-solid fa-plus text-[11px]"></i>
                    </button>
                    {Math.abs(zoom - 1) > 0.001 && (
                      <button
                        type="button"
                        onClick={() => zoomTo(1)}
                        className="h-8 px-2.5 text-[11px] font-bold text-blue-600 hover:bg-blue-50 border-l border-slate-200 transition-colors whitespace-nowrap"
                      >
                        맞춤
                      </button>
                    )}
                  </div>
                )}
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  className="bg-blue-50 text-blue-600 px-3 py-1.5 rounded-lg text-xs font-bold border border-blue-200 hover:bg-blue-100 transition-colors whitespace-nowrap"
                >
                    <i className="fa-solid fa-upload mr-1"></i> 파일 열기
                </button>
                <span className="text-xs font-bold text-slate-500 bg-slate-100 px-2 py-1.5 rounded-lg border border-slate-200 whitespace-nowrap">
                    {isRendering ? "분석중..." : (totalPages > 0 ? `총 ${totalPages}장` : '총 0장')}
                </span>
            </div>
        </div>

        <div 
          ref={containerRef} 
          id="pdf-scroll-container" 
          className="flex-1 overflow-auto relative bg-slate-100/50 overscroll-contain"
          style={{ scrollbarGutter: 'stable', touchAction: 'pan-x pan-y', cursor: canPan ? (isPanning ? 'grabbing' : 'grab') : undefined, userSelect: isPanning ? 'none' : undefined }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onMouseEnter={() => { hoverRef.current = true; }}
          onMouseLeave={() => { hoverRef.current = false; }}
        >
            <input type="file" ref={fileInputRef} accept="application/pdf" className="hidden" onChange={handleFileUpload} />

            {totalPages === 0 && !isRendering && (
              <div className="p-6 flex justify-center">
              <div 
                  id="pdf-placeholder"
                  className="text-center text-slate-400 mt-14 flex flex-col items-center cursor-pointer hover:text-blue-500 transition-all group border-2 border-dashed border-transparent hover:border-blue-300 rounded-3xl p-10 w-full max-w-md"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.classList.add('border-blue-500', 'bg-blue-50');
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.classList.remove('border-blue-500', 'bg-blue-50');
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.classList.remove('border-blue-500', 'bg-blue-50');
                    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                      const file = e.dataTransfer.files[0];
                      if (file.type === 'application/pdf') {
                        const fakeEvent = { target: { files: [file] } } as unknown as React.ChangeEvent<HTMLInputElement>;
                        handleFileUpload(fakeEvent);
                      } else {
                        alert('PDF 파일만 업로드 가능합니다.');
                      }
                    }
                  }}
              >
                  <div className="w-20 h-20 bg-slate-200 rounded-full flex items-center justify-center mb-4 group-hover:bg-blue-100 transition-colors">
                      <i className="fa-solid fa-arrow-up-from-bracket text-3xl text-slate-400 group-hover:text-blue-500 transition-colors"></i>
                  </div>
                  <p className="font-bold text-slate-600 text-lg mb-1 group-hover:text-blue-600 transition-colors">여기를 클릭하거나 파일을 드래그하세요</p>
                  <p className="text-sm">여러 장의 슬라이드가 세로로 나열됩니다.</p>
              </div>
              </div>
            )}
            
            {isRendering && (
                <div className="py-24 flex flex-col items-center">
                    <div style={{border: '3px solid #f3f3f3', borderTop: '3px solid #3b82f6', borderRadius: '50%', width:'16px', height: '16px', animation: 'spin 1s linear infinite', display: 'inline-block'}}></div>
                    <p className="mt-4 text-slate-500 text-xs font-medium">로딩 중...</p>
                </div>
            )}

            {canvases.length > 0 && viewportW > 0 && (
              <div
                className="flex flex-col items-center"
                style={{ width: contentW, paddingTop: SIDE_PAD, paddingBottom: SIDE_PAD + 16 }}
              >
                {canvases.map(pageNum => (
                  <PdfCanvas
                    key={pageNum}
                    pageNum={pageNum}
                    isActive={currentSlideIndex === pageNum}
                    width={pageW}
                    height={Math.round(pageW * (aspects[pageNum] ?? defaultAspect))}
                    sharpWidth={sharpWidth}
                    lowResWidth={lowResWidth}
                    onClick={handlePageClick}
                    onDoubleClick={handlePageDoubleClick}
                  />
                ))}
              </div>
            )}
        </div>
    </div>
  );
}

/**
 * 슬라이드 한 장. 화면 근처에 있을 때만 현재 배율에 맞는 해상도로 그리고,
 * 멀어지면 기본 해상도로 낮춰 메모리를 아낍니다. 새로 그릴 때는 화면 밖 캔버스에 먼저 그린 뒤
 * 한 번에 옮겨서 깜빡임이 없습니다.
 */
function PdfCanvas({
  pageNum,
  isActive,
  width,
  height,
  sharpWidth,
  lowResWidth,
  onClick,
  onDoubleClick,
}: {
  pageNum: number;
  isActive: boolean;
  width: number;
  height: number;
  sharpWidth: number;
  lowResWidth: number;
  onClick?: (e: React.MouseEvent<HTMLElement>) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDoc = useSlideStore(state => state.pdfDoc);
  const [isNear, setIsNear] = useState(false);
  const renderedWidthRef = useRef(0);
  const renderedDocRef = useRef<unknown>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setIsNear(entry.isIntersecting), {
      root: el.closest('#pdf-scroll-container'),
      rootMargin: '600px 600px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const target = isNear ? sharpWidth : Math.min(sharpWidth, lowResWidth);

  useEffect(() => {
    if (!pdfDoc || (!isNear && renderedWidthRef.current === 0)) return;
    const sameDoc = renderedDocRef.current === pdfDoc;
    const current = renderedWidthRef.current;
    if (sameDoc && current > 0 && Math.abs(target - current) / current < 0.08) return;

    let cancelled = false;
    let task: { promise: Promise<void>; cancel: () => void } | null = null;
    (async () => {
      const page = await pdfDoc.getPage(pageNum);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      let scale = target / base.width;
      const area = base.width * base.height * scale * scale;
      if (area > MAX_CANVAS_AREA) scale *= Math.sqrt(MAX_CANVAS_AREA / area);
      const viewport = page.getViewport({ scale });

      const off = document.createElement('canvas');
      off.width = Math.floor(viewport.width);
      off.height = Math.floor(viewport.height);
      const offCtx = off.getContext('2d');
      if (!offCtx) return;
      task = page.render({ canvasContext: offCtx, viewport }) as unknown as { promise: Promise<void>; cancel: () => void };
      await task.promise;
      if (cancelled) return;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      canvas.width = off.width;
      canvas.height = off.height;
      ctx.drawImage(off, 0, 0);
      renderedWidthRef.current = off.width;
      renderedDocRef.current = pdfDoc;
    })().catch((err: unknown) => {
      if ((err as { name?: string })?.name !== 'RenderingCancelledException') console.error(err);
    });

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdfDoc, pageNum, target, isNear]);

  return (
    <div
      ref={wrapperRef}
      data-page={pageNum}
      className="pdf-wrapper relative shrink-0"
      style={{ width, height, marginBottom: PAGE_GAP }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <canvas
        ref={canvasRef}
        data-page={pageNum}
        className={`pdf-page-canvas absolute inset-0 w-full h-full bg-white rounded-xl shadow-[0_10px_30px_rgba(0,0,0,0.1)] border-2 transition-[box-shadow,border-color] duration-200 ${isActive ? 'ring-4 ring-blue-500 border-transparent' : 'border-slate-300'}`}
      />
    </div>
  );
}
