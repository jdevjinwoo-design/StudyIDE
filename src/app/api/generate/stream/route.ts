import { NextResponse } from 'next/server';
import { AI_MODELS, API_BASE_URL } from '@/constants/aiModels';

export const runtime = 'edge';

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, customKey, imageBase64, provider } = body;
        
        if (provider === 'openai' || provider === 'gpt') {
            const apiKey = customKey || process.env.OPENAI_API_KEY;
            console.log("[AI Stream OpenAI] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

            if (!apiKey) {
                return NextResponse.json({ error: "OpenAI API Key is missing." }, { status: 400 });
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
            messages.push({ role: "user", content: userContent });

            const payload = {
                model: "gpt-5-mini",
                messages: messages,
                stream: true
            };

            const response = await fetch("https://api.openai.com/v1/chat/completions", {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                console.error("[AI Stream OpenAI] Error:", response.status, errData);
                return NextResponse.json({ error: errData.error?.message || "OpenAI API Error" }, { status: response.status });
            }

            const { readable, writable } = new TransformStream();
            const writer = writable.getWriter();
            const reader = response.body?.getReader();

            if (!reader) {
                return NextResponse.json({ error: "Failed to read from OpenAI stream" }, { status: 500 });
            }

            (async () => {
                const decoder = new TextDecoder();
                const encoder = new TextEncoder();
                let buffer = "";

                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;

                        buffer += decoder.decode(value, { stream: true });
                        const lines = buffer.split('\n');
                        buffer = lines.pop() || '';

                        for (const line of lines) {
                            const trimmedLine = line.trim();
                            if (trimmedLine.startsWith('data: ')) {
                                const dataStr = trimmedLine.substring(6);
                                if (dataStr === '[DONE]') continue;
                                try {
                                    const dataObj = JSON.parse(dataStr);
                                    const textChunk = dataObj.choices?.[0]?.delta?.content;
                                    if (textChunk) {
                                        await writer.write(encoder.encode(textChunk));
                                    }
                                } catch (e) {
                                    // ignore incomplete chunk
                                }
                            }
                        }
                    }

                    // process remaining buffer
                    if (buffer.trim().startsWith('data: ')) {
                        const dataStr = buffer.trim().substring(6);
                        if (dataStr !== '[DONE]') {
                            try {
                                const dataObj = JSON.parse(dataStr);
                                const textChunk = dataObj.choices?.[0]?.delta?.content;
                                if (textChunk) {
                                    await writer.write(encoder.encode(textChunk));
                                }
                            } catch (e) {}
                        }
                    }
                } catch (err) {
                    console.error("[Server Stream OpenAI] Error during pumping:", err);
                } finally {
                    writer.close();
                }
            })();

            return new Response(readable, {
                headers: {
                    'Content-Type': 'text/plain; charset=utf-8',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        } else if (provider === 'gemma') {
            const apiKey = customKey || process.env.GEMINI_API_KEY;
            console.log("[AI Stream Gemma] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

            if (!apiKey) {
                return NextResponse.json({ error: "Gemini API Key is missing for Gemma 4." }, { status: 400 });
            }

            const modelToUse = "gemma-4-31b-it";
            const url = `${API_BASE_URL}/${modelToUse}:streamGenerateContent?alt=sse&key=${apiKey}`;
            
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
            const payload = {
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

            if (!response.ok) {
                const errData = await response.json().catch(() => ({}));
                console.error("[AI Stream Gemma] Google API Error:", response.status, errData);
                return NextResponse.json({ error: errData.error?.message || "Gemma 4 API Error" }, { status: response.status });
            }

            // TransformStream을 사용하여 실시간으로 청크를 내보냄 (버퍼링 방지)
            const { readable, writable } = new TransformStream();
            const writer = writable.getWriter();
            const reader = response.body?.getReader();

            if (!reader) {
                return NextResponse.json({ error: "Failed to read from Google stream" }, { status: 500 });
            }

            // 비동기로 스트림 펌핑 시작
            (async () => {
                const decoder = new TextDecoder();
                const encoder = new TextEncoder();
                let buffer = "";

                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        
                        buffer += decoder.decode(value, { stream: true });
                        const lines = buffer.split('\n');
                        buffer = lines.pop() || '';

                        for (const line of lines) {
                            const trimmedLine = line.trim();
                            if (trimmedLine.startsWith('data: ')) {
                                const dataStr = trimmedLine.substring(6);
                                if (dataStr === '[DONE]') continue;
                                try {
                                    const dataObj = JSON.parse(dataStr);
                                    const textChunk = dataObj.candidates?.[0]?.content?.parts?.[0]?.text;
                                    if (textChunk) {
                                        await writer.write(encoder.encode(textChunk));
                                    }
                                } catch (e) {
                                    // ignore incomplete chunks
                                }
                            }
                        }
                    }
                    
                    if (buffer.trim().startsWith('data: ')) {
                        const dataStr = buffer.trim().substring(6);
                        if (dataStr !== '[DONE]') {
                            try {
                                const dataObj = JSON.parse(dataStr);
                                const textChunk = dataObj.candidates?.[0]?.content?.parts?.[0]?.text;
                                if (textChunk) {
                                    await writer.write(encoder.encode(textChunk));
                                }
                            } catch (e) {}
                        }
                    }
                } catch (err) {
                    console.error("[Server Stream Gemma] Error during pumping:", err);
                } finally {
                    writer.close();
                }
            })();

            return new Response(readable, {
                headers: {
                    'Content-Type': 'text/plain; charset=utf-8',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                },
            });
        }

        const apiKey = customKey || process.env.GEMINI_API_KEY;
        console.log("[AI Stream Gemini] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

        if (!apiKey) {
            return NextResponse.json({ error: "API Key is missing." }, { status: 400 });
        }

        // 스트리밍 엔드포인트 사용 (alt=sse 추가)
        const url = `${API_BASE_URL}/${AI_MODELS.QNA}:streamGenerateContent?alt=sse&key=${apiKey}`;
        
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

        const payload = { contents: [{ parts }] };

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            console.error("[AI Stream] Google API Error:", response.status, errData);
            return NextResponse.json({ error: errData.error?.message || "Google API Error" }, { status: response.status });
        }

        // TransformStream을 사용하여 실시간으로 청크를 내보냄 (버퍼링 방지)
        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        const reader = response.body?.getReader();

        if (!reader) {
            return NextResponse.json({ error: "Failed to read from Google stream" }, { status: 500 });
        }

        // 비동기로 스트림 펌핑 시작 (SSE 방식 파싱으로 정확도 100% 보장)
        (async () => {
            const decoder = new TextDecoder();
            const encoder = new TextEncoder();
            let buffer = "";

            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    
                    buffer += decoder.decode(value, { stream: true });
                    
                    const lines = buffer.split('\n');
                    // 마지막 줄이 불완전할 수 있으므로 버퍼에 남겨둠
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        const trimmedLine = line.trim();
                        if (trimmedLine.startsWith('data: ')) {
                            const dataStr = trimmedLine.substring(6);
                            if (dataStr === '[DONE]') continue;
                            try {
                                const dataObj = JSON.parse(dataStr);
                                const textChunk = dataObj.candidates?.[0]?.content?.parts?.[0]?.text;
                                if (textChunk) {
                                    await writer.write(encoder.encode(textChunk));
                                }
                            } catch (e) {
                                // 무시 (불완전한 청크 등)
                            }
                        }
                    }
                }
                
                // 남은 버퍼 처리
                if (buffer.trim().startsWith('data: ')) {
                    const dataStr = buffer.trim().substring(6);
                    if (dataStr !== '[DONE]') {
                        try {
                            const dataObj = JSON.parse(dataStr);
                            const textChunk = dataObj.candidates?.[0]?.content?.parts?.[0]?.text;
                            if (textChunk) {
                                await writer.write(encoder.encode(textChunk));
                            }
                        } catch (e) {}
                    }
                }
            } catch (err) {
                console.error("[Server Stream] Error during pumping:", err);
            } finally {
                writer.close();
            }
        })();

        return new Response(readable, {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
