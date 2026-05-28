import { NextResponse } from 'next/server';
import { AI_MODELS, API_BASE_URL } from '@/constants/aiModels';

export const runtime = 'edge';
export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, customKey, imageBase64, cacheName, provider } = body;
        
        if (provider === 'openai' || provider === 'gpt') {
            const apiKey = customKey || process.env.OPENAI_API_KEY;
            console.log("[AI Generate OpenAI] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

            if (!apiKey) {
                return NextResponse.json({ error: "OpenAI API Key is missing. Apply via ENV or Settings." }, { status: 400 });
            }

            const messages: any[] = [
                {
                    role: "system",
                    content: "You are an educational assistant that helps students summarize slides, generate quizzes, and analyze lecture materials. Please explain everything clearly and warmly in polite Korean style (using sentences ending with '~습니다', '~입니다'). Do NOT use informal language, short talk, or nominalized endings (like '~음', '~함'). Maintain a respectful, supportive, and friendly tone."
                }
            ];

            const userContent: any[] = [{ type: "text", text: prompt }];

            if (imageBase64) {
                userContent.push({
                    type: "image_url",
                    image_url: {
                        url: `data:image/jpeg;base64,${imageBase64}`,
                        detail: "high"
                    }
                });
            }

            messages.push({
                role: "user",
                content: userContent
            });

            // Omit temperature to avoid 400 Bad Request, as per guide
            const payload = {
                model: "gpt-5-mini",
                messages: messages
            };

            const response = await fetch("https://api.openai.com/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`
                },
                body: JSON.stringify(payload)
            });

            const data = await response.json();

            if (!response.ok) {
                console.error("[AI Generate OpenAI] Error:", response.status, data);
                return NextResponse.json({ error: data.error?.message || "OpenAI API Error" }, { status: response.status });
            }

            const text = data.choices?.[0]?.message?.content;
            if (!text) {
                return NextResponse.json({ error: "Empty choice content" }, { status: 500 });
            }

            const mappedUsage = {
                promptTokenCount: data.usage?.prompt_tokens || 0,
                candidatesTokenCount: data.usage?.completion_tokens || 0,
                totalTokenCount: data.usage?.total_tokens || 0
            };

            return NextResponse.json({
                text,
                usage: mappedUsage
            });

        } else if (provider === 'gemma') {
            const apiKey = customKey || process.env.GEMINI_API_KEY;
            console.log("[AI Generate Gemma] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

            if (!apiKey) {
                return NextResponse.json({ error: "Gemini API Key is missing for Gemma 4. Apply via ENV or Settings." }, { status: 400 });
            }

            const modelToUse = "gemma-4-31b-it";
            const url = `${API_BASE_URL}/${modelToUse}:generateContent?key=${apiKey}`;

            const systemPromptText = "당신은 교육자료 요약 및 문제 풀이 지원용 인공지능 비서(어시스턴트)입니다. 중요: 당신은 반드시 어떠한 다른 서론이나 끝맺음말, 또는 마크다운 백틱 표기(```json ... ```) 등 추가 텍스트를 절대로 반환하지 마십시오. 오직 완벽하게 유효한 단일 JSON 객체 형식 자체만 반환해야 합니다. 응답 스키마와 필수 요구 필드를 정확하게 준수하여 유효한 JSON을 채우십시오.";
            const combinedPrompt = `[시스템 지시사항 - 필수 준수]\n${systemPromptText}\n\n[사용자 요청 및 데이터]\n${prompt}`;

            const parts: any[] = [];
            if (imageBase64) {
                parts.push({
                    inlineData: {
                        mimeType: "image/jpeg",
                        data: imageBase64
                    }
                });
            }
            parts.push({ text: combinedPrompt });

            // Create payload with strict systemInstruction & generationConfig
            const payload: any = {
                systemInstruction: {
                    parts: [
                        {
                            text: systemPromptText
                        }
                    ]
                },
                contents: [{ parts }],
                generationConfig: {
                    responseMimeType: "application/json"
                }
            };

            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await response.json();

            if (!response.ok) {
                console.error("[AI Generate Gemma] Google API Error:", response.status, data);
                return NextResponse.json({ error: data.error?.message || "Gemma 4 API Error" }, { status: response.status });
            }

            const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!text) {
                 return NextResponse.json({ error: "Empty candidate text from Gemma 4" }, { status: 500 });
            }
            return NextResponse.json({ 
                text, 
                usage: data.usageMetadata 
            });

        } else {
            // Use provided custom key from control panel, otherwise fallback to local ENV.
            const apiKey = customKey || process.env.GEMINI_API_KEY;
            console.log("[AI Generate Gemini] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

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
        }

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
