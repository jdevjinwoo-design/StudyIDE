import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Supabase environment variables are missing');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

// 1. 디버깅이 포함된 로그인 로직 (가입 로직은 존재하지 않음)
export async function signIn(email: string, password: string) {
  const logRef = `[AUTH_SIGNIN: ${email}]`;
  console.log(`${logRef} Attempting to log in...`);

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    console.error(`${logRef} Auth Failed:`, error.message);
    throw new Error(`로그인 실패: 승인되지 않은 계정이거나 비밀번호가 틀렸습니다.`);
  }

  console.log(`${logRef} Auth Success. User ID:`, data.user.id);
  return data.user;
}

export async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) {
        console.error('Error signing out:', error.message);
        throw error;
    }
}

// 2. 디버깅이 포함된 DB 쓰기 로직 (토큰 자동 포함)
export async function upsertSlideData(projectId: string, slideNo: number, payload: any) {
  const logRef = `[DB_UPSERT: ${projectId} / Slide ${slideNo}]`;
  console.log(`${logRef} Transaction Started.`); 
  
  try {
    // 현재 세션의 유저 정보(JWT)는 supabase 인스턴스가 자동으로 헤더에 담아 전송함
    const { error } = await supabase.from('slides').upsert({
      project_id: projectId,
      slide_number: slideNo,
      ...payload
    }, { onConflict: 'project_id, slide_number' });

    if (error) {
      console.error(`${logRef} Supabase Error Details:`, error.message, error.details);
      throw new Error(`DB Write Failed: ${error.message}`);
    }
    console.log(`${logRef} Transaction Success.`);
  } catch (err) {
    console.error(`${logRef} Application Level Error:`, err);
    throw err;
  }
}
