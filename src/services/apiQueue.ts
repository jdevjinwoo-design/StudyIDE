import { useSlideStore } from '@/store/useSlideStore';
import { supabase } from '@/lib/auth';
import { priceFor, USD_KRW } from '@/constants/aiModels';

export interface AiResponse {
    text: string;
    usage?: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
        cachedTokenCount?: number;
    };
}

export interface AiRequestOptions {
    imageBase64?: string;
    /** 공급자의 JSON 출력 모드 강제 */
    json?: boolean;
}

interface QueueTask {
    prompt: string;
    options: AiRequestOptions;
    resolve: (res: AiResponse) => void;
    reject: (err: Error) => void;
}

class HttpError extends Error {
    constructor(message: string, public status: number) {
        super(message);
    }
}

export class CancelledError extends Error {
    constructor() {
        super("사용자가 작업을 중단했습니다.");
        this.name = 'CancelledError';
    }
}

const MAX_CONCURRENT: Record<string, number> = { gpt: 4, gemini: 4, gemma: 2 };
const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1500;
const REQUEST_TIMEOUT_MS = 90000;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function authHeaders(): Promise<Record<string, string>> {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new HttpError("로그인이 필요합니다.", 401);
    return { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };
}

class ApiQueueManager {
    private queue: QueueTask[] = [];
    private runningCount = 0;
    private timerScheduled = false;

    // 비용 추적용 카운터 (세션 기반)
    private totalCostKrw = 0;

    // Gemma 4 슬라이딩 윈도우 레이트 리미터 기록 (최근 60초)
    private requestHistory: { timestamp: number; tokens: number }[] = [];

    /**
     * 모든 비스트리밍 요청의 단일 진입점.
     * 공급자별 동시 실행 수를 제한하고, 429/5xx/네트워크 오류는 지수 백오프로 재시도합니다.
     */
    enqueue(prompt: string, options: AiRequestOptions = {}): Promise<AiResponse> {
        return new Promise((resolve, reject) => {
            this.queue.push({ prompt, options, resolve, reject });
            this.processQueue();
        });
    }

    /** 아직 시작하지 않은 대기 작업을 모두 취소합니다. 취소된 개수를 반환. */
    cancelPending(): number {
        const pending = this.queue;
        this.queue = [];
        pending.forEach(t => t.reject(new CancelledError()));
        return pending.length;
    }

    getQueueLength() {
        return this.queue.length;
    }

    private cleanRequestHistory() {
        const oneMinuteAgo = Date.now() - 60000;
        this.requestHistory = this.requestHistory.filter(h => h.timestamp > oneMinuteAgo);
    }

    /** Gemma 4 전용 분당 30 RPM, 16K TPM 맞춤 지연 계산 */
    private getGemmaDelay(): number {
        this.cleanRequestHistory();
        const now = Date.now();

        if (this.requestHistory.length >= 30) {
            return Math.max(0, 60000 - (now - this.requestHistory[0].timestamp) + 200);
        }

        const totalTokens = this.requestHistory.reduce((sum, h) => sum + h.tokens, 0);
        const estimatedNextTokens = 2500;
        if (totalTokens + estimatedNextTokens > 16000) {
            let freedTokens = 0;
            for (const log of this.requestHistory) {
                freedTokens += log.tokens;
                if (totalTokens - freedTokens + estimatedNextTokens <= 16000) {
                    return Math.max(0, 60000 - (now - log.timestamp) + 200);
                }
            }
        }
        return 0;
    }

    private processQueue() {
        const provider = useSlideStore.getState().aiProvider;
        const maxConcurrent = MAX_CONCURRENT[provider] ?? 2;

        while (this.runningCount < maxConcurrent && this.queue.length > 0) {
            if (provider === 'gemma') {
                const delay = this.getGemmaDelay();
                if (delay > 0) {
                    if (!this.timerScheduled) {
                        this.timerScheduled = true;
                        console.warn(`[Gemma 4 Rate Limit Guard] 대기열을 ${delay}ms 지연시킵니다.`);
                        setTimeout(() => { this.timerScheduled = false; this.processQueue(); }, delay);
                    }
                    return;
                }
                // 응답 전에도 RPM 계산에 잡히도록 선등록 (실제 토큰은 응답 후 보정)
                this.requestHistory.push({ timestamp: Date.now(), tokens: 2500 });
            }

            const task = this.queue.shift()!;
            this.runningCount++;
            this.runWithRetry(task.prompt, task.options)
                .then(task.resolve, task.reject)
                .finally(() => {
                    this.runningCount--;
                    this.processQueue();
                });
        }
    }

