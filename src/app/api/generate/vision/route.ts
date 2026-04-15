import { NextResponse } from 'next/server';
import { AI_MODELS, GOOGLE_API_BASE_URL, MODEL_TYPES } from '@/constants/aiModels';
import OpenAI from 'openai';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, image, customKey } = body;
        
        const modelToUse = AI_MODELS.VISION;
        const isGPT = modelToUse.startsWith('gpt');
        
        let apiKey = customKey;
        if (!apiKey) {
            apiKey = isGPT ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY;
        }

        if (!apiKey) {
            return NextResponse.json({ error: `API Key is missing for ${modelToUse}.` }, { status: 400 });
        }

        if (isGPT) {
            const openai = new OpenAI({ apiKey });
            // Ensure proper base64 format without prefix if it already has one, or add it if missing.
            // But the payload likely has "data:image/jpeg;base64,...", so let's guarantee it's passed right.
            const imageUrl = image.startsWith('data:') ? image : `data:image/jpeg;base64,${image}`;

            const response = await openai.chat.completions.create({
                model: modelToUse,
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: prompt },
                            { type: "image_url", image_url: { url: imageUrl, detail: "high" } }
                        ]
                    }
                ],
                max_tokens: 1024,
                temperature: 0.4,
                top_p: 0.8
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
            const url = `${GOOGLE_API_BASE_URL}/${modelToUse}:generateContent?key=${apiKey}`;
            
            const payload = {
                contents: [{
                    parts: [
                        { text: prompt },
                        {
                                inline_data: {
                                    mime_type: "image/jpeg",
                                    data: image.split(',')[1] || image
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
