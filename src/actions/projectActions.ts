'use server';

import fs from 'fs/promises';
import path from 'path';

const DB_PATH = path.join(process.cwd(), '_projects_db');

interface ProjectMeta {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

async function initDB() {
  try {
    await fs.access(DB_PATH);
  } catch {
    await fs.mkdir(DB_PATH, { recursive: true });
  }
}

export async function getProjects(): Promise<ProjectMeta[]> {
  await initDB();
  const dirs = await fs.readdir(DB_PATH, { withFileTypes: true });
  const projects: ProjectMeta[] = [];

  for (const dir of dirs) {
    if (dir.isDirectory()) {
      const metaPath = path.join(DB_PATH, dir.name, 'metadata.json');
      try {
        const metaStr = await fs.readFile(metaPath, 'utf8');
        projects.push(JSON.parse(metaStr));
      } catch (e) {
        // Ignore dirs without metadata
      }
    }
  }
  return projects.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function createProject(name: string): Promise<string> {
  await initDB();
  const id = `proj_${Date.now()}`;
  const projPath = path.join(DB_PATH, id);
  
  await fs.mkdir(projPath);
  await fs.mkdir(path.join(projPath, 'slides'));
  await fs.mkdir(path.join(projPath, 'threads'));
  await fs.mkdir(path.join(projPath, 'quizzes'));

  const meta: ProjectMeta = {
    id,
    name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  await fs.writeFile(path.join(projPath, 'metadata.json'), JSON.stringify(meta, null, 2));
  await fs.writeFile(path.join(projPath, 'global.json'), JSON.stringify({ overview: "데이터 없음" }, null, 2));

  return id;
}

export async function saveThread(id: string, page: number, threads: any[]) {
  const threadsPath = path.join(DB_PATH, id, 'threads');
  try { await fs.access(threadsPath); } catch { await fs.mkdir(threadsPath, { recursive: true }); }
  await fs.writeFile(path.join(threadsPath, `slide_${page}.json`), JSON.stringify(threads, null, 2));
}

export async function getProjectData(id: string) {
  const projPath = path.join(DB_PATH, id);
  try {
    const metaStr = await fs.readFile(path.join(projPath, 'metadata.json'), 'utf8');
    const globalStr = await fs.readFile(path.join(projPath, 'global.json'), 'utf8').catch(() => JSON.stringify({ overview: "데이터 없음" }));
    const pagesTextStr = await fs.readFile(path.join(projPath, 'pages_text.json'), 'utf8').catch(() => "[]");
    
    // Read slides
    const slidesData: Record<number, any> = {};
    const slidesPath = path.join(projPath, 'slides');
    try {
      const slideFiles = (await fs.readdir(slidesPath)).filter(f => f.endsWith('.json'));
      const slideContents = await Promise.all(
        slideFiles.map(async (file) => {
          const content = await fs.readFile(path.join(slidesPath, file), 'utf8');
          const pageMatch = file.match(/slide_(\d+)\.json/);
          return {
            pageNum: pageMatch ? parseInt(pageMatch[1], 10) : null,
            data: JSON.parse(content)
          };
        })
      );
      
      for (const item of slideContents) {
        if (item.pageNum !== null) {
          slidesData[item.pageNum] = item.data;
        }
      }
    } catch(e) {}
    
    // Read threads (New dedicated storage)
    const threadsPath = path.join(projPath, 'threads');
    try {
      const threadFiles = (await fs.readdir(threadsPath)).filter(f => f.endsWith('.json'));
      const threadContents = await Promise.all(
        threadFiles.map(async (file) => {
          const content = await fs.readFile(path.join(threadsPath, file), 'utf8');
          const pageMatch = file.match(/slide_(\d+)\.json/);
          return {
            pageNum: pageMatch ? parseInt(pageMatch[1], 10) : null,
            threads: JSON.parse(content)
          };
        })
      );

      for (const item of threadContents) {
        if (item.pageNum !== null) {
          if (slidesData[item.pageNum]) {
            slidesData[item.pageNum].aiThreads = item.threads;
          } else {
            slidesData[item.pageNum] = { 
              aiThreads: item.threads, 
              status: 'pending', 
              summary: '', 
              relation: '' 
            };
          }
        }
      }
    } catch(e) {}
    
    // Check if PDF exists
    const hasPdf = await fs.access(path.join(projPath, 'document.pdf')).then(() => true).catch(() => false);
    
    // Check if Transcript exists
    const hasTranscript = await fs.access(path.join(projPath, 'transcript.txt')).then(() => true).catch(() => false);

    return {
      success: true,
      data: {
        meta: JSON.parse(metaStr),
        global: JSON.parse(globalStr),
        pagesText: JSON.parse(pagesTextStr),
        slides: slidesData,
        hasPdf,
        hasTranscript
      }
    };
  } catch (err) {
    return { success: false, error: 'Project not found' };
  }
}

async function touchUpdate(id: string) {
  try {
    const metaPath = path.join(DB_PATH, id, 'metadata.json');
    const metaStr = await fs.readFile(metaPath, 'utf8');
    const meta = JSON.parse(metaStr);
    meta.updatedAt = new Date().toISOString();
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
  } catch(e) {}
}

export async function saveGlobalOverview(id: string, overview: string) {
  const projPath = path.join(DB_PATH, id);
  await fs.writeFile(path.join(projPath, 'global.json'), JSON.stringify({ overview }, null, 2));
  await touchUpdate(id);
}

export async function saveSlideData(id: string, page: number, data: any) {
  const slidesPath = path.join(DB_PATH, id, 'slides');
  await fs.writeFile(path.join(slidesPath, `slide_${page}.json`), JSON.stringify(data, null, 2));
  await touchUpdate(id);
}

// Upload PDF via FormData
export async function uploadProjectPDF(id: string, formData: FormData) {
  const file = formData.get('file') as File;
  if (!file) return { success: false, error: "No file found" };

  const bytes = await file.arrayBuffer();
  const buffer = Buffer.from(bytes);

  const projPath = path.join(DB_PATH, id);
  await fs.writeFile(path.join(projPath, 'document.pdf'), buffer);
  await touchUpdate(id);

  return { success: true };
}

// Upload Transcript via FormData
export async function uploadProjectTranscript(id: string, formData: FormData) {
  const file = formData.get('file') as File;
  if (!file) return { success: false, error: "No file found" };

  const text = await file.text();
  const projPath = path.join(DB_PATH, id);
  await fs.writeFile(path.join(projPath, 'transcript.txt'), text, 'utf8');
  await touchUpdate(id);

  return { success: true };
}

export async function saveProjectPagesText(id: string, pagesText: any[]) {
  const projPath = path.join(DB_PATH, id);
  await fs.writeFile(path.join(projPath, 'pages_text.json'), JSON.stringify(pagesText, null, 2));
  await touchUpdate(id);
}
