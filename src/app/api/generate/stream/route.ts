import { NextResponse } from 'next/server';
import { AI_MODELS, API_BASE_URL } from '@/constants/aiModels';

export const runtime = 'edge';

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { prompt, customKey, imageBase64 } = body;
        
        const apiKey = customKey || process.env.GEMINI_API_KEY;
        console.log("[AI Stream] Key presence:", !!apiKey, "Source:", customKey ? "custom" : "env");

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
