export function extractSafeJSON(text: string): string {
    if (!text) return "";
    
    // 1. 마크다운 백틱 제거 시도
    let cleaned = text.replace(/```(?:json)?\n?/gi, '').replace(/```\n?/g, '').trim();

    // 2. 후행 쉼표(Trailing Comma) 제거 (JSON 파싱 에러 방지)
    // 예: "key": "value", } -> "key": "value" }
    cleaned = cleaned.replace(/,\s*([}\]])/g, '$1');

    const firstBrace = cleaned.indexOf('{');
    const firstBracket = cleaned.indexOf('[');
    const lastBrace = cleaned.lastIndexOf('}');
    const lastBracket = cleaned.lastIndexOf(']');

    let startIdx = -1;
    if (firstBrace !== -1 && firstBracket !== -1) startIdx = Math.min(firstBrace, firstBracket);
    else if (firstBrace !== -1) startIdx = firstBrace;
    else if (firstBracket !== -1) startIdx = firstBracket;

    const endIdx = Math.max(lastBrace, lastBracket);

    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
        let candidate = cleaned.substring(startIdx, endIdx + 1).trim();
        // Validation check via try-parse
        try {
            JSON.parse(candidate);
            return candidate;
        } catch (e) {
            // 이스케이프가 덜 된 제어 문자 강제 변환 시도
            try {
                let escapedCandidate = candidate.replace(/[\u0000-\u001F]+/g, " ");
                JSON.parse(escapedCandidate);
                return escapedCandidate;
            } catch(e2) {
                // If it still fails, fallback to returning the cleaned text
            }
        }
    }
    return cleaned;
}
