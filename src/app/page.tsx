'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getProjects, createProject, getUserTokensAction, rechargeTokensAction } from '@/actions/projectActions';
import { supabase, signOut } from '@/lib/auth';
import AuthModal from '@/components/AuthModal';

export default function LandingPage() {
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<any>(null);
  const [tokens, setTokens] = useState<{ purchased: number; remaining: number } | null>(null);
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

    return () => subscription.unsubscribe();
  }, []);

  const handleCreateNew = async () => {
    const name = prompt("새 프로젝트 이름을 입력하세요:");
    if (!name) return;

    setLoading(true);
    try {
      const id = await createProject(name);
      router.push(`/project/${id}`);
    } catch (err: any) {
      console.error("Project Creation Error:", err);
      alert(`프로젝트 생성에 실패했습니다: ${err.message}`);
      setLoading(false);
    }
  };
  
  const handleLogout = async () => {
    await signOut();
    setSession(null);
    setProjects([]);
  };

  if (loading) {
     return <div className="min-h-screen bg-slate-50 flex justify-center items-center">
       <div className="w-8 h-8 rounded-full border-4 border-slate-200 border-t-blue-600 animate-spin"></div>
     </div>;
  }
  
  if (!session) {
      return <AuthModal onSuccess={() => {}} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 p-10 font-sans text-slate-800">
      <div className="max-w-5xl mx-auto">
        <div className="flex justify-between items-center mb-10">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">프로젝트 대시보드</h1>
            <p className="text-slate-500 mt-2">분석을 진행할 문서 세션을 선택하거나 새로 만드세요.</p>
          </div>
          <div className="flex items-center gap-4">
              {tokens && (
                <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2 shadow-sm shrink-0">
                  <i className="fa-solid fa-coins text-amber-500 text-sm animate-pulse"></i>
                  <span className="text-xs font-bold text-slate-500">나의 토큰:</span>
                  <span className="text-sm font-extrabold text-amber-600">{tokens.remaining.toLocaleString()}개</span>
                  <button 
                    onClick={async () => {
                      if (confirm("데모용 무료 토큰 1,400개를 충전하시겠습니까?")) {
                        try {
                          const res = await rechargeTokensAction(1400);
                          setTokens({ purchased: res.purchased, remaining: res.remaining });
                          alert("1,400 토큰이 충전되었습니다!");
                        } catch (err: any) {
                          alert(`충전에 실패했습니다: ${err.message}`);
                        }
                      }
                    }}
                    className="ml-2 bg-amber-500 hover:bg-amber-600 text-white font-bold text-[10px] px-2 py-1 rounded-lg transition-colors shadow-sm"
                  >
                    충전
                  </button>
                </div>
              )}
              <button 
                onClick={handleLogout}
                className="text-slate-500 hover:text-slate-800 px-4 py-2 font-medium transition-colors"
              >
                로그아웃
              </button>
              <button 
                onClick={handleCreateNew}
                className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded-xl font-medium shadow-sm transition-colors flex items-center"
              >
                <i className="fa-solid fa-plus mr-2"></i> 새 프로젝트 생성
              </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {projects.map(proj => (
            <div 
              key={proj.id} 
              onClick={() => router.push(`/project/${proj.id}`)}
              className="bg-white border border-slate-200 rounded-2xl p-6 cursor-pointer hover:border-blue-300 hover:shadow-md transition-all group"
            >
              <div className="flex justify-between items-start mb-4">
                 <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                   <i className="fa-regular fa-folder-open text-xl"></i>
                 </div>
                 <span className="text-[10px] text-slate-400 font-mono tracking-wider">
                   {proj.id.includes('-') ? proj.id.split('-')[0] : proj.id.substring(0, 8)}
                 </span>
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-1 group-hover:text-blue-600 transition-colors">{proj.name}</h3>
              <p className="text-xs text-slate-500 mb-4 flex items-center">
                <i className="fa-regular fa-clock mr-1.5"></i> {new Date(proj.updatedAt).toLocaleDateString()} 업데이트됨
              </p>
            </div>
          ))}
          {projects.length === 0 && (
             <div className="col-span-full py-20 text-center text-slate-400 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
                <i className="fa-solid fa-folder-plus text-4xl mb-4 text-slate-300"></i>
                <p>생성된 프로젝트가 없습니다.<br/>새 프로젝트를 생성하여 분석을 시작하세요.</p>
             </div>
          )}
        </div>
      </div>
    </div>
  );
}
