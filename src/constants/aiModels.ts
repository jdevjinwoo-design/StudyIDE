/**
 * AI 모델 관련 설정 중앙 관리 파일
 */

export const AI_MODELS = {
    // 일반 분석 (Phase 1, 2)
    ANALYSIS: "gemini-3-flash-preview",

    // QnA 스트리밍
    QNA: "gemini-3-flash-preview",

    // 퀴즈 생성 등 기타 작업
    QUIZ: "gemini-3-flash-preview"
};

/**
 * OpenAI 기본 모델. 서버 환경 변수 OPENAI_MODEL로 재빌드 없이 교체할 수 있습니다
 * (예: 문제가 생기면 Vercel에서 OPENAI_MODEL=gpt-5-mini로 되돌린 뒤 재배포).
 */
export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
export const GEMMA_MODEL = "gemma-4-31b-it";

export const API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * 분석 방식(Method)별 차감 토큰 수 설정 정책
 */
export const ANALYSIS_METHOD_COSTS = {
    lite: 20,  // lite 모드 1장당 차감 토큰 수
    deep: 50   // deep 모드 1장당 차감 토큰 수
};

/**
 * 활성화된 AI 공급자 설정 ('gemini' 또는 'gpt' 또는 'gemma')
 * 기본값은 'gpt' (GPT-6 Luna)이며, 동적 선택이 가능합니다.
 */
export const ACTIVE_AI_PROVIDER: 'gemini' | 'gpt' | 'gemma' = 'gpt';

/**
 * 콘솔 비용 리포트용 단가 (USD / 1M tokens).
 * 주의: 2차 자료 기준 추정치입니다. 공급자 공식 가격표와 대조해 갱신하세요.
 * 모델명으로 먼저 찾고, 없으면 공급자 기본값을 씁니다.
 */
export interface ModelPrice { name: string; input: number; cachedInput: number; output: number }

export const PRICING_BY_MODEL: Record<string, ModelPrice> = {
    'gpt-6-luna': { name: 'OpenAI GPT-6 Luna', input: 0.10, cachedInput: 0.01, output: 0.50 },
    'gpt-5-mini': { name: 'OpenAI GPT-5 mini', input: 0.25, cachedInput: 0.025, output: 2.0 },
    'gpt-5-nano': { name: 'OpenAI GPT-5 nano', input: 0.05, cachedInput: 0.005, output: 0.40 }
};

export const PRICING_BY_PROVIDER: Record<'gemini' | 'gpt' | 'gemma', ModelPrice> = {
    gpt: PRICING_BY_MODEL['gpt-6-luna'],
    gemini: { name: 'Google Gemini 3 Flash', input: 0.5, cachedInput: 0.05, output: 3.0 },
    gemma: { name: 'Google Gemma 4', input: 0.027, cachedInput: 0.027, output: 0.10 }
};

export function priceFor(provider: 'gemini' | 'gpt' | 'gemma', model?: string): ModelPrice {
    if (model) {
        // 응답의 model 값에 날짜 등 접미사가 붙어 있어도 매칭되도록 접두사로 비교
        const key = Object.keys(PRICING_BY_MODEL).find(k => model === k || model.startsWith(`${k}-`));
        if (key) return PRICING_BY_MODEL[key];
    }
    return PRICING_BY_PROVIDER[provider];
}

export const USD_KRW = 1400;
