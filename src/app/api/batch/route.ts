/**
 * OpenAI Batch API 프록시 ("천천히 분석": 입력·출력 50% 할인, 최대 24시간 내 완료).
 *
 *  POST   /api/batch        요청 묶음을 JSONL로 업로드하고 배치를 생성 → { batchId }
 *  GET    /api/batch?id=..  상태 조회. 종료된 배치는 결과까지 함께 반환
 *  DELETE /api/batch?id=..  배치 취소 요청
 *
 * 배치 메타데이터에 요청자 ID를 기록하고, 조회·취소 시 본인 배치인지 확인합니다.
 */
import { buildOpenAiBody, extractText, extractUsage, openAiBaseUrl, resolveOpenAiKey } from '@/lib/ai/providers';
import { requireUser } from '@/lib/ai/requireUser';

export const runtime = 'edge';
export const maxDuration = 60;

const MAX_ITEMS = 100;
const TERMINAL = new Set(['completed', 'failed', 'expired', 'cancelled']);

const err = (message: string, status: number) => Response.json({ error: message }, { status });

function getKey(req: Request) {
    return resolveOpenAiKey(req.headers.get('x-custom-key') || undefined);
}

async function openai(key: string, path: string, init: RequestInit = {}) {
    return fetch(`${openAiBaseUrl()}${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${key}` } });
}

async function loadOwnedBatch(key: string, id: string, userId: string) {
    if (!/^batch_[A-Za-z0-9_-]+$/.test(id)) return { response: err("잘못된 배치 ID입니다.", 400) };
    const res = await openai(key, `/batches/${id}`);
    const batch = await res.json().catch(() => ({}));
    if (!res.ok) return { response: err(batch?.error?.message || "배치를 조회하지 못했습니다.", res.status) };
    if (batch?.metadata?.user_id !== userId) return { response: err("배치를 찾을 수 없습니다.", 404) };
    return { batch };
}

export async function POST(req: Request) {
    try {
        const auth = await requireUser(req);
        if ('response' in auth) return auth.response;

        const body = await req.json();
        const key = resolveOpenAiKey(body.customKey);
        if (!key) return err("OpenAI API Key is missing. Apply via ENV or Settings.", 400);

        const items: any[] = Array.isArray(body.items) ? body.items : [];
        if (items.length === 0 || items.length > MAX_ITEMS) return err(`items는 1~${MAX_ITEMS}개여야 합니다.`, 400);

        const lines: string[] = [];
        for (const item of items) {
            if (typeof item?.customId !== 'string' || typeof item?.prompt !== 'string' || !item.prompt) {
                return err("각 항목에는 customId와 prompt가 필요합니다.", 400);
            }
            lines.push(JSON.stringify({
                custom_id: item.customId,
                method: "POST",
                url: "/v1/chat/completions",
                body: buildOpenAiBody({ prompt: item.prompt, imageBase64: item.imageBase64, json: !!item.json }, false)
            }));
        }

        const form = new FormData();
        form.append('purpose', 'batch');
        form.append('file', new Blob([lines.join('\n')], { type: 'application/jsonl' }), 'requests.jsonl');
        const fileRes = await openai(key, '/files', { method: 'POST', body: form });
        const file = await fileRes.json().catch(() => ({}));
        if (!fileRes.ok) return err(file?.error?.message || "배치 파일 업로드에 실패했습니다.", fileRes.status);

        const batchRes = await openai(key, '/batches', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                input_file_id: file.id,
                endpoint: "/v1/chat/completions",
                completion_window: "24h",
                metadata: { user_id: auth.userId }
            })
        });
        const batch = await batchRes.json().catch(() => ({}));
        if (!batchRes.ok) return err(batch?.error?.message || "배치 생성에 실패했습니다.", batchRes.status);

        return Response.json({ batchId: batch.id, status: batch.status });
    } catch (error: any) {
        return err(error.message, 500);
    }
}

async function readResultFile(key: string, fileId: string | null | undefined) {
    if (!fileId) return [];
    const res = await openai(key, `/files/${fileId}/content`);
    if (!res.ok) return [];
    const text = await res.text();
    return text.split('\n').filter(l => l.trim()).map(l => {
        try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
}

export async function GET(req: Request) {
    try {
        const auth = await requireUser(req);
        if ('response' in auth) return auth.response;
        const key = getKey(req);
        if (!key) return err("OpenAI API Key is missing.", 400);

        const id = new URL(req.url).searchParams.get('id') || '';
        const loaded = await loadOwnedBatch(key, id, auth.userId);
        if ('response' in loaded) return loaded.response;
        const { batch } = loaded;

        const base = { status: batch.status as string, counts: batch.request_counts || null, done: TERMINAL.has(batch.status) };
        if (!base.done) return Response.json(base);

        // 만료·취소된 배치도 그때까지 완료된 요청의 결과는 output 파일에 남아 있습니다.
        const [outputs, errors] = await Promise.all([
            readResultFile(key, batch.output_file_id),
            readResultFile(key, batch.error_file_id)
        ]);

        const results = [...outputs, ...errors].map((line: any) => {
            const resBody = line.response?.body;
            const ok = line.response?.status_code === 200 && resBody;
            const text = ok ? extractText('gpt', resBody) : undefined;
            return text
                ? { customId: line.custom_id as string, text, usage: extractUsage('gpt', resBody) }
                : { customId: line.custom_id as string, error: (resBody?.error?.message || line.error?.message || "응답 없음") as string };
        });

        return Response.json({ ...base, results, batchError: batch.errors?.data?.[0]?.message });
    } catch (error: any) {
        return err(error.message, 500);
    }
}

export async function DELETE(req: Request) {
    try {
        const auth = await requireUser(req);
        if ('response' in auth) return auth.response;
        const key = getKey(req);
        if (!key) return err("OpenAI API Key is missing.", 400);

        const id = new URL(req.url).searchParams.get('id') || '';
        const loaded = await loadOwnedBatch(key, id, auth.userId);
        if ('response' in loaded) return loaded.response;
        if (TERMINAL.has(loaded.batch.status)) return Response.json({ status: loaded.batch.status });

        const res = await openai(key, `/batches/${id}/cancel`, { method: 'POST' });
        const batch = await res.json().catch(() => ({}));
        if (!res.ok) return err(batch?.error?.message || "배치 취소에 실패했습니다.", res.status);
        return Response.json({ status: batch.status });
    } catch (error: any) {
        return err(error.message, 500);
    }
}
