/**
 * AI 모델 관련 설정 중앙 관리 파일
 */

export const AI_MODELS = {
    // 일반 분석 (Phase 1, 2)
    ANALYSIS: "gpt-4o-mini",

    // QnA 스트리밍
    QNA: "gpt-4o-mini",

    // 이미지 기반 Vision 분석
    VISION: "gpt-4o-mini",

    // 퀴즈 생성 등 기타 작업
    QUIZ: "gpt-4o-mini"
};

/**
 * AI 모델 숫자 매핑 (DB의 model_type 저장용)
 * 1: gpt-4o-mini
 * 2: gemini-3-flash / gemini 시리즈
 * 3: claud-3 시리즈 등
 */
export const MODEL_TYPES = {
    'gpt-4o-mini': 1,
    'gemini-1.5-flash-001': 2,
    'gemini-3-flash-preview': 2,
};

export const GOOGLE_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";

