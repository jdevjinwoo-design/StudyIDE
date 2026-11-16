'use client';

import { useState, useEffect, use, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useSlideStore } from '@/store/useSlideStore';
import { getProjectData } from '@/actions/projectActions';
import { supabase } from '@/lib/auth';
import AuthModal from '@/components/AuthModal';

const PdfViewer = dynamic(() => import('@/components/PdfViewer'), { ssr: false });
import AnalysisPanel from '@/components/AnalysisPanel';
import ControlPanel from '@/components/ControlPanel';
import DebugConsole from '@/components/DebugConsole';

const slide_mid_throttle = true;

export default function ProjectWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const projectId = resolvedParams.id;
  const [isPanelExpanded, setIsPanelExpanded] = useState(true);
  // 개발자용 로그 콘솔은 기본적으로 숨김 (필요할 때만 펼침)
  const [showDebug, setShowDebug] = useState(false);
  const { setActiveProjectId, hydrateProject, clearAll } = useSlideStore();
  
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<any>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [leftWidth, setLeftWidth] = useState(50);
  const isDraggingRef = useRef(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Synchronous state adjustment when projectId changes to avoid visual flash/loading screen
  const [lastProjectId, setLastProjectId] = useState<string | null>(null);
  if (lastProjectId !== projectId) {
    setLastProjectId(projectId);
    const hasCache = typeof window !== 'undefined' ? !!localStorage.getItem(`project_data_${projectId}`) : false;
    setLoading(!hasCache);
    
    if (typeof window !== 'undefined') {
      const cached = localStorage.getItem(`project_data_${projectId}`);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          hydrateProject(parsed);
          setActiveProjectId(projectId);
        } catch (e) {
          console.error("Failed to parse cached project data:", e);
        }
      }
    }
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setSessionChecked(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (session) {
      setActiveProjectId(projectId);
      getProjectData(projectId).then(res => {
        if (res.success) {
          hydrateProject(res.data);
          // Update local cache
          localStorage.setItem(`project_data_${projectId}`, JSON.stringify(res.data));
        }
        setLoading(false);
      });
    }
    return () => {
      clearAll();
    };
  }, [projectId, session, setActiveProjectId, hydrateProject, clearAll]);

  useEffect(() => {
    if (!session || !projectId) return;

    let timer: NodeJS.Timeout;
    const unsubscribe = useSlideStore.subscribe((state) => {
      if (state.activeProjectId) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try {
            const cacheKey = `project_data_${state.activeProjectId}`;
            const cacheData = {
              global: state.globalMetadata,
              pagesText: state.pagesText,
              slides: state.slidesData,
              hasPdf: state.hasSourcePdf,
              hasTranscript: state.hasSourceTranscript,
              tokens: state.tokens,
              batchJob: state.batchJob
            };
            localStorage.setItem(cacheKey, JSON.stringify(cacheData));
          } catch (e) {
            console.error("Failed to save project cache:", e);
          }
        }, 1000); // Debounce write operations by 1 second
      }
    });

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [session, projectId]);

  useEffect(() => {
    const handleMove = (clientX: number) => {
       if (!isDraggingRef.current) return;
       const newWidth = (clientX / window.innerWidth) * 100;
       if (newWidth > 20 && newWidth < 80) {
          setLeftWidth(newWidth);
       }
    };

    const handleMouseMove = (e: MouseEvent) => handleMove(e.clientX);
    const handleTouchMove = (e: TouchEvent) => handleMove(e.touches[0].clientX);

    const handleUp = () => {
       if (isDraggingRef.current) {
          isDraggingRef.current = false;
          document.body.style.cursor = 'default';
          document.body.style.userSelect = 'auto';
       }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleTouchMove);
    window.addEventListener('touchend', handleUp);
    
    return () => {
       window.removeEventListener('mousemove', handleMouseMove);
       window.removeEventListener('mouseup', handleUp);
       window.removeEventListener('touchmove', handleTouchMove);
       window.removeEventListener('touchend', handleUp);
    };
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(err => {
            console.error(`Error attempting to enable fullscreen: ${err.message}`);
        });
    } else {
        if (document.exitFullscreen) {
            document.exitFullscreen();
        }
    }
  };

  const handleMouseDown = () => {
    isDraggingRef.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  if (!sessionChecked) {
    return <div className="h-screen w-full flex justify-center items-center bg-slate-200">
       <div className="w-8 h-8 rounded-full border-4 border-slate-300 border-t-blue-600 animate-spin"></div>
    </div>;
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-[#fafbfe] flex justify-center items-center">
        <AuthModal onSuccess={() => {
          supabase.auth.getSession().then(({ data: { session } }) => {
            setSession(session);
          });
        }} />
      </div>
    );
  }

  if (loading) {
    return <div className="h-screen w-full flex justify-center items-center bg-slate-200">
       <div className="w-8 h-8 rounded-full border-4 border-slate-300 border-t-blue-600 animate-spin"></div>
    </div>;
  }

  return (
    <div className="bg-slate-200 h-screen flex flex-col overflow-hidden text-slate-800 font-sans relative">
      <div className="absolute top-4 left-4 z-50 flex gap-2">
          {/* 뒤로가기 오버레이 버튼 */}
          <button 
            onClick={() => window.location.href = '/'}
            className="bg-slate-900/80 hover:bg-slate-800 text-white shadow-lg backdrop-blur px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center group"
          >
            <i className="fa-solid fa-arrow-left mr-2 group-hover:-translate-x-1 transition-transform"></i>
            대시보드로 돌아가기
          </button>

          {/* 전체화면 버튼 */}
          <button 
            onClick={toggleFullscreen}
            className="bg-slate-900/80 hover:bg-slate-800 text-white shadow-lg backdrop-blur px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center group"
          >
            <i className={`fa-solid ${isFullscreen ? 'fa-compress' : 'fa-expand'} mr-2 transition-transform`}></i>
            {isFullscreen ? '전체화면 종료' : '전체화면'}
          </button>
      </div>

      {/* 상단 섹션 */}
      <div className="flex-1 flex flex-row overflow-hidden bg-white shadow-sm z-10 relative">
        <div style={{ width: slide_mid_throttle ? `${leftWidth}%` : '50%' }} className="h-full flex-shrink-0 flex flex-col">
          <PdfViewer />
        </div>
        
        {slide_mid_throttle && (
          <div
            className="w-1.5 bg-slate-200 hover:bg-blue-400 cursor-col-resize z-30 transition-colors flex-shrink-0"
            onMouseDown={handleMouseDown}
            onTouchStart={handleMouseDown}
          />
        )}
        
        <div style={{ width: slide_mid_throttle ? `${100 - leftWidth}%` : '50%' }} className="h-full flex-shrink-0 flex flex-col">
          <AnalysisPanel />
        </div>
      </div>

      {/* 하단 섹션 (데이터 제어 및 디버그) - 폴딩 UI 적용 */}
      <div id="bottom-panel" className={`${isPanelExpanded ? 'h-[260px]' : 'h-0'} flex bg-white border-t border-slate-300 shrink-0 relative z-30 shadow-[0_-5px_20px_rgba(0,0,0,0.05)] transition-all duration-300`}>
        
        {/* 폴딩 토글 버튼 */}
        <button 
          onClick={() => setIsPanelExpanded(!isPanelExpanded)}
          className="absolute -top-7 left-1/2 -translate-x-1/2 bg-white border border-slate-300 border-b-0 rounded-t-xl px-6 py-1 text-slate-500 hover:text-blue-600 shadow-[0_-3px_5px_rgba(0,0,0,0.03)] z-40 transition-colors"
        >
          <i className={`fa-solid ${isPanelExpanded ? 'fa-chevron-down' : 'fa-chevron-up'}`}></i>
        </button>
        
        <button
          onClick={() => setShowDebug(!showDebug)}
          className={`absolute -top-7 right-4 border border-slate-300 border-b-0 rounded-t-xl px-3 py-1 text-[11px] font-bold shadow-[0_-3px_5px_rgba(0,0,0,0.03)] z-40 transition-colors ${showDebug ? 'bg-slate-900 text-emerald-400' : 'bg-white text-slate-500 hover:text-blue-600'} ${isPanelExpanded ? '' : 'hidden'}`}
          title="작업 로그 보기/숨기기"
        >
          <i className="fa-solid fa-terminal mr-1"></i>로그
        </button>

        <div className={`flex w-full h-full overflow-hidden ${isPanelExpanded ? '' : 'invisible'}`}>
          <ControlPanel wide={!showDebug} />
          {showDebug && <DebugConsole />}
        </div>
      </div>
    </div>
  );
}
