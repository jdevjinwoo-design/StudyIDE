import { NextResponse } from 'next/server';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { text, customKey, modelName = "gemini-1.5-flash-001" } = body;
        
        const apiKey = customKey || process.env.GEMINI_API_KEY;
        if (!apiKey) return NextResponse.json({ error: "API Key is missing." }, { status: 400 });

        // 1. Check token count
        const tokenUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:countTokens?key=${apiKey}`;
        const tokenRes = await fetch(tokenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text }] }] })
        });
        const tokenData = await tokenRes.json();
        const tokenCount = tokenData.totalTokens || 0;

        if (tokenCount < 32768) {
            return NextResponse.json({ 
                cached: false, 
                reason: `Token count (${tokenCount}) is less than the required 32,768 for Context Caching. The text is small enough to process normally.`,
                tokenCount 
            });
        }

        // 2. Create cache
        const cacheUrl = `https://generativelanguage.googleapis.com/v1beta/cachedContents?key=${apiKey}`;
        const cachePayload = {
            model: `models/${modelName}`,
            contents: [{ parts: [{ text }], role: "user" }],
            ttl: "3600s"
        };

        const cacheRes = await fetch(cacheUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cachePayload)
        });

        const cacheData = await cacheRes.json();
        if (!cacheRes.ok) {
            return NextResponse.json({ error: cacheData.error?.message || "Cache Creation Error" }, { status: cacheRes.status });
        }

        return NextResponse.json({ 
            cached: true, 
            cacheName: cacheData.name,
            tokenCount
        });

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
