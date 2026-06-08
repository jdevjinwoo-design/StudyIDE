import { useSlideStore } from '@/store/useSlideStore';

const CONFIG = {
    IS_TIER_1: true // Set to true to bypass the 4.5s queue delay and do async burst
};

export const isTier1 = (): boolean => {
    return CONFIG.IS_TIER_1;
};

export interface AiResponse {
    text: string;
    usage?: {
        promptTokenCount: number;
        candidatesTokenCount: number;
        totalTokenCount: number;
    };
}

class ApiQueueManager {
    private queue: any[] = [];
    private runningCount = 0;
    private lastRequestTime = 0;

    // 비용 추적용 카운터 (세션 기반)
    private totalInputTokens = 0;
    private totalOutputTokens = 0;

    // Gemma 4 슬라이딩 윈도우 레이트 리미터 기록 (최근 60초)
    private requestHistory: { timestamp: number; tokens: number }[] = [];

    async enqueue(prompt: string, imageBase64?: string, cacheName?: string): Promise<AiResponse> {
        return new Promise((resolve, reject) => {
            this.queue.push({ prompt, imageBase64, cacheName, resolve, reject });
            this.processQueue();
        });
    }

    private logRequest(tokens: number) {
        this.requestHistory.push({
            timestamp: Date.now(),
            tokens: tokens || 2500 // 토큰 정보가 불명확할 시 보수적 추정치(2,500) 사용
        });
        this.cleanRequestHistory();
    }

    private cleanRequestHistory() {
        const oneMinuteAgo = Date.now() - 60000;
        this.requestHistory = this.requestHistory.filter(h => h.timestamp > oneMinuteAgo);
    }

    /**
     * Gemma 4 전용 분당 30 RPM, 16K TPM 맞춤 쿨다운 지연 계산기
     */
    private getGemmaDelay(): number {
        this.cleanRequestHistory();
        const now = Date.now();

        // 1. RPM 검증 (분당 최대 30회 요청)
        const recentRequests = this.requestHistory.length;
        if (recentRequests >= 30) {
            const oldest = this.requestHistory[0];
            const waitTime = 60000 - (now - oldest.timestamp) + 200; // 버퍼 200ms 가산
            return Math.max(0, waitTime);
        }

        // 2. TPM 검증 (분당 최대 16,000 토큰)
        const totalTokens = this.requestHistory.reduce((sum, h) => sum + h.tokens, 0);
        const estimatedNextTokens = 2500; // 보수적인 회당 예상 토큰 소모량

        if (totalTokens + estimatedNextTokens > 16000) {
            let freedTokens = 0;
            let targetWaitTime = 0;
            
            for (const log of this.requestHistory) {
                freedTokens += log.tokens;
                if (totalTokens - freedTokens + estimatedNextTokens <= 16000) {
                    targetWaitTime = 60000 - (now - log.timestamp) + 200; // 버퍼 200ms 가산
                    break;
                }
            }
            return Math.max(0, targetWaitTime);
        }

        return 0; // 지연 없음
    }

    private async processQueue() {
        const dynamicIsTier1 = isTier1();
        const provider = useSlideStore.getState().aiProvider;
        
        // Gemma 4는 30 RPM / 16K TPM 범위 내에서 최대 2개의 비동기 동시 병렬 요청을 지원합니다.
        const maxConcurrent = provider === 'gemma' ? 2 : (dynamicIsTier1 ? 2 : 1);

        // 동시 실행 제한 및 대기열 확인
        if (this.runningCount >= maxConcurrent || this.queue.length === 0) {
            return;
        }

        // 쿨다운 계산
        const now = Date.now();
        // Gemma 4는 대기열 병렬 처리를 위해 기본 쿨다운을 500ms로 조절합니다.
        const baseCooldown = provider === 'gemma' ? 500 : (dynamicIsTier1 ? 800 : 4500);
        let wait = Math.max(0, baseCooldown - (now - this.lastRequestTime));

        // Gemma 4 레이트 리밋 예방 지연 추가
        if (provider === 'gemma') {
            const gemmaDelay = this.getGemmaDelay();
            if (gemmaDelay > 0) {
                console.warn(`[Gemma 4 Rate Limit Guard] 30 RPM / 16K TPM 초과 방지를 위해 대기열을 ${gemmaDelay}ms 지연시킵니다.`);
                wait = Math.max(wait, gemmaDelay);
            }
        }

        if (wait > 0) {
            // 다음에 다시 시도하도록 예약
            setTimeout(() => this.processQueue(), wait);
            return;
        }

        // 작업 시작
        const task = this.queue.shift();
        if (!task) return;

        this.runningCount++;
        this.lastRequestTime = Date.now();
        console.log(`[API Queue] Start task. Active: ${this.runningCount}/${maxConcurrent}, Queue: ${this.queue.length}`);

        // 즉시 다음 작업을 위해 processQueue 호출 (병렬성 확보)
        if (this.runningCount < maxConcurrent) {
            this.processQueue();
        }

        try {
            const res = await this.executeFetch(task.prompt, task.imageBase64, task.cacheName);
            task.resolve(res);
        } catch (e) {
            task.reject(e);
        } finally {
            this.runningCount--;
            console.log(`[API Queue] End task. Active: ${this.runningCount}/${maxConcurrent}`);
            // 작업이 끝나면 대기 중인 다른 작업이 있을 수 있으므로 다시 체크
            this.processQueue();
        }
    }

