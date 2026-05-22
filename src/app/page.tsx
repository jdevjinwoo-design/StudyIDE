'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getProjects, createProject, getUserTokensAction, rechargeTokensAction, updateProjectFolder } from '@/actions/projectActions';
import { supabase, signOut } from '@/lib/auth';
import AuthModal from '@/components/AuthModal';

export default function LandingPage() {
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<any>(null);
  const [tokens, setTokens] = useState<{ purchased: number; remaining: number } | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string>('전체');
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const router = useRouter();

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const data = await getProjects();
      setProjects(data);
      const tokenData = await getUserTokensAction();
      setTokens(tokenData);
    } catch (err) {
      console.error("Dashboard Load Error:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) {
        loadDashboard();
      } else {
        setLoading(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session) {
        loadDashboard();
      }
    });

    // Hydrate custom folders list from localStorage
    const saved = localStorage.getItem('custom_folders');
    if (saved) {
      try {
        setCustomFolders(JSON.parse(saved));
      } catch (e) {
        console.error("Failed to load custom folders:", e);
      }
    }

    return () => subscription.unsubscribe();
  }, []);

  const handleCreateNew = async () => {
    const isCustomFolder = selectedFolder !== '전체' && selectedFolder !== '미분류';
    const folderPromptStr = isCustomFolder ? ` [${selectedFolder}] 폴더 내에 생성됩니다.` : "";
    const name = prompt(`새 프로젝트 이름을 입력하세요:${folderPromptStr}`);
    if (!name) return;

    setLoading(true);
    try {
      const id = await createProject(name, isCustomFolder ? selectedFolder : undefined);
      router.push(`/project/${id}`);
    } catch (err: any) {
      console.error("Project Creation Error:", err);
      alert(`프로젝트 생성에 실패했습니다: ${err.message}`);
      setLoading(false);
    }
  };

  const handleCreateFolder = () => {
    const name = prompt("생성할 새 폴더 이름을 입력하세요:");
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    if (trimmed === '전체' || trimmed === '미분류') {
      alert("예약된 이름('전체', '미분류')은 사용할 수 없습니다.");
      return;
    }
    if (customFolders.includes(trimmed)) {
      alert("이미 존재하는 폴더명입니다.");
      return;
    }
    const updated = [...customFolders, trimmed];
    setCustomFolders(updated);
    localStorage.setItem('custom_folders', JSON.stringify(updated));
    setSelectedFolder(trimmed); // Automatically switch to the newly created folder
  };

  const handleDeleteFolder = async (folderName: string) => {
    if (folderName === '전체' || folderName === '미분류') return;
    if (!confirm(`'${folderName}' 폴더를 삭제하시겠습니까?\n폴더 내의 프로젝트는 '미분류' 상태가 됩니다.`)) return;

    setLoading(true);
    try {
      const projectsInFolder = projects.filter(p => p.folder === folderName);
      for (const p of projectsInFolder) {
        await updateProjectFolder(p.id, null);
      }
      const updated = customFolders.filter(f => f !== folderName);
      setCustomFolders(updated);
      localStorage.setItem('custom_folders', JSON.stringify(updated));
      setSelectedFolder('전체');
      await loadDashboard();
    } catch (err: any) {
      alert(`폴더 삭제 실패: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleRenameFolder = async (oldName: string) => {
    if (oldName === '전체' || oldName === '미분류') return;
    const newName = prompt(`'${oldName}' 폴더의 새 이름을 입력하세요:`, oldName);
    if (!newName || !newName.trim() || newName.trim() === oldName) return;
    const trimmed = newName.trim();
    if (trimmed === '전체' || trimmed === '미분류') {
      alert("예약된 이름('전체', '미분류')은 사용할 수 없습니다.");
      return;
    }

    setLoading(true);
    try {
      const projectsInFolder = projects.filter(p => p.folder === oldName);
      for (const p of projectsInFolder) {
        await updateProjectFolder(p.id, trimmed);
      }
      
      const updated = customFolders.map(f => f === oldName ? trimmed : f);
      if (!customFolders.includes(oldName)) {
        updated.push(trimmed);
      }
      const uniqueUpdated = Array.from(new Set(updated));
      setCustomFolders(uniqueUpdated);
      localStorage.setItem('custom_folders', JSON.stringify(uniqueUpdated));
      setSelectedFolder(trimmed);
      await loadDashboard();
    } catch (err: any) {
      alert(`폴더 이름 변경 실패: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleMoveFolder = async (e: React.MouseEvent, projectId: string, currentFolder?: string) => {
    e.stopPropagation();
    const newFolder = prompt(
      `이 프로젝트를 이동할 폴더명을 입력하세요.\n(현재 폴더: ${currentFolder || '미분류'})\n\n※ 텍스트를 입력하지 않고 확인을 누르면 지정 폴더가 해제(미분류로 이동)됩니다.`,
      currentFolder || ''
    );
    if (newFolder === null) return; // 취소

    setLoading(true);
    try {
      const trimmed = newFolder.trim();
      await updateProjectFolder(projectId, trimmed.length > 0 ? trimmed : null);
      
      // If it's a new custom folder, sync it with customFolders list
      if (trimmed.length > 0 && trimmed !== '전체' && trimmed !== '미분류' && !customFolders.includes(trimmed)) {
        const updated = [...customFolders, trimmed];
        setCustomFolders(updated);
        localStorage.setItem('custom_folders', JSON.stringify(updated));
      }
      
      await loadDashboard();
    } catch (err: any) {
      alert(`폴더 이동 실패: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };
  
  const handleLogout = async () => {
    await signOut();
    setSession(null);
    setProjects([]);
  };

  if (loading) {
     return (
       <div className="min-h-screen bg-[#fafbfe] flex justify-center items-center">
         <div className="relative flex items-center justify-center">
           <div className="w-12 h-12 rounded-full border-4 border-slate-100 border-t-blue-600 animate-spin"></div>
           <span className="absolute text-[10px] font-bold text-blue-600">AI</span>
         </div>
       </div>
     );
  }
  
  if (!session) {
      return (
        <div className="min-h-screen bg-[#fafbfe] flex justify-center items-center">
          <AuthModal onSuccess={loadDashboard} />
        </div>
      );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f8fafc] via-[#f1f5f9] to-[#e2e8f0] p-6 md:p-10 font-sans text-slate-800 antialiased">
      <div className="max-w-6xl mx-auto">
        {/* 상단 통합 헤더 */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 mb-10 pb-6 border-b border-slate-200/60">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="bg-blue-600 text-white text-[10px] font-extrabold px-2.5 py-0.5 rounded-full tracking-wider shadow-sm uppercase">Studio</span>
              <span className="text-slate-400 text-xs font-medium">Interactive PDF Studio</span>
            </div>
            <h1 className="text-3xl font-black tracking-tight bg-gradient-to-r from-slate-900 via-slate-800 to-blue-900 bg-clip-text text-transparent">
              학습 프로젝트 대시보드
            </h1>
            <p className="text-slate-500 text-sm mt-1.5 font-medium">분석을 진행할 문서 세션을 관리하고 새로운 지식을 확장하세요.</p>
          </div>

          <div className="flex items-center gap-3 w-full md:w-auto self-stretch md:self-auto justify-end">
            <button 
              onClick={handleLogout}
              className="text-slate-500 hover:text-red-600 hover:bg-red-50 text-sm font-semibold px-4 py-2.5 rounded-xl transition-all duration-200"
            >
              로그아웃
            </button>
            <button 
              onClick={handleCreateFolder}
              className="bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-4 py-2.5 rounded-xl font-bold text-sm shadow-sm transition-all active:scale-[0.98] flex items-center gap-2"
            >
              <i className="fa-solid fa-folder-plus text-xs text-amber-500"></i> 새 폴더 추가
            </button>
            <button 
              onClick={handleCreateNew}
              className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white px-5 py-2.5 rounded-xl font-bold text-sm shadow-[0_4px_14px_rgba(37,99,235,0.2)] hover:shadow-[0_6px_20px_rgba(37,99,235,0.3)] transition-all active:scale-[0.98] flex items-center gap-2"
            >
              <i className="fa-solid fa-plus text-xs"></i> 새 프로젝트 생성
            </button>
          </div>
        </div>

        {/* 대시보드 통계 및 토큰 상태 카드 섹션 (글래스모피즘 & 카드) */}
        {tokens && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
            {/* 토큰 현황 스탯 카드 */}
            <div className="md:col-span-2 bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-950 text-white rounded-3xl p-6 shadow-xl relative overflow-hidden group">
              {/* 장식용 구체 그라데이션 배경 */}
              <div className="absolute top-0 right-0 w-64 h-64 bg-gradient-to-br from-blue-500/20 to-purple-500/20 rounded-full blur-3xl -mr-16 -mt-16 pointer-events-none group-hover:scale-110 transition-transform duration-700" />
              
              <div className="relative z-10 flex flex-col h-full justify-between gap-4">
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-blue-400 text-xs font-extrabold uppercase tracking-widest">My AI Power Balance</span>
                    <h2 className="text-2xl font-black mt-1">사용 가능한 분석 토큰</h2>
                  </div>
                  <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center border border-white/10 shadow-inner">
                    <i className="fa-solid fa-coins text-amber-400 text-lg animate-pulse"></i>
                  </div>
                </div>

                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-4xl font-extrabold tracking-tight bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 bg-clip-text text-transparent">
                    {tokens.remaining.toLocaleString()}
                  </span>
                  <span className="text-slate-400 text-sm font-semibold">/ {tokens.purchased.toLocaleString()} TOKENS</span>
                </div>

                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mt-2 pt-4 border-t border-white/10">
                  <p className="text-xs text-slate-300/80 font-medium leading-relaxed max-w-[70%]">
                    슬라이드 내용 요약(lite) 및 심층 강의 분석(deep) 시 토큰이 차감됩니다. 무료 데모용 토큰을 언제든 충전하세요.
                  </p>
                  <button 
                    onClick={async () => {
                      if (confirm("데모용 무료 토큰 1,400개를 충전하시겠습니까?")) {
                        try {
                          const res = await rechargeTokensAction(1400);
                          setTokens({ purchased: res.purchased, remaining: res.remaining });
                          alert("1,400 토큰이 정상적으로 충전되었습니다!");
                        } catch (err: any) {
                          alert(`충전에 실패했습니다: ${err.message}`);
                        }
                      }
                    }}
                    className="shrink-0 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 text-slate-900 font-extrabold text-xs px-4 py-2 rounded-xl transition-all shadow-[0_4px_12px_rgba(251,191,36,0.3)] hover:shadow-[0_6px_16px_rgba(251,191,36,0.4)] active:scale-95"
                  >
                    <i className="fa-solid fa-bolt mr-1"></i> 무료 토큰 충전
                  </button>
                </div>
              </div>
            </div>

            {/* AI 가이드 및 퀵 인포 카드 */}
            <div className="bg-white rounded-3xl p-6 shadow-md border border-slate-200/50 flex flex-col justify-between">
              <div>
                <span className="text-blue-600 text-xs font-bold uppercase tracking-wider">Quick Info</span>
                <h3 className="text-lg font-black text-slate-800 mt-1 mb-3">스튜디오 사용 가이드</h3>
                <ul className="space-y-2 text-xs text-slate-500 font-semibold leading-normal">
                  <li className="flex items-start gap-2">
                    <i className="fa-solid fa-check text-blue-500 mt-0.5"></i>
                    <span>PDF 학습자료를 등록하여 프로젝트 생성</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <i className="fa-solid fa-check text-blue-500 mt-0.5"></i>
                    <span>드래그 및 트랙패드 핀치 줌을 통한 정밀 검토</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <i className="fa-solid fa-check text-blue-500 mt-0.5"></i>
                    <span>강의록을 결합해 AI 스레드 및 퀴즈 출제 활용</span>
                  </li>
                </ul>
              </div>
              <div className="mt-4 pt-4 border-t border-slate-100 flex justify-between items-center text-xs text-slate-400 font-medium">
                <span>프로젝트 개수</span>
                <span className="text-slate-800 font-extrabold">{projects.length}개 운영 중</span>
              </div>
            </div>
          </div>
        )}

        {/* 프로젝트 목록 섹션 */}
        <div className="mb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-xl font-extrabold text-slate-800 flex items-center gap-2">
              <i className="fa-solid fa-list-check text-blue-600 text-sm"></i>
              내 프로젝트 목록 {selectedFolder !== '전체' && `(${selectedFolder})`}
            </h2>
            {selectedFolder !== '전체' && selectedFolder !== '미분류' && (
              <div className="flex items-center gap-1.5 ml-2">
                <button
                  onClick={() => handleRenameFolder(selectedFolder)}
                  className="text-[10px] font-bold text-slate-500 bg-white hover:bg-slate-50 hover:text-blue-600 px-2.5 py-1 rounded-lg border border-slate-200 flex items-center gap-1 transition-all shadow-sm"
                  title="폴더 이름 변경"
                >
                  <i className="fa-solid fa-pen text-[9px] text-slate-400"></i> 이름 변경
                </button>
                <button
                  onClick={() => handleDeleteFolder(selectedFolder)}
                  className="text-[10px] font-bold text-slate-500 bg-white hover:bg-red-50 hover:text-red-600 px-2.5 py-1 rounded-lg border border-slate-200 flex items-center gap-1 transition-all shadow-sm"
                  title="폴더 삭제"
                >
                  <i className="fa-solid fa-trash text-[9px] text-slate-400"></i> 폴더 삭제
                </button>
              </div>
            )}
          </div>
          <span className="text-xs text-slate-400 font-medium">최근 업데이트 순 정렬</span>
        </div>

        {/* 폴더 필터 탭 */}
        {(projects.length > 0 || customFolders.length > 0) && (
          <div className="mb-8 flex flex-wrap items-center gap-2">
            {Array.from(new Set(['전체', '미분류', ...customFolders, ...projects.map(p => p.folder).filter(Boolean)])).map(folderName => {
              const isActive = selectedFolder === folderName;
              const count = projects.filter(p => {
                if (folderName === '전체') return true;
                if (folderName === '미분류') return !p.folder;
                return p.folder === folderName;
              }).length;

              return (
                <button
                  key={folderName}
                  onClick={() => setSelectedFolder(folderName)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 border shadow-sm ${
                    isActive
                      ? 'bg-blue-600 border-blue-600 text-white shadow-blue-500/20'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-800'
                  }`}
                >
                  {folderName === '전체' ? (
                    <i className="fa-solid fa-layer-group text-[10px]"></i>
                  ) : folderName === '미분류' ? (
                    <i className="fa-solid fa-folder-minus text-[10px]"></i>
                  ) : (
                    <i className="fa-solid fa-folder text-[10px] text-amber-500"></i>
                  )}
                  <span>{folderName}</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-black ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                  }`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {projects
            .filter(proj => {
              if (selectedFolder === '전체') return true;
              if (selectedFolder === '미분류') return !proj.folder;
              return proj.folder === selectedFolder;
            })
            .map(proj => (
              <div 
                key={proj.id} 
                onClick={() => router.push(`/project/${proj.id}`)}
                className="bg-white border border-slate-200/80 rounded-2xl p-6 cursor-pointer hover:border-blue-400 hover:shadow-[0_12px_24px_rgba(59,130,246,0.06)] hover:-translate-y-1.5 transition-all duration-300 group flex flex-col justify-between min-h-[180px] shadow-sm relative overflow-hidden"
              >
                {/* 호버 장식용 배경 하이라이트 */}
                <div className="absolute top-0 left-0 w-1.5 h-full bg-blue-600 opacity-0 group-hover:opacity-100 transition-opacity" />
                
                <div>
                  <div className="flex justify-between items-start mb-4">
                     <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center transition-colors group-hover:bg-blue-600 group-hover:text-white">
                       <i className="fa-regular fa-folder-open text-lg"></i>
                     </div>
                     <div className="flex items-center gap-1.5">
                       <span 
                         onClick={(e) => handleMoveFolder(e, proj.id, proj.folder)}
                         className="text-[10px] font-bold text-slate-500 bg-amber-50 hover:bg-amber-100 hover:text-amber-700 px-2 py-0.5 rounded border border-amber-200/50 flex items-center gap-1 transition-all cursor-pointer"
                         title="클릭하여 폴더 이동"
                       >
                         <i className="fa-solid fa-folder text-amber-500"></i>
                         {proj.folder || '미분류'}
                       </span>
                       <span className="text-[10px] text-slate-400 font-mono tracking-wider bg-slate-50 px-2 py-0.5 rounded border border-slate-100">
                         ID {proj.id.includes('-') ? proj.id.split('-')[0] : proj.id.substring(0, 8)}
                       </span>
                     </div>
                  </div>
                  
                  <h3 className="text-lg font-bold text-slate-800 mb-1.5 group-hover:text-blue-600 transition-colors line-clamp-1">
                    {proj.name}
                  </h3>
                </div>

                <div className="flex justify-between items-end mt-4 pt-4 border-t border-slate-100/80">
                  <span className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5">
                    <i className="fa-regular fa-clock"></i>
                    {new Date(proj.updatedAt).toLocaleDateString()}
                  </span>
                  
                  <span className="text-xs text-blue-600 font-bold flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all transform translate-x-2 group-hover:translate-x-0">
                    열기 <i className="fa-solid fa-arrow-right text-[10px]"></i>
                  </span>
                </div>
              </div>
            ))}
          
          {projects.length === 0 && (
             <div className="col-span-full py-20 text-center text-slate-400 border-2 border-dashed border-slate-200/80 rounded-3xl bg-slate-50/50 flex flex-col items-center justify-center">
                <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4">
                  <i className="fa-solid fa-folder-plus text-2xl text-slate-300"></i>
                </div>
                <h4 className="text-slate-700 font-bold text-base mb-1">생성된 프로젝트가 없습니다</h4>
                <p className="text-xs text-slate-400">새로운 프로젝트를 생성하여 PDF 인공지능 분석을 시작하세요!</p>
                <button 
                  onClick={handleCreateNew}
                  className="mt-6 bg-blue-50 text-blue-600 hover:bg-blue-100 font-bold text-xs px-4 py-2 rounded-xl transition-all border border-blue-200"
                >
                  프로젝트 바로 만들기
                </button>
             </div>
          )}

          {projects.length > 0 && projects.filter(proj => {
            if (selectedFolder === '전체') return true;
            if (selectedFolder === '미분류') return !proj.folder;
            return proj.folder === selectedFolder;
          }).length === 0 && (
             <div className="col-span-full py-20 text-center text-slate-400 border-2 border-dashed border-slate-200/80 rounded-3xl bg-slate-50/50 flex flex-col items-center justify-center">
                <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4">
                  <i className="fa-solid fa-folder-plus text-2xl text-slate-300"></i>
                </div>
                <h4 className="text-slate-700 font-bold text-base mb-1">이 폴더에 프로젝트가 없습니다</h4>
                <p className="text-xs text-slate-400">새로운 프로젝트를 추가하거나 기존 프로젝트를 이 폴더로 지정하세요.</p>
                <button 
                  onClick={handleCreateNew}
                  className="mt-6 bg-blue-50 text-blue-600 hover:bg-blue-100 font-bold text-xs px-4 py-2 rounded-xl transition-all border border-blue-200"
                >
                  프로젝트 바로 만들기
                </button>
             </div>
          )}
        </div>
      </div>
    </div>
  );
}
