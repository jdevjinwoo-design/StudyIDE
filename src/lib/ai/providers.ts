/**
 * 서버 전용: AI 공급자별 요청 생성 / 응답 파싱 공통 모듈.
 * (/api/generate, /api/generate/stream 두 라우트가 공유)
 */
import { AI_MODELS, API_BASE_URL, DEFAULT_OPENAI_MODEL, GEMMA_MODEL } from '@/constants/aiModels';

export type Provider = 'gpt' | 'gemini' | 'gemma';

export interface AiCall {
    provider: Provider;
    prompt: string;
    imageBase64?: string;
    /** true면 공급자의 JSON 출력 모드를 강제합니다 (분석/퀴즈/매핑 등). */
    json?: boolean;
    customKey?: string;
}

const SYSTEM_PROMPT =
    "You are a teaching assistant who explains university lecture materials to students. " +
    "Be accurate, clear and supportive. Never invent facts that are not supported by the provided material. " +
    "Always write in the output language requested in the user message. " +
    "When writing Korean, use polite formal endings ('~습니다', '~입니다'); never use casual or nominalized endings ('~음', '~함').";

const GEMMA_JSON_RULE =
    "중요: 서론, 끝맺음말, 마크다운 백틱(```json) 등 추가 텍스트 없이 오직 유효한 단일 JSON 객체만 반환하십시오.";

export function normalizeProvider(p: unknown): Provider {
    if (p === 'openai' || p === 'gpt') return 'gpt';
    if (p === 'gemma') return 'gemma';
    return 'gemini';
}

/** OpenAI API 기본 주소. 프록시·게이트웨이를 쓰는 경우 OPENAI_BASE_URL로 교체할 수 있습니다. */
export function openAiBaseUrl(): string {
    return (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, '');
}

export function resolveOpenAiKey(customKey?: string): string | undefined {
    return customKey || process.env.OPENAI_API_KEY;
}

export function openAiModel(): string {
    return process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
}

/**
 * 모델이 받지 않을 수 있는 선택 파라미터. 400 응답의 error.param이 이 중 하나면
 * 해당 파라미터를 빼고 한 번 더 요청합니다 (모델 교체 시 파라미터 호환성 차이 흡수).
 */
export const OPTIONAL_OPENAI_PARAMS = ['reasoning_effort', 'max_completion_tokens', 'response_format'] as const;
export type OptionalOpenAiParam = typeof OPTIONAL_OPENAI_PARAMS[number];

/** 업스트림 400 응답이 "선택 파라미터 미지원" 때문인지 판별해 해당 파라미터 이름을 반환 */
export function unsupportedOptionalParam(status: number, errorBody: any): OptionalOpenAiParam | null {
    if (status !== 400) return null;
    const param = errorBody?.error?.param;
    if (typeof param === 'string' && (OPTIONAL_OPENAI_PARAMS as readonly string[]).includes(param)) {
        return param as OptionalOpenAiParam;
    }
    const message: string = errorBody?.error?.message || '';
    return OPTIONAL_OPENAI_PARAMS.find(p => message.includes(p)) || null;
}

