import { callUpstream, extractText, extractUsage, normalizeProvider } from '@/lib/ai/providers';
import { requireUser } from '@/lib/ai/requireUser';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const auth = await requireUser(req);
        if ('response' in auth) return auth.response;

        const body = await req.json();
        const provider = normalizeProvider(body.provider);
        if (typeof body.prompt !== 'string' || !body.prompt) {
            return Response.json({ error: "prompt is required" }, { status: 400 });
        }

        const upstream = await callUpstream({
            provider,
            prompt: body.prompt,
            imageBase64: body.imageBase64,
            json: !!body.json,
            customKey: body.customKey
        }, false);
        if ('error' in upstream) return Response.json({ error: upstream.error }, { status: 400 });

        const response = upstream.response;
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            console.error(`[AI Generate ${provider}] Error:`, response.status, data?.error?.message);
            return Response.json({ error: data?.error?.message || "AI API Error" }, { status: response.status });
        }

        const text = extractText(provider, data);
        if (!text) return Response.json({ error: "Empty response from model" }, { status: 502 });

        return Response.json({ text, usage: extractUsage(provider, data), model: data.model || data.modelVersion });
    } catch (error: any) {
        return Response.json({ error: error.message }, { status: 500 });
    }
}
