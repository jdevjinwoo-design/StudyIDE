/**
 * 임의 설정(Arbitrary Settings) 중앙 관리 파일
 */
export const ARBITRARY_SETTINGS = {
    /**
     * true인 경우 기존 코드의 의도대로 currentMode를 항상 'lite'로 하드코딩(고정)하여 동작시킵니다.
     * false인 경우 Zustand Store의 실제 analysisMode(lite 또는 deep)에 맞추어 유동적으로 분석을 수행합니다.
     */
    FORCE_LITE_MODE: true
};
