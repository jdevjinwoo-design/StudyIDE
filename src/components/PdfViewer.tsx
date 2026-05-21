'use client';

import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
import { useSlideStore } from '@/store/useSlideStore';
import { logger } from '@/utils/logger';
import { uploadProjectPDF } from '@/actions/projectActions';
import { supabase } from '@/lib/auth';

export default function PdfViewer() {
  const { setPdfDoc, setTotalPages, setCurrentSlideIndex, addPageText, clearPagesText, initSlideData, currentSlideIndex, totalPages, activeProjectId, hasSourcePdf, setHasSourcePdf } = useSlideStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [canvases, setCanvases] = useState<number[]>([]);
  
  // Zoom mode states
  const [isZoomMode, setIsZoomMode] = useState(false);
  const [zoomScale, setZoomScale] = useState(1.5);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });

  const handleEnterZoom = (initialScale: number = 1.5) => {
    setZoomScale(initialScale);
    setPanOffset({ x: 0, y: 0 });
    setIsZoomMode(true);
    logger.info("학습 자료 상세 줌 모드 활성화됨");
  };

  const handleExitZoom = () => {
    setIsZoomMode(false);
    setZoomScale(1.0);
    setPanOffset({ x: 0, y: 0 });
    logger.info("스크롤 보기 모드로 복귀");
  };

  useEffect(() => {
    // 프로젝트 ID가 있고, 화면에 PDF가 없는데, 서버에 PDF가 저장되어 있다고 판단되면 자동 로드 시작
    if (activeProjectId && hasSourcePdf && totalPages === 0 && !isRendering) {
      setIsRendering(true);
      logger.info("서버 저장소에서 PDF 자동 로드를 시도합니다...");
      
      supabase.auth.getUser().then(({ data: userData }) => {
        if (!userData?.user) throw new Error("로그인이 필요합니다.");
        const path = `${userData.user.id}/${activeProjectId}/document.pdf`;
        return supabase.storage.from('project-files').download(path);
      })
      .then(({ data, error }) => {
        if (error || !data) throw new Error("PDF 파일을 클라우드에서 찾을 수 없습니다.");
        return data.arrayBuffer();
      })
        .then(buffer => {
          const typedarray = new Uint8Array(buffer);
          return pdfjsLib.getDocument({ data: typedarray }).promise;
        })
        .then(async (doc) => {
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
        })
        .catch(err => {
          logger.error(`자동 복구 실패: ${err.message}`);
          setIsRendering(false);
        });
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

  // Handle entering Zoom Mode via wheel/pinch on the main scrollable container
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
        if (e.deltaY < 0) {
          handleEnterZoom(1.3);
        }
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        handleEnterZoom(1.3);
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    container.addEventListener('touchstart', handleTouchStart, { passive: false });

    return () => {
      container.removeEventListener('wheel', handleWheel);
      container.removeEventListener('touchstart', handleTouchStart);
    };
  }, []);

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

        <div ref={containerRef} id="pdf-scroll-container" className="flex-1 overflow-y-auto p-6 flex flex-col items-center relative bg-slate-100/50">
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
                        // Create a fake event object to pass to handleFileUpload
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

            <div className="w-full flex-col items-center">
               {canvases.map(pageNum => (
                 <PdfCanvas 
                   key={pageNum} 
                   pageNum={pageNum} 
                   isActive={currentSlideIndex === pageNum} 
                   onDoubleClick={() => handleEnterZoom(1.5)} 
                 />
               ))}
            </div>
            {totalPages !== 0 && <div className="h-10 w-full shrink-0"></div>}
        </div>

        {/* 스마트 인터랙티브 줌 워크스페이스 오버레이 */}
        {isZoomMode && (
          <ZoomOverlay
            pageNum={currentSlideIndex}
            onClose={handleExitZoom}
            scale={zoomScale}
            setScale={setZoomScale}
            panOffset={panOffset}
            setPanOffset={setPanOffset}
          />
        )}
    </div>
  );
}

