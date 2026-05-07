import { NextResponse } from 'next/server';
import { AI_MODELS, API_BASE_URL } from '@/constants/aiModels';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, image, customKey } = body;
        
        const apiKey = customKey || process.env.GEMINI_API_KEY;

        if (!apiKey) {
            return NextResponse.json({ error: "API Key is missing." }, { status: 400 });
        }

        const url = `${API_BASE_URL}/${AI_MODELS.VISION}:generateContent?key=${apiKey}`;
        
        const payload = {
            contents: [{
                parts: [
                    { text: prompt },
                    {
                        inline_data: {
                            mime_type: "image/jpeg",
                            data: image.split(',')[1] // base64 부분만 추출
                        }
                    }
                ]
            }],
            generationConfig: {
                temperature: 0.4,
                topP: 0.8,
                topK: 40,
                maxOutputTokens: 1024,
            }
        };

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (!response.ok) {
            console.error("[AI Vision] Google API Error:", response.status, data);
            return NextResponse.json({ error: data.error?.message || "Google API Error" }, { status: response.status });
        }

        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
             return NextResponse.json({ error: "Empty candidate text" }, { status: 500 });
        }
        
        return NextResponse.json({ text, usage: data.usageMetadata });

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
