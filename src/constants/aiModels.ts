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
