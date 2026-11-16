import { supabase } from '@/lib/auth';
import { ensureUserProfileExists, getUserTokens, deductTokens, syncMethodCosts, rechargeTokens, refundTokens } from '@/services/tokenService';

// Module-level cost sync trigger on import
syncMethodCosts().catch(e => console.error("[STARTUP_SYNC] Method cost sync failed:", e));

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  folder?: string;
}

export async function getProjects(): Promise<ProjectMeta[]> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return [];

  // Ensure public.users profile exists
  await ensureUserProfileExists(userData.user.id);

  const { data, error } = await supabase
    .from('projects')
    .select('id, title, created_at, settings')
    .order('created_at', { ascending: false });

  if (error || !data) return [];

  return data.map(p => ({
    id: p.id,
    name: p.title,
    createdAt: p.created_at,
    updatedAt: (p.settings as any)?.updated_at || p.created_at,
    folder: (p.settings as any)?.folder || undefined
  }));
}

export async function createProject(name: string, folderName?: string): Promise<string> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) throw new Error('Not authenticated');

  // Ensure public.users profile exists
  await ensureUserProfileExists(userData.user.id);

  const settings: any = { updated_at: new Date().toISOString() };
  if (folderName && folderName.trim().length > 0) {
    settings.folder = folderName.trim();
  }

  const { data, error } = await supabase
    .from('projects')
    .insert({ title: name, user_id: userData.user.id, settings })
    .select('id')
    .single();

  if (error || !data) throw new Error('Failed to create project');
  return data.id;
}

export async function saveThread(id: string, page: number, threads: any[]) {
  const { error } = await supabase
    .from('slides')
    .upsert({ project_id: id, slide_number: page, ai_threads: threads }, { onConflict: 'project_id, slide_number' });
  if (error) console.error(error);
}

export async function getProjectData(id: string) {
  const { data: projData, error: projErr } = await supabase
    .from('projects')
    .select('*')
    .eq('id', id)
    .single();

  if (projErr || !projData) return { success: false, error: 'Project not found' };

  const { data: slidesData, error: slidesErr } = await supabase
    .from('slides')
    .select('*')
    .eq('project_id', id);

  const slidesObj: Record<number, any> = {};
  if (slidesData) {
    slidesData.forEach(s => {
      const summary = s.summary || '';
      const isAnalyzed = summary && summary !== '상세 분석이 필요합니다.' && !summary.startsWith('⚠️');
      slidesObj[s.slide_number] = {
        aiThreads: s.ai_threads || [],
        summary: summary,
        quiz: s.quiz?.questions ? s.quiz : { questions: Array.isArray(s.quiz) ? s.quiz : [], incorrect: [], report: "" },
        status: isAnalyzed ? 'analyzed' : 'pending',
        relation: '',
        memo: s.quiz?.memo || "",
        transcript: s.quiz?.transcript || "",
        imageOverview: s.image_overview || undefined,
        method: s.method || 'lite'
      };
    });
  }

  const { data: userData } = await supabase.auth.getUser();
  let hasPdf = false;
  let hasTranscript = false;
  let tokens = { purchased: 1400, remaining: 1400 };

  if (userData?.user) {
    await ensureUserProfileExists(userData.user.id);
    tokens = await getUserTokens(userData.user.id);

    const { data: files } = await supabase.storage.from('project-files').list(`${userData.user.id}/${id}`);
    if (files) {
      hasPdf = files.some(f => f.name === 'document.pdf');
      hasTranscript = files.some(f => f.name === 'transcript.txt');
    }
  }

  const settings = projData.settings as any || {};

  return {
    success: true,
    data: {
      meta: {
        id: projData.id,
        name: projData.title,
        createdAt: projData.created_at,
        updatedAt: settings.updated_at || projData.created_at
      },
      global: {
        overview: settings.global_overview || "데이터 없음",
        chapterMap: settings.chapter_map || ""
      },
      pagesText: settings.pages_text || [],
      batchJob: settings.batch_job || null,
      slides: slidesObj,
      hasPdf,
      hasTranscript,
      tokens
    }
  };
}

// projects.settings(jsonb)는 "읽고 → 고쳐서 → 통째로 쓰는" 방식이라, 같은 탭에서 두 저장이 겹치면
// 나중에 쓴 쪽이 먼저 쓴 쪽의 변경(예: 진행 중인 배치 작업 정보)을 덮어쓸 수 있습니다.
// 프로젝트별로 설정 쓰기를 한 줄로 세워 이를 방지합니다.
const settingsLocks = new Map<string, Promise<unknown>>();

function withSettingsLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const run = (settingsLocks.get(id) || Promise.resolve()).then(fn, fn);
  settingsLocks.set(id, run.catch(() => undefined));
  return run;
}

// updated_at 갱신은 정렬용 메타데이터일 뿐이므로 프로젝트당 30초에 1회로 제한
// (일괄 분석 시 슬라이드마다 SELECT+UPDATE가 추가로 나가던 것을 방지)
const lastTouchAt = new Map<string, number>();

async function touchUpdate(id: string) {
  return withSettingsLock(id, async () => {
    const now = Date.now();
    if (now - (lastTouchAt.get(id) || 0) < 30000) return;
    lastTouchAt.set(id, now);
    const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
    if (data) {
      const settings = data.settings as any || {};
      settings.updated_at = new Date().toISOString();
      await supabase.from('projects').update({ settings }).eq('id', id);
    }
  });
}