    /**
     * Q&A 전용 스트리밍 (쿨다운 바이패스)
     */
    async stream(prompt: string, onChunk: (chunk: string) => void, imageBase64?: string): Promise<string> {
        const customKey = useSlideStore.getState().apiKey;
        const provider = useSlideStore.getState().aiProvider;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000);

        try {
            const response = await fetch('/api/generate/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, customKey, imageBase64, provider }),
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
                if (result.done) {
                    break;
                }

                const chunk = decoder.decode(result.value, { stream: true });
                fullText += chunk;
                onChunk(fullText);
            }
            return fullText;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    async executeDirect(prompt: string, imageBase64?: string, cacheName?: string): Promise<AiResponse> {
        const provider = useSlideStore.getState().aiProvider;
        if (provider === 'gemma') {
            // Gemma 4는 30 RPM / 16K TPM 레이트 리밋 제어를 위해
            // 직접 실행 호출이 오더라도 대기열 큐(enqueue)로 안전하게 위임하여 비동기 병렬 속도를 지킵니다!
            return this.enqueue(prompt, imageBase64, cacheName);
        }
        return await this.executeFetch(prompt, imageBase64, cacheName);
    }

    private async executeFetch(prompt: string, imageBase64?: string, cacheName?: string): Promise<AiResponse> {
        const customKey = useSlideStore.getState().apiKey;
        const provider = useSlideStore.getState().aiProvider;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 90000);

        try {
            const response = await fetch('/api/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, customKey, imageBase64, cacheName, provider }),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (!response.ok) {
                const errData = await response.json().catch(() => ({ error: "AI 서버에 일시적인 장애가 발생했습니다." }));
                throw new Error(errData.error || "HTTP Error");
            }

            const data = await response.json();

            // 비용 및 레이트 리밋 관리 등록
            let usage;
            let totalTokens = 2500; // 기본 추정치
            if (data.usage) {
                usage = data.usage;
                this.logCost(usage.promptTokenCount || 0, usage.candidatesTokenCount || 0);
                totalTokens = (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0);
            }

            // 레이트 리미터에 소모 토큰 로깅
            this.logRequest(totalTokens);

            return { text: data.text, usage };
        } catch (err: any) {
            clearTimeout(timeoutId);
            if (err.name === 'AbortError') {
                throw new Error("AI 응답 시간이 너무 길어 중단되었습니다. 작업량이 많을 수 있으니 잠시 후 다시 요청해 주세요.");
            }
            throw new Error(err.message || "서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.");
        }
    }

    getQueueLength() {
        return this.queue.length;
    }

    /**
     * AI 비용 계산 및 디버그 출력
     */
    private logCost(input: number, output: number) {
        this.totalInputTokens += input;
        this.totalOutputTokens += output;

        const provider = useSlideStore.getState().aiProvider;
        const isGpt = provider === 'gpt';
        const isGemma = provider === 'gemma';

        let providerName = 'Google Gemini';
        let rateInput = 0.075 / 1000000;  // Gemini 3 Flash
        let rateOutput = 0.30 / 1000000;

        if (isGpt) {
            providerName = 'OpenAI (gpt-5-mini)';
            rateInput = 0.15 / 1000000;
            rateOutput = 0.60 / 1000000;
        } else if (isGemma) {
            providerName = 'Google Gemma (gemma-4-31b-it)';
            rateInput = 0.027 / 1000000;  // Gemma 4 가성비 반영
            rateOutput = 0.10 / 1000000;
        }

        const exchangeRate = 1350;

        const currentInputCost = input * rateInput * exchangeRate;
        const currentOutputCost = output * rateOutput * exchangeRate;
        const currentTotal = currentInputCost + currentOutputCost;

        const sessionInputCost = this.totalInputTokens * rateInput * exchangeRate;
        const sessionOutputCost = this.totalOutputTokens * rateOutput * exchangeRate;
        const sessionTotal = sessionInputCost + sessionOutputCost;

        console.group(`%c💰 ${providerName} AI 비용 레포트`, "color: #00ff00; font-weight: bold; border-left: 4px solid #00ff00; padding: 2px 10px;");
        console.log(`[이번 요청] %cInput: ${input.toLocaleString()} %c/ %cOutput: ${output.toLocaleString()}`, "color: #44aaff", "color: #888", "color: #ffaaff");
        console.log(`[이번 비용] %c약 ${currentTotal.toFixed(2)}원`, "color: #00ff00; font-weight: bold;");
        console.log(`[세션 누적] Input: ${this.totalInputTokens.toLocaleString()} / Output: ${this.totalOutputTokens.toLocaleString()}`);
        console.log(`%c[세션 누적 합계] 약 ${sessionTotal.toFixed(2)}원`, "background: #333; color: #ffaa00; font-weight: bold; padding: 2px 5px; border-radius: 3px;");
        console.groupEnd();
    }
}

export const apiManager = new ApiQueueManager();

