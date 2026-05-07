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
  
  const upsertPayload: any = {
    project_id: id,
    slide_number: page,
    summary: finalSummary,
    ai_threads: data.aiThreads || [],
    image_overview: data.imageOverview || null,
    qna_summary: data.conversationSummary || null,
    quiz: { ...(data.quiz || { questions: [], incorrect: [], report: "" }), memo: data.memo || "" }
  };

  if (data.input_tokens !== undefined) upsertPayload.input_tokens = data.input_tokens;
  if (data.output_tokens !== undefined) upsertPayload.output_tokens = data.output_tokens;
  if (data.request !== undefined) upsertPayload.request = data.request;
  if (data.response !== undefined) upsertPayload.response = data.response;

  const { error } = await supabase.from('slides').upsert(upsertPayload, { onConflict: 'project_id, slide_number' });
  if (!error) {
    await touchUpdate(id);
    
    // AI Logging (vision or qna or global)
    // Identify operation type based on data.request.type
    if (data.request && data.modelType) {
        const logData = {
           project_id: id,
           slide_number: page,
           model_type: data.modelType,
           input_tokens: data.input_tokens || 0,
           output_tokens: data.output_tokens || 0,
           prompt: typeof data.request === 'string' ? data.request : JSON.stringify(data.request),
           response: typeof data.response === 'string' ? data.response : JSON.stringify(data.response)
        };

        if (data.request.type === 'vision_detailed_request' || data.request.type === 'slide_detail') {
           await insertAiLogSlide(logData);
        } else if (data.request.type === 'qna_request' || data.request.type === 'thread') {
           await insertAiLogQna(logData);
        } else if (data.request.type === 'global_analysis' || data.request.type === 'quiz_generation') {
           await insertAiLogGlobal({
               project_id: id,
               model_type: logData.model_type,
               input_tokens: logData.input_tokens,
               output_tokens: logData.output_tokens,
               prompt: logData.prompt,
               response: logData.response
           });
        }
    }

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
  const { data } = await supabase.from('projects').select('settings').eq('id', id).single();
  if (data) {
    const settings = data.settings as any || {};
    settings.pages_text = pagesText;
    settings.updated_at = new Date().toISOString();
    await supabase.from('projects').update({ settings }).eq('id', id);
  }
}

// ============================================
// AI Log Insert Actions
// ============================================

export async function insertAiLogGlobal(data: { project_id: string; model_type: number; input_tokens: number; output_tokens: number; prompt: string; response: string; }) {
  const { error } = await supabase.from('ai_logs_global').insert(data);
  if (error) console.error("Global AI Log save error:", error);
}

export async function insertAiLogQna(data: { project_id: string; slide_number: number; model_type: number; input_tokens: number; output_tokens: number; prompt: string; response: string; }) {
  const { error } = await supabase.from('ai_logs_qna').insert(data);
  if (error) console.error("QnA AI Log save error:", error);
}

export async function insertAiLogSlide(data: { project_id: string; slide_number: number; model_type: number; input_tokens: number; output_tokens: number; prompt: string; response: string; }) {
  const { error } = await supabase.from('ai_logs_slide_detail').insert(data);
  if (error) console.error("Slide Detail AI Log save error:", error);
}