    private async runWithRetry(prompt: string, options: AiRequestOptions): Promise<AiResponse> {
        let lastErr: any;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            try {
                return await this.executeFetch(prompt, options);
            } catch (err: any) {
                lastErr = err;
                const status = err instanceof HttpError ? err.status : 0;
                // 0: 네트워크 오류/타임아웃, 429: 레이트 리밋, 5xx: 공급자 장애 → 재시도 가치 있음
                const retryable = status === 0 || status === 429 || status >= 500;
                if (!retryable || attempt === MAX_RETRIES) break;
                const delay = RETRY_BASE_DELAY_MS * Math.pow(3, attempt) + Math.random() * 500;
                console.warn(`[API Queue] 요청 실패(${status || 'network'}), ${Math.round(delay)}ms 후 재시도 (${attempt + 1}/${MAX_RETRIES})`);
                await sleep(delay);
            }
        }
        throw new Error(lastErr?.message || "서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.");
    }

    private async executeFetch(prompt: string, options: AiRequestOptions): Promise<AiResponse> {
        const { apiKey: customKey, aiProvider: provider } = useSlideStore.getState();
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

        try {
            const response = await fetch('/api/generate', {
                method: 'POST',
                headers: await authHeaders(),
                body: JSON.stringify({ prompt, customKey, provider, imageBase64: options.imageBase64, json: !!options.json }),
                signal: controller.signal
            });

            if (!response.ok) {
                const errData = await response.json().catch(() => ({ error: "AI 서버에 일시적인 장애가 발생했습니다." }));
                throw new HttpError(errData.error || "HTTP Error", response.status);
            }

            const data = await response.json();
            const usage = data.usage;
            if (usage) {
                this.logCost(provider, data.model, usage.promptTokenCount || 0, usage.candidatesTokenCount || 0, usage.cachedTokenCount || 0);
                if (provider === 'gemma' && this.requestHistory.length > 0) {
                    // 선등록한 추정치(2,500)를 실제 사용량으로 보정 (TPM 합계만 맞으면 충분)
                    this.requestHistory[this.requestHistory.length - 1].tokens += (usage.totalTokenCount || 2500) - 2500;
                }
            }
            return { text: data.text, usage };
        } catch (err: any) {
            if (err instanceof HttpError) throw err;
            if (err.name === 'AbortError') {
                throw new HttpError("AI 응답 시간이 너무 길어 중단되었습니다. 잠시 후 다시 요청해 주세요.", 0);
            }
            throw new HttpError(err.message || "네트워크 오류가 발생했습니다.", 0);
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /** Q&A 전용 스트리밍 (대기열 바이패스) */
    async stream(prompt: string, onChunk: (fullText: string) => void, options: { imageBase64?: string } = {}): Promise<string> {
        const { apiKey: customKey, aiProvider: provider } = useSlideStore.getState();
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 120000);

        try {
            const response = await fetch('/api/generate/stream', {
                method: 'POST',
                headers: await authHeaders(),
                body: JSON.stringify({ prompt, customKey, provider, imageBase64: options.imageBase64 }),
                signal: controller.signal
            });

            if (!response.ok) {
                const errData = await response.json().catch(() => ({ error: "알 수 없는 서버 오류" }));
                throw new Error(errData.error || "Streaming API Error");
            }

            const reader = response.body?.getReader();
            if (!reader) throw new Error("ReadableStream not supported");

            let fullText = "";
            const decoder = new TextDecoder();
            while (true) {
                const result = await reader.read();
                if (result.done) break;
                fullText += decoder.decode(result.value, { stream: true });
                onChunk(fullText);
            }
            return fullText;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /** AI 비용 계산 및 디버그 출력 */
    private logCost(provider: 'gemini' | 'gpt' | 'gemma', model: string | undefined, input: number, output: number, cached: number) {
        const price = priceFor(provider, model);
        const uncached = Math.max(0, input - cached);
        const cost = ((uncached * price.input + cached * price.cachedInput + output * price.output) / 1_000_000) * USD_KRW;
        this.totalCostKrw += cost;
        console.log(
            `%c💰 ${model || price.name}%c in ${input.toLocaleString()} (캐시 ${cached.toLocaleString()}) / out ${output.toLocaleString()} → 약 ${cost.toFixed(2)}원 (세션 누적 약 ${this.totalCostKrw.toFixed(1)}원, 추정 단가)`,
            "color:#00c853;font-weight:bold", "color:inherit"
        );
    }
}

export const apiManager = new ApiQueueManager();