function PdfCanvas({ 
  pageNum, 
  isActive, 
  zoomScale = 1.0, 
  onDoubleClick 
}: { 
  pageNum: number; 
  isActive: boolean; 
  zoomScale?: number; 
  onDoubleClick?: () => void; 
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
        className="pdf-wrapper w-full flex justify-center mb-8 relative group" 
        style={{ transition: 'transform 0.1s ease-out' }}
        onDoubleClick={onDoubleClick}
      >
          <canvas 
              ref={canvasRef}
              data-page={pageNum}
              className={`max-w-[95%] h-auto shadow-[0_10px_30px_rgba(0,0,0,0.1)] bg-white border-2 transition-all duration-300 pdf-page-canvas rounded-xl cursor-pointer hover:-translate-y-1 hover:shadow-[0_15px_35px_rgba(0,0,0,0.15)] ${isActive ? 'ring-4 ring-blue-500 border-transparent' : 'border-slate-300'}`}
              style={{ transform: `scale(${zoomScale})`, transformOrigin: 'top center' }}
              onClick={() => canvasRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
          ></canvas>
      </div>
  );
}

interface ZoomOverlayProps {
  pageNum: number;
  onClose: () => void;
  scale: number;
  setScale: (s: number) => void;
  panOffset: { x: number; y: number };
  setPanOffset: (offset: { x: number; y: number }) => void;
}

function ZoomOverlay({
  pageNum,
  onClose,
  scale,
  setScale,
  panOffset,
  setPanOffset
}: ZoomOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDoc = useSlideStore(state => state.pdfDoc);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [touchStartDist, setTouchStartDist] = useState<number | null>(null);
  const [touchStartScale, setTouchStartScale] = useState<number>(1);
  const [lastTouchPos, setLastTouchPos] = useState<{ x: number, y: number } | null>(null);

  useEffect(() => {
    let renderTask: any;
    let isCancelled = false;

    if (pdfDoc && canvasRef.current) {
      const fetchPage = async () => {
        const page = await pdfDoc.getPage(pageNum);
        if (isCancelled) return;
        
        // Render at 2.5x resolution to make zoomed text extremely crisp
        const viewport = page.getViewport({ scale: 2.5 });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        
        canvas.height = viewport.height;
        canvas.width = viewport.width;

        // Set style width and height to fit the viewport nicely
        const container = containerRef.current;
        if (container) {
          const containerWidth = container.clientWidth;
          const containerHeight = container.clientHeight;
          
          // Calculate scale to fit page inside container
          const widthScale = (containerWidth * 0.8) / viewport.width;
          const heightScale = (containerHeight * 0.8) / viewport.height;
          const fitScale = Math.min(widthScale, heightScale);
          
          canvas.style.width = `${viewport.width * fitScale}px`;
          canvas.style.height = `${viewport.height * fitScale}px`;
        }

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

  // Event handlers for dragging (panning)
  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    setDragStart({ x: e.clientX - panOffset.x, y: e.clientY - panOffset.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPanOffset({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Wheel zoom
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const zoomFactor = 0.1;
    let newScale = scale + (e.deltaY < 0 ? zoomFactor : -zoomFactor);
    newScale = Math.max(1.0, Math.min(newScale, 5));
    if (newScale <= 1.0) {
      onClose();
    } else {
      setScale(newScale);
    }
  };

  // Touch handlers for panning & pinch-to-zoom
  const getTouchDistance = (t1: React.Touch, t2: React.Touch) => {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      setLastTouchPos({ x: touch.clientX, y: touch.clientY });
    } else if (e.touches.length === 2) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      setTouchStartDist(dist);
      setTouchStartScale(scale);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && lastTouchPos) {
      const touch = e.touches[0];
      const dx = touch.clientX - lastTouchPos.x;
      const dy = touch.clientY - lastTouchPos.y;
      setPanOffset({
        x: panOffset.x + dx,
        y: panOffset.y + dy
      });
      setLastTouchPos({ x: touch.clientX, y: touch.clientY });
    } else if (e.touches.length === 2 && touchStartDist !== null) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const factor = dist / touchStartDist;
      let newScale = touchStartScale * factor;
      newScale = Math.max(1.0, Math.min(newScale, 5));
      setScale(newScale);
    }
  };

  const handleTouchEnd = () => {
    setTouchStartDist(null);
    setLastTouchPos(null);
  };

  return (
    <div 
      ref={containerRef}
      className="absolute inset-0 bg-slate-900/90 backdrop-blur-xl z-50 flex flex-col justify-between overflow-hidden select-none"
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top Header info */}
      <div className="flex justify-between items-center p-6 text-white shrink-0 z-10 bg-gradient-to-b from-slate-900/50 to-transparent">
        <div className="flex items-center gap-2">
          <span className="bg-blue-500 text-xs px-2.5 py-1 rounded-full font-bold">Zoom Mode</span>
          <span className="text-sm font-semibold text-slate-300">슬라이드 {pageNum}</span>
        </div>
        <button 
          onClick={onClose}
          className="w-10 h-10 flex items-center justify-center bg-white/10 hover:bg-red-500/80 rounded-full transition-all duration-200 group border border-white/10"
        >
          <i className="fa-solid fa-xmark text-lg group-hover:scale-110"></i>
        </button>
      </div>

      {/* Main Workspace */}
      <div 
        className="flex-1 w-full relative flex items-center justify-center overflow-hidden cursor-grab active:cursor-grabbing"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        <canvas
          ref={canvasRef}
          className="shadow-[0_20px_50px_rgba(0,0,0,0.5)] bg-white rounded-2xl pointer-events-none transition-transform duration-75 ease-out"
          style={{
            transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        />
      </div>

      {/* Glassmorphic floating control bar */}
      <div className="flex justify-center p-8 shrink-0 z-10 bg-gradient-to-t from-slate-900/50 to-transparent">
        <div className="bg-white/10 backdrop-blur-md border border-white/10 px-6 py-3 rounded-full flex items-center gap-4 shadow-2xl transition-all duration-300 hover:bg-white/15 hover:border-white/20">
          <div className="text-white text-xs font-bold mr-2 select-none tracking-wide">
            {Math.round(scale * 100)}%
          </div>

          <div className="h-4 w-[1px] bg-white/20" />

          {/* Zoom Out */}
          <button
            onClick={() => {
              const newScale = Math.max(1.0, scale - 0.25);
              if (newScale <= 1.0) onClose();
              else setScale(newScale);
            }}
            className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/20 border border-white/5 flex items-center justify-center text-white transition-all active:scale-95 animate-pulse-once"
            title="축소 (Zoom Out)"
          >
            <i className="fa-solid fa-minus text-xs"></i>
          </button>

          {/* Reset */}
          <button
            onClick={() => {
              setScale(1.5);
              setPanOffset({ x: 0, y: 0 });
            }}
            className="px-3 py-1 rounded-full bg-blue-500/20 hover:bg-blue-500 text-blue-300 hover:text-white border border-blue-500/30 flex items-center justify-center text-xs font-bold transition-all active:scale-95"
            title="1.5배율 초기화"
          >
            1.5x 리셋
          </button>

          {/* Zoom In */}
          <button
            onClick={() => {
              setScale(Math.min(5.0, scale + 0.25));
            }}
            className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/20 border border-white/5 flex items-center justify-center text-white transition-all active:scale-95"
            title="확대 (Zoom In)"
          >
            <i className="fa-solid fa-plus text-xs"></i>
          </button>

          <div className="h-4 w-[1px] bg-white/20" />

          {/* Exit */}
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center text-xs font-bold transition-all active:scale-95 shadow-lg shadow-red-500/20"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
