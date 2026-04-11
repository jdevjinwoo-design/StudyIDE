import { supabase } from '@/lib/auth';

interface ProjectMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export async function getProjects(): Promise<ProjectMeta[]> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) return [];

  const { data, error } = await supabase
    .from('projects')
    .select('id, title, created_at, settings')
    .order('created_at', { ascending: false });

  if (error || !data) return [];

  return data.map(p => ({
    id: p.id,
    name: p.title,
    createdAt: p.created_at,
    updatedAt: (p.settings as any)?.updated_at || p.created_at
  }));
}

export async function createProject(name: string): Promise<string> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData?.user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('projects')
    .insert({ title: name, user_id: userData.user.id })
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
      const isAnalyzed = summary && summary !== '상세 분석이 필요합니다.';
      slidesObj[s.slide_number] = {
        aiThreads: s.ai_threads || [],
        summary: summary,
        quiz: s.quiz?.questions ? s.quiz : { questions: Array.isArray(s.quiz) ? s.quiz : [], incorrect: [], report: "" },
        status: isAnalyzed ? 'analyzed' : 'pending',
        relation: '',
        memo: s.quiz?.memo || ""
      };
    });
  }

  const { data: userData } = await supabase.auth.getUser();
  let hasPdf = false;
  let hasTranscript = false;

  if (userData?.user) {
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
      slides: slidesObj,
      hasPdf,
      hasTranscript
    }
  };
}

async function touchUpdate(id: string) {
  const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
  if (data) {
    const settings = data.settings as any || {};
    settings.updated_at = new Date().toISOString();
    await supabase.from('projects').update({ settings }).eq('id', id);
  }
}

export async function saveGlobalOverview(id: string, overview: string, chapterMap?: string) {
  const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
  if (data) {
    const settings = data.settings as any || {};
    settings.global_overview = overview;
    if (chapterMap) settings.chapter_map = chapterMap;
    settings.updated_at = new Date().toISOString();
    await supabase.from('projects').update({ settings }).eq('id', id);
  }
}

export async function saveSlideData(id: string, page: number, data: any) {
  let finalSummary = data.summary || '';
  if (data.relation && !finalSummary.includes('> **맥락 및 관계:**')) {
    finalSummary = `> **맥락 및 관계:** ${data.relation}\n\n${finalSummary}`;
  }
  const { error } = await supabase.from('slides').upsert({
    project_id: id,
    slide_number: page,
    summary: finalSummary,
    ai_threads: data.aiThreads || [],
    image_overview: data.imageOverview || null,
    qna_summary: data.conversationSummary || null,
    quiz: { ...(data.quiz || { questions: [], incorrect: [], report: "" }), memo: data.memo || "" }
  }, { onConflict: 'project_id, slide_number' });
  if (!error) {
    await touchUpdate(id);
  } else {
    console.error("Slide data save error:", error);
  }
}

/**
 * AI 로그 저장 함수들 (Supabase Storage 파일 기반)
 */

export async function appendApiLogToFile(projectId: string, logEntry: any) {
  try {
    const { data: userData } = await supabase.auth.getUser();
    if (!userData?.user) return;
    
    const path = `${userData.user.id}/${projectId}/api_history.json`;
    let history: any[] = [];
    
    // 기존 로그 파일 가져오기 시도
    const { data: existingData } = await supabase.storage.from('project-files').download(path);
    if (existingData) {
      try {
        const text = await existingData.text();
        history = JSON.parse(text);
      } catch (e) {}
    }

    history.push({ timestamp: new Date().toISOString(), ...logEntry });

    // 업데이트된 로그 파일 업로드
    const file = new File([JSON.stringify(history, null, 2)], 'api_history.json', { type: 'application/json' });
    const { error } = await supabase.storage.from('project-files').upload(path, file, { upsert: true });
    
    if (error) {
      console.error("API Log Upload Error:", error);
    }
  } catch (e) {
    console.error("API Log Exception:", e);
  }
}

export async function logGlobalAi(projectId: string, request: any, response: any, inputTokens?: number, outputTokens?: number) {
  await appendApiLogToFile(projectId, { type: 'global', request, response, inputTokens, outputTokens });
}

export async function logDetailAi(projectId: string, slideNo: number, request: any, response: any, inputTokens?: number, outputTokens?: number) {
  let cleanRequest = request;
  if (typeof request === 'object' && request !== null) {
    cleanRequest = { ...request };
    if (cleanRequest.image) cleanRequest.image = "(BASE64_IMAGE_DATA_OMITTED_FOR_LOG)";
  }
  await appendApiLogToFile(projectId, { type: 'detail', slideNo, request: cleanRequest, response, inputTokens, outputTokens });
}

export async function logQnaAi(projectId: string, slideNo: number, talkNo: number, request: any, response: any, inputTokens?: number, outputTokens?: number) {
  await appendApiLogToFile(projectId, { type: 'qna', slideNo, talkNo, request, response, inputTokens, outputTokens });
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
  const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
  if (data) {
    const settings = data.settings as any || {};
    settings.pages_text = pagesText;
    settings.updated_at = new Date().toISOString();
    await supabase.from('projects').update({ settings }).eq('id', id);
  }
}
