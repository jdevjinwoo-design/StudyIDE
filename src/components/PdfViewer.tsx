'use client';

import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
import { useSlideStore } from '@/store/useSlideStore';
import { logger } from '@/utils/logger';
import { uploadProjectPDF } from '@/actions/projectActions';
import { supabase } from '@/lib/auth';
import { getCachedPdf, setCachedPdf } from '@/utils/pdfCache';

export default function PdfViewer() {
  const { setPdfDoc, setTotalPages, setCurrentSlideIndex, addPageText, clearPagesText, initSlideData, currentSlideIndex, totalPages, activeProjectId, hasSourcePdf, setHasSourcePdf } = useSlideStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [canvases, setCanvases] = useState<number[]>([]);
  
  // Unified Zoom & Pan state to avoid react state batching lag and closure issue
  const [isZoomMode, setIsZoomMode] = useState(false);
  const [zoom, setZoom] = useState({ scale: 1.0, x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });

  const [touchStartDist, setTouchStartDist] = useState<number | null>(null);
  const [touchStartScale, setTouchStartScale] = useState<number>(1);
  const [lastTouchPos, setLastTouchPos] = useState<{ x: number; y: number } | null>(null);

  const isExitingRef = useRef(false);
  const isEnteringRef = useRef(false);

  const handleEnterZoom = (initialScale: number = 1.2, centerX?: number, centerY?: number) => {
    const container = containerRef.current;
    if (!container) return;

    const scrollTop = container.scrollTop;
    const scrollLeft = container.scrollLeft;

    // 1단계: transition을 비활성화하고, 현재 스크롤 위치를 그대로 translate로 상쇄하여 제자리에 고정 (튐 방지)
    isEnteringRef.current = true;
    container.scrollTop = 0;
    container.scrollLeft = 0;

    setZoom({ scale: 1.0, x: -scrollLeft, y: -scrollTop });
    setIsZoomMode(true);
    logger.info("학습 자료 상세 줌 모드 활성화됨 (인플레이스)");

    // 2단계: 브라우저가 스크롤 리셋과 scale 1.0 레이아웃을 렌더링하도록 딜레이를 준 후, transition을 켜고 사르르 줌인 수행
    setTimeout(() => {
      isEnteringRef.current = false;

      let cx = centerX;
      let cy = centerY;

      if (cx === undefined || cy === undefined) {
        const rect = container.getBoundingClientRect();
        cx = rect.width / 2;
        cy = rect.height / 2;
      }

      const style = window.getComputedStyle(container);
      const offsetX = parseFloat(style.paddingLeft) || 0;
      const offsetY = parseFloat(style.paddingTop) || 0;

      const initialOffset = {
        x: (cx - offsetX) - (cx - offsetX + scrollLeft) * initialScale,
        y: (cy - offsetY) - (cy - offsetY + scrollTop) * initialScale
      };

      setZoom({ scale: initialScale, x: initialOffset.x, y: initialOffset.y });
    }, 30);
  };

  const handleExitZoom = () => {
    if (isExitingRef.current) return;
    isExitingRef.current = true;

    // 1단계: 줌 아웃 축소 시작 (스케일 1.0으로 복귀)
    setZoom({ scale: 1.0, x: 0, y: 0 });
    
    // 2단계: 0.2초 트랜지션이 끝난 뒤 스크롤 모드로 전환할 때 튐 방지 처리
    setTimeout(() => {
      const container = containerRef.current;
      if (container) {
        const activeWrapper = container.querySelector(`.pdf-wrapper[data-page="${currentSlideIndex}"]`) as HTMLElement;
        if (activeWrapper) {
          // transition을 임시 비활성화하기 위해 isEnteringRef 활성화 (style transition: 'none' 적용)
          isEnteringRef.current = true;

          // 현재 슬라이드의 실제 오프셋 탑(컨테이너 기준 절대 높이)을 계산하여 화면 중앙에 배치되도록 보정
          const targetScrollTop = activeWrapper.offsetTop - (container.clientHeight - activeWrapper.clientHeight) / 2;

          // 즉시 스크롤 모드로 복구하고 scrollTop을 즉시 설정
          setIsZoomMode(false);
          
          // DOM 렌더링 프레임 직후 즉시 스크롤 배치 (0ms)
          requestAnimationFrame(() => {
            container.scrollTop = Math.max(0, targetScrollTop);
            
            // 레이아웃이 완전히 고정된 후 transition 복구를 위해 플래그 해제
            setTimeout(() => {
              isEnteringRef.current = false;
              isExitingRef.current = false;
              logger.info("스크롤 보기 모드로 복귀 완료 (제자리 고정)");
            }, 50);
          });
        } else {
          setIsZoomMode(false);
          isExitingRef.current = false;
        }
      } else {
        setIsZoomMode(false);
        isExitingRef.current = false;
      }
    }, 200); // Matches the 0.2s CSS transition
  };

  const adjustZoomScaleWithCenter = (newScale: number, centerX?: number, centerY?: number) => {
    const container = containerRef.current;
    if (!container) return;

    let cx = centerX;
    let cy = centerY;

    if (cx === undefined || cy === undefined) {
      const rect = container.getBoundingClientRect();
      cx = rect.width / 2;
      cy = rect.height / 2;
    }

    const clampedScale = Math.max(1.0, Math.min(newScale, 4.0));
    if (clampedScale <= 1.01) {
      setTimeout(() => handleExitZoom(), 0);
      return;
    }

    const style = window.getComputedStyle(container);
    const offsetX = parseFloat(style.paddingLeft) || 0;
    const offsetY = parseFloat(style.paddingTop) || 0;

    setZoom(prev => {
      const factor = clampedScale / prev.scale;
      return {
        scale: clampedScale,
        x: (cx! - offsetX) - (cx! - offsetX - prev.x) * factor,
        y: (cy! - offsetY) - (cy! - offsetY - prev.y) * factor
      };
    });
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

  // 키보드 탐색: ←/→, PageUp/PageDown으로 이전·다음 슬라이드 이동 (입력창에 포커스가 있을 때는 무시)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (isZoomMode || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;

      let delta = 0;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') delta = 1;
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') delta = -1;
      if (delta === 0) return;

      const { currentSlideIndex: current, totalPages: total } = useSlideStore.getState();
      const next = Math.min(Math.max(1, current + delta), total);
      if (next === current) return;
      const wrapper = containerRef.current?.querySelector(`.pdf-wrapper[data-page="${next}"]`);
      if (wrapper) {
        e.preventDefault();
        wrapper.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isZoomMode]);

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

  // Unified Mouse Wheel Zoom & Scale control with functional state updates to avoid stale closure values
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      // 1. e.ctrlKey represents Pinch-to-zoom on Trackpads or Ctrl+Wheel on mouse
      if (e.ctrlKey) {
        e.preventDefault();
        
        const rect = container.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const scrollTop = container.scrollTop;
        const scrollLeft = container.scrollLeft;

        // Smooth zoom proportional to speed, clamped to a reasonable range
        const scaleDelta = -e.deltaY * 0.002;

        const style = window.getComputedStyle(container);
        const offsetX = parseFloat(style.paddingLeft) || 0;
        const offsetY = parseFloat(style.paddingTop) || 0;

        if (!isZoomMode) {
          // Enter zoom mode immediately if wheeling up (pinching in)
          if (e.deltaY < 0) {
            container.scrollTop = 0;
            container.scrollLeft = 0;
            const initialScale = 1.05;
            const initialOffset = {
              x: (mouseX - offsetX) - (mouseX - offsetX + scrollLeft) * initialScale,
              y: (mouseY - offsetY) - (mouseY - offsetY + scrollTop) * initialScale
            };
            setIsZoomMode(true);
            setZoom({ scale: initialScale, x: initialOffset.x, y: initialOffset.y });
            logger.info("학습 자료 상세 줌 모드 활성화됨 (인플레이스)");
          }
          return;
        }

        setZoom(prev => {
          const nextScale = Math.max(1.0, Math.min(prev.scale + scaleDelta, 4.0));
          if (nextScale <= 1.01) {
            setTimeout(() => handleExitZoom(), 0);
            return { scale: 1.0, x: 0, y: 0 };
          }

          const factor = nextScale / prev.scale;
          return {
            scale: nextScale,
            x: (mouseX - offsetX) - (mouseX - offsetX - prev.x) * factor,
            y: (mouseY - offsetY) - (mouseY - offsetY - prev.y) * factor
          };
        });
        return;
      }

      // 2. If in Zoom Mode, hijack ALL scroll events to perform cursor-centered zoom
      if (isZoomMode) {
        e.preventDefault();
        
        const rect = container.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const scaleDelta = -e.deltaY * 0.002;

        const style = window.getComputedStyle(container);
        const offsetX = parseFloat(style.paddingLeft) || 0;
        const offsetY = parseFloat(style.paddingTop) || 0;

        setZoom(prev => {
          const nextScale = Math.max(1.0, Math.min(prev.scale + scaleDelta, 4.0));
          if (nextScale <= 1.01) {
            setTimeout(() => handleExitZoom(), 0);
            return { scale: 1.0, x: 0, y: 0 };
          }

          const factor = nextScale / prev.scale;
          return {
            scale: nextScale,
            x: (mouseX - offsetX) - (mouseX - offsetX - prev.x) * factor,
            y: (mouseY - offsetY) - (mouseY - offsetY - prev.y) * factor
          };
        });
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [isZoomMode, currentSlideIndex]);

  // Mouse drag handlers for Panning
  const handleMouseDown = (e: React.MouseEvent) => {
    if (!isZoomMode) return;
    e.preventDefault();
    setIsDragging(true);
    setDragStart({ x: e.clientX - zoom.x, y: e.clientY - zoom.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !isZoomMode) return;
    setZoom(prev => ({
      ...prev,
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y
    }));
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Touch handlers for panning & pinch-to-zoom
  const getTouchDistance = (t1: React.Touch, t2: React.Touch) => {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!isZoomMode) {
      if (e.touches.length === 2) {
        e.preventDefault();
        const container = containerRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
          const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
          handleEnterZoom(1.2, cx, cy);
        } else {
          handleEnterZoom(1.2);
        }
      }
      return;
    }

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      setLastTouchPos({ x: touch.clientX, y: touch.clientY });
    } else if (e.touches.length === 2) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      setTouchStartDist(dist);
      setTouchStartScale(zoom.scale);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isZoomMode) return;

    if (e.touches.length === 1 && lastTouchPos) {
      const touch = e.touches[0];
      const dx = touch.clientX - lastTouchPos.x;
      const dy = touch.clientY - lastTouchPos.y;
      setZoom(prev => ({
        ...prev,
        x: prev.x + dx,
        y: prev.y + dy
      }));
      setLastTouchPos({ x: touch.clientX, y: touch.clientY });
    } else if (e.touches.length === 2 && touchStartDist !== null) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const factor = dist / touchStartDist;
      const newScale = Math.max(1.0, Math.min(touchStartScale * factor, 4.0));
      
      const container = containerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        adjustZoomScaleWithCenter(newScale, cx, cy);
      } else {
        setZoom(prev => ({ ...prev, scale: newScale }));
      }
    }
  };

  const handleTouchEnd = () => {
    setTouchStartDist(null);
    setLastTouchPos(null);
  };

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
  
  return (
    <div className="w-full flex flex-col h-full border-r border-slate-200 bg-slate-50 relative">
        <div className="flex justify-between items-center p-4 bg-white border-b border-slate-200 shrink-0 shadow-sm z-10 w-full">
            <h2 className="text-lg font-bold text-slate-700 flex items-center">
                <i className="fa-solid fa-file-pdf mr-2 text-red-500"></i>
                <span>PDF 뷰어</span>
            </h2>

            <div className="flex items-center gap-3">
                {totalPages > 0 && (
                   <button 
                     onClick={() => handleEnterZoom(1.5)}
                     className="bg-slate-50 hover:bg-slate-100 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 transition-colors flex items-center gap-1.5 shadow-sm"
                     title="슬라이드 확대 보기"
                   >
                       <i className="fa-solid fa-magnifying-glass-plus text-blue-500"></i> 슬라이드 확대
                   </button>
                )}
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  className="bg-blue-50 text-blue-600 px-3 py-1.5 rounded-lg text-xs font-bold border border-blue-200 hover:bg-blue-100 transition-colors"
                >
                    <i className="fa-solid fa-upload mr-1"></i> 파일 열기
                </button>
                <span className="text-xs font-bold text-slate-500 bg-slate-100 px-2 py-1.5 rounded-lg border border-slate-200">
                    {isRendering ? "분석중..." : (totalPages > 0 ? `총 ${totalPages}장` : '총 0장')}
                </span>
            </div>
        </div>

        <div 
          ref={containerRef} 
          id="pdf-scroll-container" 
          className={`flex-1 p-6 flex flex-col items-center relative bg-slate-100/50 transition-all ${
            isZoomMode 
              ? 'overflow-hidden cursor-grab active:cursor-grabbing select-none' 
              : 'overflow-y-auto'
          }`}
          onMouseDown={isZoomMode ? handleMouseDown : undefined}
          onMouseMove={isZoomMode ? handleMouseMove : undefined}
          onMouseUp={isZoomMode ? handleMouseUp : undefined}
          onMouseLeave={isZoomMode ? handleMouseUp : undefined}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
            <input type="file" ref={fileInputRef} accept="application/pdf" className="hidden" onChange={handleFileUpload} />

            {totalPages === 0 && !isRendering && (
              <div 
                  id="pdf-placeholder"
                  className="text-center text-slate-400 mt-20 flex flex-col items-center cursor-pointer hover:text-blue-500 transition-all group border-2 border-dashed border-transparent hover:border-blue-300 rounded-3xl p-10 w-full max-w-md"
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
            )}
            
            {isRendering && (
                <div className="m-auto flex flex-col items-center">
                    <div style={{border: '3px solid #f3f3f3', borderTop: '3px solid #3b82f6', borderRadius: '50%', width:'16px', height: '16px', animation: 'spin 1s linear infinite', display: 'inline-block'}}></div>
                    <p className="mt-4 text-slate-500 text-xs font-medium">로딩 중...</p>
                </div>
            )}

            <div 
              className="w-full flex flex-col items-center origin-[0_0]"
              style={{
                transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
                transition: isDragging || touchStartDist !== null || isEnteringRef.current ? 'none' : 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
               {canvases.map(pageNum => (
                 <PdfCanvas 
                   key={pageNum} 
                   pageNum={pageNum} 
                   isActive={currentSlideIndex === pageNum} 
                   onDoubleClick={(e) => {
                     const container = containerRef.current;
                     if (!container) return;
                     const rect = container.getBoundingClientRect();
                     const mouseX = e.clientX - rect.left;
                     const mouseY = e.clientY - rect.top;
                     handleEnterZoom(1.5, mouseX, mouseY);
                   }} 
                 />
               ))}
            </div>
            {totalPages !== 0 && <div className="h-10 w-full shrink-0"></div>}
        </div>

        {/* 인플레이스 스마트 줌 컨트롤바 (글래스모피즘 라이트 테마) */}
        {isZoomMode && (
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-30">
            <div className="bg-white/90 backdrop-blur-md border border-slate-200 px-6 py-3 rounded-full flex items-center gap-4 shadow-2xl transition-all duration-300 hover:bg-white hover:border-slate-300">
              <div className="text-slate-700 text-xs font-extrabold select-none tracking-wide">
                {Math.round(zoom.scale * 100)}%
              </div>

              <div className="h-4 w-[1px] bg-slate-200" />

              {/* Zoom Out */}
              <button
                onClick={() => {
                  const newScale = Math.max(1.0, zoom.scale - 0.2);
                  adjustZoomScaleWithCenter(newScale);
                }}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 flex items-center justify-center text-slate-600 transition-all active:scale-95"
                title="축소 (Zoom Out)"
              >
                <i className="fa-solid fa-minus text-xs"></i>
              </button>

              {/* Zoom Slider */}
              <div className="flex items-center px-1">
                <input
                  type="range"
                  min="1.0"
                  max="4.0"
                  step="0.01"
                  value={zoom.scale}
                  onChange={(e) => {
                    const newScale = parseFloat(e.target.value);
                    adjustZoomScaleWithCenter(newScale);
                  }}
                  className="w-24 h-1 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600 focus:outline-none focus:ring-0"
                />
              </div>

              {/* Zoom In */}
              <button
                onClick={() => {
                  const newScale = Math.min(4.0, zoom.scale + 0.2);
                  adjustZoomScaleWithCenter(newScale);
                }}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 flex items-center justify-center text-slate-600 transition-all active:scale-95"
                title="확대 (Zoom In)"
              >
                <i className="fa-solid fa-plus text-xs"></i>
              </button>

              {/* Reset */}
              <button
                onClick={() => {
                  setZoom({ scale: 1.5, x: 0, y: 0 });
                }}
                className="px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-600 text-blue-600 hover:text-white border border-blue-200 flex items-center justify-center text-xs font-bold transition-all active:scale-95"
                title="초기화"
              >
                초기화
              </button>

              <div className="h-4 w-[1px] bg-slate-200" />

              {/* Exit */}
              <button
                onClick={handleExitZoom}
                className="px-4 py-1.5 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center text-xs font-bold transition-all active:scale-95 shadow-lg shadow-red-500/20"
              >
                닫기
              </button>
            </div>
          </div>
        )}
    </div>
  );
}

function PdfCanvas({ 
  pageNum, 
  isActive, 
  onDoubleClick 
}: { 
  pageNum: number; 
  isActive: boolean; 
  onDoubleClick?: (e: React.MouseEvent) => void; 
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDoc = useSlideStore(state => state.pdfDoc);
  
  useEffect(() => {
      let renderTask: any;
      let isCancelled = false;

      if (pdfDoc && canvasRef.current) {
          const fetchPage = async () => {
             const page = await pdfDoc.getPage(pageNum);
             if (isCancelled) return;
             const viewport = page.getViewport({ scale: 1.5 });
             const canvas = canvasRef.current;
             if (!canvas) return;
             const ctx = canvas.getContext('2d');
             if (!ctx) return;
             canvas.height = viewport.height;
             canvas.width = viewport.width;

             renderTask = page.render({ canvasContext: ctx, viewport });
             try {
               await renderTask.promise;
             } catch (err: any) {
               if (err.name !== 'RenderingCancelledException') {
                 console.error(err);
               }
             }
          };
          fetchPage().catch(console.error);
      }
      return () => { 
        isCancelled = true;
        if (renderTask) {
          renderTask.cancel(); 
        }
      };
  }, [pdfDoc, pageNum]);

  return (
      <div 
        data-page={pageNum}
        className="pdf-wrapper w-full flex justify-center mb-8 relative group" 
        style={{ transition: 'transform 0.1s ease-out' }}
        onDoubleClick={onDoubleClick}
      >
          <canvas 
              ref={canvasRef}
              data-page={pageNum}
              className={`max-w-[95%] h-auto shadow-[0_10px_30px_rgba(0,0,0,0.1)] bg-white border-2 transition-all duration-300 pdf-page-canvas rounded-xl cursor-pointer hover:-translate-y-1 hover:shadow-[0_15px_35px_rgba(0,0,0,0.15)] ${isActive ? 'ring-4 ring-blue-500 border-transparent' : 'border-slate-300'}`}
              onClick={() => canvasRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          ></canvas>
      </div>
  );
}
