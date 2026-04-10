import { useSlideStore } from '@/store/useSlideStore';

const CONFIG = {
    IS_TIER_1: true // Set to true to bypass the 4.5s queue delay and do async burst
};

class ApiQueueManager {
    private queue: any[] = [];
    private runningCount = 0;
    private lastRequestTime = 0;

    /**
     * 상세 분석 전용 대기열 (상태에 따라 간격 및 병렬 수 조정)
     */
    async enqueue(prompt: string): Promise<string> {
        return new Promise((resolve, reject) => {
            this.queue.push({ prompt, resolve, reject });
            this.processQueue();
        });
    }

    private async processQueue() {
        const isTier1 = CONFIG.IS_TIER_1;
        const maxConcurrent = isTier1 ? 2 : 1;
        const cooldownMs = isTier1 ? 800 : 4500;

        // 동시 실행 제한 및 대기열 확인

        if (this.runningCount >= maxConcurrent || this.queue.length === 0) {
            return;
        }

        // 쿨다운 계산
        const now = Date.now();
        const wait = Math.max(0, cooldownMs - (now - this.lastRequestTime));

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
            const res = await this.executeFetch(task.prompt);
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
    async stream(prompt: string, onChunk: (chunk: string) => void): Promise<string> {
        const customKey = useSlideStore.getState().apiKey;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 60000);

        try {
            const response = await fetch('/api/generate/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt, customKey }),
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
                const { done, value } = await reader.read();
                if (done) break;

                const chunk = decoder.decode(value, { stream: true });
                fullText += chunk;
                onChunk(fullText);
            }
            return fullText;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    async executeDirect(prompt: string): Promise<string> {
        return await this.executeFetch(prompt);
    }

    private async executeFetch(prompt: string): Promise<string> {
        const customKey = useSlideStore.getState().apiKey;

        let attempts = 0;
        const maxRetries = 5;

        while (attempts < maxRetries) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 90000); // 타임아웃 90초로 상향 (클라우드 환경 대응)

            try {
                const response = await fetch('/api/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ prompt, customKey }),
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (!response.ok) {
                    const errData = await response.json().catch(() => ({ error: "AI 서버에 일시적인 장애가 발생했습니다." }));

                    if ([429, 500, 503].includes(response.status)) {
                        throw new Error(`[Retryable] ${errData.error || response.status}`);
                    }
                    throw new Error(errData.error || "HTTP Error");
                }

                const data = await response.json();
                return data.text;
            } catch (err: any) {
                clearTimeout(timeoutId);
                attempts++;

                if (err.name === 'AbortError') {
                    console.warn(`[API] 요청 타임아웃 (${attempts}/${maxRetries})`);
                    if (attempts >= maxRetries) {
                        throw new Error("AI 응답 시간이 너무 길어 중단되었습니다. 작업량이 많을 수 있으니 잠시 후 다시 요청해 주세요.");
                    }
                } else if (err.message.includes('[Retryable]') && attempts < maxRetries) {
                    const delay = Math.pow(2, attempts) * 1500 + Math.random() * 500;
                    console.warn(`[API 서버 혼잡] ${err.message}. ${Math.round(delay)}ms 후 자동 재시도 중... (${attempts}/${maxRetries})`);
                    await new Promise(r => setTimeout(r, delay));
                } else {
                    const finalMessage = err.message.replace('[Retryable] ', '');
                    throw new Error(finalMessage || "서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.");
                }
            }
        }
        throw new Error("현재 AI 모델에 대한 수요가 매우 높아 응답이 어렵습니다. 잠시 후 다시 시도해 주십시오.");
    }

    getQueueLength() {
        return this.queue.length;
    }
}

export const apiManager = new ApiQueueManager();
export const isTier1 = () => CONFIG.IS_TIER_1;
