import { createClient } from '@supabase/supabase-js';

/**
 * 서버 전용: Authorization 헤더의 Supabase 액세스 토큰을 검증합니다.
 * 로그인하지 않은 호출자가 서버의 AI API 키를 소모하지 못하도록 막습니다.
 */
export async function requireUser(req: Request): Promise<{ userId: string } | { response: Response }> {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) {
        return { response: Response.json({ error: "Supabase environment variables are missing" }, { status: 500 }) };
    }

    const header = req.headers.get('authorization') || '';
    const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
    if (!token) {
        return { response: Response.json({ error: "로그인이 필요합니다." }, { status: 401 }) };
    }

    const supabase = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
        return { response: Response.json({ error: "세션이 만료되었습니다. 다시 로그인해 주세요." }, { status: 401 }) };
    }
    return { userId: data.user.id };
}
