/**
 * AI 모델 관련 설정 중앙 관리 파일
 */

export const AI_MODELS = {
    // 일반 분석 (Phase 1, 2)
    ANALYSIS: "gemini-3-flash-preview",
    
    // QnA 스트리밍
    QNA: "gemini-3-flash-preview",
    
    // 이미지 기반 Vision 분석
    VISION: "gemini-3-flash-preview",
    
    // 퀴즈 생성 등 기타 작업
    QUIZ: "gemini-3-flash-preview"
};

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
 * 코드 내에서 언제든지 기본 모델을 변경할 수 있도록 구성했습니다.
 * 기본값은 'gpt' (GPT-5-mini)이며, 동적 선택이 가능합니다.
 */
export const ACTIVE_AI_PROVIDER: 'gemini' | 'gpt' | 'gemma' = 'gpt';