/** 진행 중인 배치 분석 작업 정보를 프로젝트 설정에 저장 (null이면 삭제) */
export async function saveBatchJob(id: string, job: any | null) {
  return withSettingsLock(id, async () => {
    const { data, error } = await supabase.from('projects').select('settings').eq('id', id).single();
    if (error || !data) throw new Error("프로젝트 설정을 불러오지 못했습니다.");
    const settings = data.settings as any || {};
    if (job) settings.batch_job = job;
    else delete settings.batch_job;
    const { error: updateErr } = await supabase.from('projects').update({ settings }).eq('id', id);
    if (updateErr) throw new Error(updateErr.message);
  });
}

export async function saveGlobalOverview(id: string, overview: string, chapterMap?: string) {
  return withSettingsLock(id, async () => {
    const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
    if (data) {
      const settings = data.settings as any || {};
      settings.global_overview = overview;
      if (chapterMap) settings.chapter_map = chapterMap;
      settings.updated_at = new Date().toISOString();
      await supabase.from('projects').update({ settings }).eq('id', id);
    }
  });
}

export async function saveSlideData(id: string, page: number, data: any) {
  let finalSummary = data.summary || '';
  if (data.relation && !finalSummary.includes('> **맥락 및 관계:**')) {
    finalSummary = `> **맥락 및 관계:** ${data.relation}\n\n${finalSummary}`;
  }
  
  const upsertPayload: any = {
    project_id: id,
    slide_number: page,
    summary: finalSummary,
    ai_threads: data.aiThreads || [],
    image_overview: data.imageOverview || null,
    // 스키마 변경 없이 보존하기 위해 메모·매핑된 강의록을 quiz(jsonb)에 함께 저장
    quiz: { ...(data.quiz || { questions: [], incorrect: [], report: "" }), memo: data.memo || "", transcript: data.transcript || "" },
    method: data.method || 'lite'
  };

  if (data.input_tokens !== undefined) upsertPayload.input_tokens = data.input_tokens;
  if (data.output_tokens !== undefined) upsertPayload.output_tokens = data.output_tokens;
  if (data.request !== undefined) upsertPayload.request = data.request;
  if (data.response !== undefined) upsertPayload.response = data.response;

  const { error } = await supabase.from('slides').upsert(upsertPayload, { onConflict: 'project_id, slide_number' });
  if (!error) {
    await touchUpdate(id);
  } else {
    console.error("Slide data save error:", error);
  }
}

export async function uploadProjectPDF(id: string, formData: FormData) {
  const file = formData.get('file') as File;
  if (!file) return { success: false, error: "No file found" };

  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return { success: false, error: "Not authenticated" };

  const path = `${userData.user.id}/${id}/document.pdf`;
  const { error } = await supabase.storage.from('project-files').upload(path, file, { upsert: true });

  if (error) return { success: false, error: error.message };

  await touchUpdate(id);
  return { success: true };
}

export async function uploadProjectTranscript(id: string, formData: FormData) {
  const file = formData.get('file') as File;
  if (!file) return { success: false, error: "No file found" };

  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return { success: false, error: "Not authenticated" };

  const path = `${userData.user.id}/${id}/transcript.txt`;
  const { error } = await supabase.storage.from('project-files').upload(path, file, { upsert: true });

  if (error) return { success: false, error: error.message };

  await touchUpdate(id);
  return { success: true };
}

export async function saveProjectPagesText(id: string, pagesText: any[]) {
  return withSettingsLock(id, async () => {
    const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
    if (data) {
      const settings = data.settings as any || {};
      settings.pages_text = pagesText;
      settings.updated_at = new Date().toISOString();
      await supabase.from('projects').update({ settings }).eq('id', id);
    }
  });
}

/**
 * 토큰 차감 Server Action
 */
export async function deductTokensAction(method: 'lite' | 'deep', count: number = 1) {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) throw new Error("로그인이 필요합니다.");
  return await deductTokens(userData.user.id, method, count);
}

/**
 * 유저 토큰 잔액 조회 Server Action
 */
export async function getUserTokensAction() {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return { purchased: 0, remaining: 0 };
  return await getUserTokens(userData.user.id);
}

/**
 * 유저 토큰 데모 충전 Server Action
 */
export async function rechargeTokensAction(amount: number = 1400) {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) throw new Error("로그인이 필요합니다.");
  return await rechargeTokens(userData.user.id, amount);
}

/**
 * 토큰 환불 Server Action
 */
export async function refundTokensAction(method: 'lite' | 'deep', count: number = 1) {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) throw new Error("로그인이 필요합니다.");
  return await refundTokens(userData.user.id, method, count);
}

/**
 * 프로젝트 폴더 지정 Server Action
 */
export async function updateProjectFolder(id: string, folderName: string | null) {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) throw new Error("로그인이 필요합니다.");

  const { data, error } = await supabase
    .from('projects')
    .select('settings')
    .eq('id', id)
    .single();
    
  if (error || !data) throw new Error("프로젝트를 찾을 수 없습니다.");
  
  const settings = data.settings as any || {};
  if (folderName && folderName.trim().length > 0) {
    settings.folder = folderName.trim();
  } else {
    delete settings.folder;
  }
  settings.updated_at = new Date().toISOString();
  
  const { error: updateError } = await supabase
    .from('projects')
    .update({ settings })
    .eq('id', id);
    
  if (updateError) throw new Error("폴더 설정 변경에 실패했습니다: " + updateError.message);
  return { success: true };
}

