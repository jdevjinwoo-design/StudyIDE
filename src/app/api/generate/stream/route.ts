import { buildUpstream, normalizeProvider, sseToTextStream } from '@/lib/ai/providers';
import { requireUser } from '@/lib/ai/requireUser';

export const runtime = 'edge';

export async function POST(req: Request) {
    try {
        const auth = await requireUser(req);
        if ('response' in auth) return auth.response;

        const body = await req.json();
        const provider = normalizeProvider(body.provider);
        if (typeof body.prompt !== 'string' || !body.prompt) {
            return Response.json({ error: "prompt is required" }, { status: 400 });
        }

        const upstream = buildUpstream({
            provider,
            prompt: body.prompt,
            imageBase64: body.imageBase64,
            json: false,
            customKey: body.customKey
        }, true);
        if ('error' in upstream) return Response.json({ error: upstream.error }, { status: 400 });

        const response = await fetch(upstream.url, upstream.init);
        if (!response.ok || !response.body) {
            const errData = await response.json().catch(() => ({}));
            console.error(`[AI Stream ${provider}] Error:`, response.status, errData?.error?.message);
            return Response.json({ error: errData?.error?.message || "AI API Error" }, { status: response.status || 502 });
        }

        return new Response(sseToTextStream(response.body, provider), {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache'
            }
        });
    } catch (error: any) {
        return Response.json({ error: error.message }, { status: 500 });
    }
}
