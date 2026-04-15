import { NextResponse } from 'next/server';
import { AI_MODELS, GOOGLE_API_BASE_URL, MODEL_TYPES } from '@/constants/aiModels';
import OpenAI from 'openai';

export const runtime = 'edge';

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, customKey, imageBase64 } = body;
        
        const modelToUse = AI_MODELS.QNA;
        const isGPT = modelToUse.startsWith('gpt');
        
        let apiKey = customKey;
        if (!apiKey) {
            apiKey = isGPT ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY;
        }

        console.log(`[AI Stream] Model: ${modelToUse}, Key presence: ${!!apiKey}, Source: ${customKey ? "custom" : "env"}`);

        if (!apiKey) {
            return NextResponse.json({ error: `API Key is missing for ${modelToUse}.` }, { status: 400 });
        }

        const { readable, writable } = new TransformStream();
        const writer = writable.getWriter();
        const encoder = new TextEncoder();

        if (isGPT) {
            const openai = new OpenAI({ apiKey });
            
            const messages: any[] = [];
            if (imageBase64) {
                const imageUrl = imageBase64.startsWith('data:') ? imageBase64 : `data:image/jpeg;base64,${imageBase64}`;
                messages.push({
                    role: "user",
                    content: [
                        { type: "text", text: prompt },
                        { type: "image_url", image_url: { url: imageUrl, detail: "high" } }
                    ]
                });
            } else {
                messages.push({ role: "user", content: prompt });
            }

            // 비동기로 OpenAI 스트림 처리
            (async () => {
                try {
                    const stream = await openai.chat.completions.create({
                        model: modelToUse,
                        messages: messages,
                        stream: true,
                    });

                    for await (const chunk of stream) {
                        const content = chunk.choices[0]?.delta?.content || "";
                        if (content) {
                            await writer.write(encoder.encode(content));
                        }
                    }
                } catch (err) {
                    console.error("[Server Stream] Error during OpenAI pumping:", err);
                } finally {
                    writer.close();
                }
            })();

        } else {
            // 스트리밍 엔드포인트 사용 (alt=sse 추가)
            const url = `${GOOGLE_API_BASE_URL}/${modelToUse}:streamGenerateContent?alt=sse&key=${apiKey}`;
            
            const parts: any[] = [];
            if (imageBase64) {
                parts.push({
                    inline_data: {
                        mime_type: "image/jpeg",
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

            const reader = response.body?.getReader();
            if (!reader) {
                return NextResponse.json({ error: "Failed to read from Google stream" }, { status: 500 });
            }

            // 비동기로 스트림 펌핑 시작 (SSE 방식 파싱으로 정확도 100% 보장)
            (async () => {
                const decoder = new TextDecoder();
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
                    console.error("[Server Stream] Error during Google pumping:", err);
                } finally {
                    writer.close();
                }
            })();
        }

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