/** Chat Completions 요청 본문 (실시간 호출과 Batch API가 동일한 본문을 사용) */
export function buildOpenAiBody(
    call: Pick<AiCall, 'prompt' | 'imageBase64' | 'json'>,
    stream: boolean,
    omit: readonly OptionalOpenAiParam[] = []
) {
    const userContent: any[] = [{ type: "text", text: call.prompt }];
    if (call.imageBase64) {
        userContent.push({
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${call.imageBase64}`, detail: "high" }
        });
    }

    // gpt-5 계열은 추론 모델: 추론 토큰이 출력 단가로 과금되므로 요약/설명 작업은 낮은 effort로 고정.
    // temperature는 미지원이라 보내지 않음.
    const payload: any = {
        model: openAiModel(),
        messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userContent }
        ]
    };
    // OPENAI_REASONING_EFFORT=off 이면 파라미터 자체를 보내지 않음 (비추론 모델용)
    const effort = (process.env.OPENAI_REASONING_EFFORT || "low").trim();
    if (effort && effort !== 'off' && !omit.includes('reasoning_effort')) payload.reasoning_effort = effort;
    if (!omit.includes('max_completion_tokens')) payload.max_completion_tokens = 8000;
    if (call.json && !omit.includes('response_format')) payload.response_format = { type: "json_object" };
    if (stream) payload.stream = true;
    return payload;
}

export function buildUpstream(call: AiCall, stream: boolean, omit: readonly OptionalOpenAiParam[] = []): { url: string; init: RequestInit } | { error: string } {
    const { provider, prompt, imageBase64, json } = call;

    if (provider === 'gpt') {
        const apiKey = resolveOpenAiKey(call.customKey);
        if (!apiKey) return { error: "OpenAI API Key is missing. Apply via ENV or Settings." };

        return {
            url: `${openAiBaseUrl()}/chat/completions`,
            init: {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
                body: JSON.stringify(buildOpenAiBody(call, stream, omit))
            }
        };
    }

    const apiKey = call.customKey || process.env.GEMINI_API_KEY;
    if (!apiKey) return { error: "Gemini API Key is missing. Apply via ENV or Settings." };

    const parts: any[] = [];
    if (imageBase64) parts.push({ inlineData: { mimeType: "image/jpeg", data: imageBase64 } });

    const payload: any = {};
    let model: string;

    if (provider === 'gemma') {
        model = GEMMA_MODEL;
        if (json) {
            parts.push({ text: `[시스템 지시사항 - 필수 준수]\n${GEMMA_JSON_RULE}\n\n[사용자 요청 및 데이터]\n${prompt}` });
            payload.systemInstruction = { parts: [{ text: GEMMA_JSON_RULE }] };
            payload.generationConfig = { responseMimeType: "application/json" };
        } else {
            // Q&A, 리포트 등 자유 서술 응답에는 JSON 강제를 걸지 않음
            parts.push({ text: prompt });
        }
    } else {
        model = AI_MODELS.ANALYSIS;
        parts.push({ text: prompt });
        payload.systemInstruction = { parts: [{ text: SYSTEM_PROMPT }] };
        payload.generationConfig = {
            thinkingConfig: { thinkingLevel: process.env.GEMINI_THINKING_LEVEL || "low" }
        };
        if (json) payload.generationConfig.responseMimeType = "application/json";
    }
    payload.contents = [{ parts }];

    const method = stream ? "streamGenerateContent?alt=sse" : "generateContent";
    return {
        url: `${API_BASE_URL}/${model}:${method}`,
        init: {
            method: "POST",
            // 키를 URL 쿼리 대신 헤더로 전달 (액세스 로그 노출 방지)
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify(payload)
        }
    };
}

export function extractText(provider: Provider, data: any): string | undefined {
    if (provider === 'gpt') return data.choices?.[0]?.message?.content;
    const parts = data.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return undefined;
    return parts.filter((p: any) => !p.thought && typeof p.text === 'string').map((p: any) => p.text).join('') || undefined;
}

export function extractDelta(provider: Provider, chunk: any): string | undefined {
    if (provider === 'gpt') return chunk.choices?.[0]?.delta?.content;
    return extractText(provider, chunk);
}

export function extractUsage(provider: Provider, data: any) {
    if (provider === 'gpt') {
        return {
            promptTokenCount: data.usage?.prompt_tokens || 0,
            candidatesTokenCount: data.usage?.completion_tokens || 0,
            totalTokenCount: data.usage?.total_tokens || 0,
            cachedTokenCount: data.usage?.prompt_tokens_details?.cached_tokens || 0
        };
    }
    const u = data.usageMetadata || {};
    return {
        promptTokenCount: u.promptTokenCount || 0,
        // 사고(thinking) 토큰도 출력 단가로 과금되므로 합산
        candidatesTokenCount: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
        totalTokenCount: u.totalTokenCount || 0,
        cachedTokenCount: u.cachedContentTokenCount || 0
    };
}

/**
 * 업스트림 호출. OpenAI가 선택 파라미터 미지원으로 400을 주면 그 파라미터를 빼고 최대 3번까지 다시 보냅니다.
 */
export async function callUpstream(call: AiCall, stream: boolean): Promise<{ response: Response } | { error: string }> {
    const omit: OptionalOpenAiParam[] = [];
    for (let attempt = 0; attempt <= OPTIONAL_OPENAI_PARAMS.length; attempt++) {
        const upstream = buildUpstream(call, stream, omit);
        if ('error' in upstream) return upstream;
        const response = await fetch(upstream.url, upstream.init);
        if (call.provider !== 'gpt' || response.status !== 400) return { response };

        const errBody = await response.clone().json().catch(() => ({}));
        const param = unsupportedOptionalParam(response.status, errBody);
        if (!param || omit.includes(param)) return { response };
        console.warn(`[AI ${openAiModel()}] '${param}' 미지원 → 빼고 재시도`);
        omit.push(param);
    }
    // 루프는 위에서 항상 return 하지만 타입 검사를 위해 남겨 둠
    return { error: "OpenAI 요청 파라미터를 맞추지 못했습니다." };
}

/** 업스트림 SSE를 순수 텍스트 스트림으로 변환 */
export function sseToTextStream(upstream: ReadableStream<Uint8Array>, provider: Provider): ReadableStream<Uint8Array> {
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = "";

    const handleLine = (line: string, controller: TransformStreamDefaultController<Uint8Array>) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return;
        try {
            const text = extractDelta(provider, JSON.parse(dataStr));
            if (text) controller.enqueue(encoder.encode(text));
        } catch {
            // 불완전한 청크는 무시
        }
    };

    return upstream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(value, controller) {
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) handleLine(line, controller);
        },
        flush(controller) {
            if (buffer) handleLine(buffer, controller);
        }
    }));
}
