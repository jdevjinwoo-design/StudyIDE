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

        // 스트리밍 엔드포인트 사용
        const url = `${API_BASE_URL}/${AI_MODELS.QNA}:streamGenerateContent?key=${apiKey}`;
        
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

        // 비동기로 스트림 펌핑 시작
        (async () => {
            const decoder = new TextDecoder();
            const encoder = new TextEncoder();
            let buffer = ""; // 전체 조각 수집용 버퍼
            let sentOffset = 0; // 클라이언트에 이미 보낸 텍스트 길이

            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    
                    buffer += decoder.decode(value, { stream: true });
                    
                    // 정규표현식으로 모든 "text" 필드 추출
                    // Gemini 응답 구조: { "candidates": [ { "content": { "parts": [ { "text": "..." } ] } } ] }
                    const regex = /"text":\s*"((?:\\.|[^"\\])*)"/g;
                    let match;
                    let fullExtractedText = "";

                    // 현재 버퍼에서 모든 텍스트 조각을 합침
                    while ((match = regex.exec(buffer)) !== null) {
                        try {
                            // JSON.parse를 사용하여 이스케이프 문자(\n 등)를 처리
                            const decoded = JSON.parse(`"${match[1]}"`);
                            fullExtractedText += decoded;
                        } catch (e) {
                            // partial match - ignore
                        }
                    }

                    // 새로 추가된 텍스트만 전송
                    if (fullExtractedText.length > sentOffset) {
                        const newText = fullExtractedText.slice(sentOffset);
                        console.log("[Server Stream] Sending new text length:", newText.length);
                        await writer.write(encoder.encode(newText));
                        sentOffset = fullExtractedText.length;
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
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });

    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
