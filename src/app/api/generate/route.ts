import { NextResponse } from 'next/server';
import { AI_MODELS, GOOGLE_API_BASE_URL, MODEL_TYPES } from '@/constants/aiModels';
import OpenAI from 'openai';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, customKey, imageBase64 } = body;
        
        const modelToUse = AI_MODELS.ANALYSIS;
        const isGPT = modelToUse.startsWith('gpt');
        
        let apiKey = customKey;
        if (!apiKey) {
            apiKey = isGPT ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY;
        }

        console.log(`[AI Generate] Model: ${modelToUse}, Key presence: ${!!apiKey}, Source: ${customKey ? "custom" : "env"}`);

        if (!apiKey) {
            return NextResponse.json({ error: `API Key is missing for ${modelToUse}.` }, { status: 400 });
        }

        if (isGPT) {
            // OpenAI 처리
            const openai = new OpenAI({ apiKey });
            const messages: any[] = [];
            
            if (imageBase64) {
                messages.push({
                    role: "user",
                    content: [
                        { type: "text", text: prompt },
                        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imageBase64}` } }
                    ]
                });
            } else {
                messages.push({ role: "user", content: prompt });
            }

            const response = await openai.chat.completions.create({
                model: modelToUse,
                messages: messages,
            });

            return NextResponse.json({ 
                text: response.choices[0]?.message?.content || "", 
                usage: {
                   promptTokenCount: response.usage?.prompt_tokens || 0,
                   candidatesTokenCount: response.usage?.completion_tokens || 0,
                   totalTokenCount: response.usage?.total_tokens || 0
                },
                modelType: MODEL_TYPES['gpt-4o-mini']
            });

        } else {
            // 기존 Gemini 처리
            const url = `${GOOGLE_API_BASE_URL}/${modelToUse}:generateContent?key=${apiKey}`;
            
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
                usage: data.usageMetadata,
                modelType: MODEL_TYPES['gemini-1.5-flash-001']
            });
        }

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
