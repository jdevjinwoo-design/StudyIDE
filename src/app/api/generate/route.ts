import { NextResponse } from 'next/server';
import { AI_MODELS, API_BASE_URL } from '@/constants/aiModels';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, customKey, imageBase64, cacheName } = body;
        
        // Use provided custom key from control panel, otherwise fallback to local ENV.
        const apiKey = customKey || process.env.GEMINI_API_KEY;
        console.log("[AI Generate] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

        if (!apiKey) {
            return NextResponse.json({ error: "API Key is missing. Apply via ENV or Settings." }, { status: 400 });
        }

        // Context caching is currently supported mainly in gemini-1.5-flash-001 and gemini-1.5-pro-001.
        // We will default to the standard ANALYSIS model, but if cacheName is present, we must use the model the cache was created with.
        const modelToUse = cacheName ? "gemini-1.5-flash-001" : AI_MODELS.ANALYSIS;
        const url = `${API_BASE_URL}/${modelToUse}:generateContent?key=${apiKey}`;
        
        const parts: any[] = [];
        if (imageBase64) {
            parts.push({
                inlineData: {
                    mimeType: "image/jpeg",
                    data: imageBase64
                }
            });
        }
        parts.push({ text: prompt });

        const payload: any = { contents: [{ parts }] };
        if (cacheName) {
            payload.cachedContent = cacheName;
        }

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (!response.ok) {
            console.error("[AI Generate] Google API Error:", response.status, data);
            return NextResponse.json({ error: data.error?.message || "Google API Error" }, { status: response.status });
        }

        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
             return NextResponse.json({ error: "Empty candidate text" }, { status: 500 });
        }
        return NextResponse.json({ 
            text, 
            usage: data.usageMetadata 
        });

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
