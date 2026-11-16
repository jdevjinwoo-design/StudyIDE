/**
 * 임의 설정(Arbitrary Settings) 중앙 관리 파일
 */
export const ARBITRARY_SETTINGS = {
    /**
     * true: 분석 모드를 항상 'lite'로 고정하고 UI의 모드 토글을 숨깁니다.
     * false: 사용자가 고른 analysisMode(lite 또는 deep)대로 분석합니다.
     * 모드 판정은 반드시 getEffectiveMode()를 거치세요 (화면 표시와 실제 과금이 어긋나지 않도록).
     */
    FORCE_LITE_MODE: false
};

export type AnalysisMode = 'lite' | 'deep';

export function getEffectiveMode(selected: AnalysisMode): AnalysisMode {
    return ARBITRARY_SETTINGS.FORCE_LITE_MODE ? 'lite' : selected;
}
