'use client';

import { useState, useEffect, use } from 'react';
import dynamic from 'next/dynamic';
import { useSlideStore } from '@/store/useSlideStore';
import { getProjectData } from '@/actions/projectActions';

const PdfViewer = dynamic(() => import('@/components/PdfViewer'), { ssr: false });
import AnalysisPanel from '@/components/AnalysisPanel';
import ControlPanel from '@/components/ControlPanel';
import DebugConsole from '@/components/DebugConsole';

export default function ProjectWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const [isPanelExpanded, setIsPanelExpanded] = useState(true);
  const { setActiveProjectId, hydrateProject } = useSlideStore();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setActiveProjectId(resolvedParams.id);
    getProjectData(resolvedParams.id).then(res => {
      if (res.success) {
        hydrateProject(res.data);
      }
      setLoading(false);
    });
  }, [resolvedParams.id, setActiveProjectId, hydrateProject]);

  if (loading) {
    return <div className="h-screen w-full flex justify-center items-center bg-slate-200">
       <div className="w-8 h-8 rounded-full border-4 border-slate-300 border-t-blue-600 animate-spin"></div>
    </div>;
  }

  return (
    <div className="bg-slate-200 h-screen flex flex-col overflow-hidden text-slate-800 font-sans relative">
      {/* 뒤로가기 오버레이 버튼 (우측 상단 둥둥 떠있게) */}
      <button 
        onClick={() => window.location.href = '/'}
        className="absolute top-4 left-4 z-50 bg-slate-900/80 hover:bg-slate-800 text-white shadow-lg backdrop-blur px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center group"
      >
        <i className="fa-solid fa-arrow-left mr-2 group-hover:-translate-x-1 transition-transform"></i>
        대시보드로 돌아가기
      </button>

      {/* 상단 섹션 */}
      <div className="flex-1 flex flex-row overflow-hidden bg-white shadow-sm z-10">
        <PdfViewer />
        <AnalysisPanel />
      </div>

      {/* 하단 섹션 (데이터 제어 및 디버그) - 폴딩 UI 적용 */}
      <div id="bottom-panel" className={`${isPanelExpanded ? 'h-56' : 'h-0'} flex bg-white border-t border-slate-300 shrink-0 relative z-30 shadow-[0_-5px_20px_rgba(0,0,0,0.05)] transition-all duration-300`}>
        
        {/* 폴딩 토글 버튼 */}
        <button 
          onClick={() => setIsPanelExpanded(!isPanelExpanded)}
          className="absolute -top-7 left-1/2 -translate-x-1/2 bg-white border border-slate-300 border-b-0 rounded-t-xl px-6 py-1 text-slate-500 hover:text-blue-600 shadow-[0_-3px_5px_rgba(0,0,0,0.03)] z-40 transition-colors"
        >
          <i className={`fa-solid ${isPanelExpanded ? 'fa-chevron-down' : 'fa-chevron-up'}`}></i>
        </button>
        
        <ControlPanel />
        <DebugConsole />
      </div>
    </div>
  );
}
