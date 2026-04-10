import { createClient } from '@supabase/supabase-js';
import fs from 'fs/promises';
import path from 'path';

// .env.local 대신 직접 환경변수 주입 (CLI 실행용)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;

if (!supabaseUrl || !supabaseAnonKey || !adminEmail || !adminPassword) {
  console.error("Missing environment variables. Please set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, ADMIN_EMAIL, and ADMIN_PASSWORD.");
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

async function migrateProjects() {
  console.log("Starting Migration...");

  // 1. 관리자 로그인 (인증 토큰 획득)
  const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
    email: adminEmail as string,
    password: adminPassword as string,
  });

  if (authError || !authData.user) {
    console.error("Admin Login Failed:", authError?.message);
    process.exit(1);
  }

  const userId = authData.user.id;
  console.log(`[AUTH] Logged in as Admin: ${userId}`);

  const DB_PATH = path.join(process.cwd(), '_projects_db');
  
  let dirs;
  try {
    dirs = await fs.readdir(DB_PATH, { withFileTypes: true });
  } catch (err) {
    console.log("No _projects_db found. Skipping migration.");
    return;
  }

  const projects = dirs.filter(d => d.isDirectory() && d.name.startsWith('proj_'));
  console.log(`[FOUND] ${projects.length} local projects to migrate.`);

  for (const dir of projects) {
    const projId = dir.name;
    const projPath = path.join(DB_PATH, projId);
    console.log(`\n--- Migrating Project: ${projId} ---`);

    try {
      // 2. 메타데이터 및 글로벌 데이터 읽기
      const metaStr = await fs.readFile(path.join(projPath, 'metadata.json'), 'utf8');
      const meta = JSON.parse(metaStr);
      
      const globalStr = await fs.readFile(path.join(projPath, 'global.json'), 'utf8').catch(() => JSON.stringify({ overview: "데이터 없음" }));
      const global = JSON.parse(globalStr);
      
      const pagesTextStr = await fs.readFile(path.join(projPath, 'pages_text.json'), 'utf8').catch(() => "[]");
      const pagesText = JSON.parse(pagesTextStr);

      // 3. Supabase projects 테이블에 삽입 (새로운 UUID 생성)
      const { data: newProj, error: projError } = await supabase.from('projects').insert({
        title: meta.name || projId,
        user_id: userId,
        created_at: meta.createdAt || new Date().toISOString(),
        settings: {
          updated_at: meta.updatedAt || new Date().toISOString(),
          global_overview: global.overview,
          pages_text: pagesText,
          legacy_id: projId // 추적용
        }
      }).select('id').single();

      if (projError || !newProj) {
          throw new Error(`Failed to create project: ${projError?.message}`);
      }

      const newId = newProj.id;
      console.log(`  -> Created new DB project: ${newId}`);

      // 4. 슬라이드 및 퀴즈, AI 대화록 마이그레이션
      const slidesPath = path.join(projPath, 'slides');
      const threadsPath = path.join(projPath, 'threads');
      
      let slideFiles: string[] = [];
      try { slideFiles = await fs.readdir(slidesPath); } catch (e) {}

      for (const sFile of slideFiles) {
        if (!sFile.endsWith('.json')) continue;
        const pageNum = parseInt(sFile.match(/slide_(\d+)\.json/)?.[1] || "0", 10);
        if (pageNum === 0) continue;

        const sDataStr = await fs.readFile(path.join(slidesPath, sFile), 'utf8');
        const sData = JSON.parse(sDataStr);

        let threads = sData.aiThreads || [];
        try {
            const threadStr = await fs.readFile(path.join(threadsPath, `slide_${pageNum}.json`), 'utf8');
            threads = JSON.parse(threadStr);
        } catch(e) {}

        const { error: slideErr } = await supabase.from('slides').insert({
            project_id: newId,
            slide_number: pageNum,
            summary: sData.summary || '',
            quiz: sData.quiz || [],
            ai_threads: threads
        });

        if (slideErr) console.error(`  -> Failed to migrate slide ${pageNum}:`, slideErr.message);
      }
      
      // 5. PDF 파일 마이그레이션
      try {
        const pdfBuffer = await fs.readFile(path.join(projPath, 'document.pdf'));
        const pdfFile = new File([pdfBuffer], 'document.pdf', { type: 'application/pdf' });
        
        const { error: uploadErr } = await supabase.storage
            .from('project-files')
            .upload(`${userId}/${newId}/document.pdf`, pdfBuffer, {
                contentType: 'application/pdf',
                upsert: true
            });
            
        if (uploadErr) console.error(`  -> Failed to upload PDF:`, uploadErr.message);
        else console.log(`  -> Uploaded PDF to storage`);
      } catch (e) {
          console.log(`  -> No PDF found to upload`);
      }

      console.log(`  -> Successfully migrated ${projId} to ${newId}`);

    } catch (e: any) {
        console.error(`Error migrating ${projId}:`, e.message);
    }
  }
  console.log("\nMigration Complete!");
}

migrateProjects();