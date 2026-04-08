export function extractSafeJSON(text: string): string {
    if (!text) return "";
    const firstBrace = text.indexOf('{');
    const firstBracket = text.indexOf('[');
    const lastBrace = text.lastIndexOf('}');
    const lastBracket = text.lastIndexOf(']');

    let startIdx = -1;
    if (firstBrace !== -1 && firstBracket !== -1) startIdx = Math.min(firstBrace, firstBracket);
    else if (firstBrace !== -1) startIdx = firstBrace;
    else if (firstBracket !== -1) startIdx = firstBracket;

    const endIdx = Math.max(lastBrace, lastBracket);

    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
        let candidate = text.substring(startIdx, endIdx + 1).trim();
        // Validation check via try-parse
        try {
            JSON.parse(candidate);
            return candidate;
        } catch (e) {
            // If it fails, fallback to returning the text
        }
    }
    return text;
}
