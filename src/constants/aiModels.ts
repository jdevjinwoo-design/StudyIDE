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

export const OPENAI_MODEL = "gpt-5-mini";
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
 * 기본값은 'gpt' (GPT-5-mini)이며, 동적 선택이 가능합니다.
 */
export const ACTIVE_AI_PROVIDER: 'gemini' | 'gpt' | 'gemma' = 'gpt';

/**
 * 콘솔 비용 리포트용 단가 (USD / 1M tokens).
 * 주의: 추정치입니다. 공급자 공식 가격표와 대조해 갱신하세요.
 */
export const PRICING_USD_PER_MTOK: Record<'gemini' | 'gpt' | 'gemma', { name: string; input: number; cachedInput: number; output: number }> = {
    gpt: { name: 'OpenAI (gpt-5-mini)', input: 0.25, cachedInput: 0.025, output: 2.0 },
    gemini: { name: 'Google Gemini 3 Flash', input: 0.5, cachedInput: 0.05, output: 3.0 },
    gemma: { name: 'Google Gemma 4', input: 0.027, cachedInput: 0.027, output: 0.10 }
};

export const USD_KRW = 1400;
