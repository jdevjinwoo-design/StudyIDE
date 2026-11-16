/**
 * 클라이언트/서버 공용 프롬프트 빌더.
 *
 * 비용 원칙: 모든 슬라이드에서 동일한 부분(지침 → 응답 규격 → 강의 전체 맥락)을 앞에,
 * 슬라이드마다 달라지는 부분을 뒤에 둡니다. 공급자의 자동 프롬프트 캐싱은
 * "앞부분이 동일한 요청"에만 적용되기 때문입니다.
 */
import { extractSafeJSON } from '@/utils/jsonExtractor';
import type { AnalysisMode } from '@/constants/arbitrarySettings';

const MAX_SLIDE_TEXT = 4000;
const MAX_NEIGHBOR_TEXT = 1200;
const MAX_TRANSCRIPT = 8000;

const clip = (text: string | undefined, max: number) => {
    const t = (text || '').trim();
    return t.length > max ? `${t.slice(0, max)}\n...(이하 생략)` : t;
};

export interface SlidePromptInput {
    mode: AnalysisMode;
    page: number;
    targetLanguage: string;
    slideText?: string;
    prevText?: string;
    nextText?: string;
    transcript?: string;
    globalContext?: string;
    chapterMap?: string;
    hasImage: boolean;
}

const RESPONSE_SPEC = `[응답 규격 - CRITICAL]
오직 아래 구조의 단일 JSON 객체만 반환하십시오. 다른 텍스트나 마크다운 백틱 금지.
{
"summary": "구조화된 마크다운(## 제목, - 글머리 기호, **굵은 글씨**, > 인용구)으로 작성한 설명. 수식은 LaTeX($...$, $$...$$) 사용",
"relation": "RELATION_HINT"
}`;

const COMMON_RULES = `[공통 규칙]
- 자료(슬라이드 이미지·추출 텍스트·강의록)에 근거해서만 서술하고, 자료에 없는 사실을 지어내지 마십시오.
- 이미지가 첨부된 경우 도표·수식·그림은 이미지를 기준으로 읽고, 추출 텍스트는 글자 확인용 보조 자료로만 쓰십시오.
- 제목, 목차, Q&A 등 정보량이 적은 슬라이드는 2~3줄로 아주 간결하게 처리하십시오.
- 슬라이드에 실제 연습문제나 예제가 있으면 단계별 풀이를 포함하고, 없으면 절대 임의로 문제나 풀이를 만들지 마십시오.
- 교수 강의록이 주어지면 교수님이 강조한 부분은 "중요"로 표시하고, 가볍게 넘어간 부분은 비중을 낮추십시오.`;

const LITE_GUIDE = `당신은 대학 강의 슬라이드를 학생에게 핵심 위주로 설명해 주는 학습 조교입니다.
주어진 슬라이드 1장의 핵심 개념을 간결하게 정리하십시오.

${COMMON_RULES}
- 분량: 본문 슬라이드 기준 핵심 3~6개 항목. 장황한 배경 설명은 생략하십시오.

${RESPONSE_SPEC.replace('RELATION_HINT', '핵심 개념 키워드 나열')}`;

const DEEP_GUIDE = `당신은 학술 자료의 기저 원리(First Principles)를 해부하고 교수님의 강의 의도를 분석해 학생에게 설명하는 학습 조교입니다.
강의 전체 맥락(목차 지도) 속에서 주어진 슬라이드 1장에 대해서만 심층 분석을 수행하십시오.

${COMMON_RULES}
- 원리와 맥락: 이 개념이 왜 중요한지, 기저 원리가 무엇인지, 목차 지도에서 앞뒤 내용과 어떤 논리적 연결고리를 갖는지 설명하십시오.
- 추가 개념 설명: 슬라이드에는 없지만 강의록에서 파악된, 이해에 필수적인 배경 지식이 있으면 하단에 "### 📚 추가 개념 설명" 섹션을 두고 서술하십시오.

${RESPONSE_SPEC.replace('RELATION_HINT', '학습 흐름(목차 지도) 속에서 이 슬라이드의 위치와 앞뒤 인과관계')}`;

export function buildSlideAnalysisPrompt(input: SlidePromptInput): string {
    const sections: string[] = [input.mode === 'deep' ? DEEP_GUIDE : LITE_GUIDE];

    // --- 강의 단위로 동일한 블록 (캐시 가능 구간) ---
    sections.push(`[출력 언어]\n"summary"와 "relation"의 모든 내용은 반드시 **${input.targetLanguage}**로 작성하십시오.`);
    if (input.mode === 'deep' && input.globalContext && input.globalContext !== '데이터 없음') {
        sections.push(`[거시적 문맥 (목차 지도)]\n전체 요약: ${input.globalContext}${input.chapterMap ? `\n전체 목차 흐름도(Chapter Map):\n${input.chapterMap}` : ''}`);
    }

    // --- 슬라이드마다 달라지는 블록 ---
    sections.push(`[분석 대상] ${input.page}번 슬라이드${input.hasImage ? ' (이미지 첨부됨)' : ' (이미지 없음: 아래 텍스트만으로 분석)'}`);
    if (input.mode === 'deep' && input.prevText) {
        sections.push(`[이전 슬라이드 참고용 텍스트]\n${clip(input.prevText, MAX_NEIGHBOR_TEXT)}`);
    }
    const slideText = clip(input.slideText, MAX_SLIDE_TEXT);
    if (slideText) sections.push(`[현재 슬라이드 추출 텍스트]\n${slideText}`);
    if (input.mode === 'deep' && input.nextText) {
        sections.push(`[다음 슬라이드 참고용 텍스트]\n${clip(input.nextText, MAX_NEIGHBOR_TEXT)}`);
    }
    const transcript = clip(input.transcript, MAX_TRANSCRIPT);
    if (transcript) sections.push(`[교수님의 실제 수업 강의록 (이 슬라이드 구간)]\n${transcript}`);

    return sections.join('\n\n');
}

export function parseSlideAnalysis(raw: string): { summary: string; relation: string } {
    try {
        const parsed = JSON.parse(extractSafeJSON(raw));
        if (parsed && typeof parsed.summary === 'string' && parsed.summary.trim()) {
            return { summary: parsed.summary, relation: typeof parsed.relation === 'string' ? parsed.relation : '' };
        }
    } catch {
        // 아래 정규식 복구로 진행
    }

    const summaryMatch = raw.match(/"summary"\s*:\s*"([\s\S]*?)"\s*,\s*"relation"/);
    const relationMatch = raw.match(/"relation"\s*:\s*"([\s\S]*?)"\s*}/);
    if (summaryMatch) {
        const unescape = (s: string) => s.replace(/\\n/g, '\n').replace(/\\"/g, '"');
        return { summary: unescape(summaryMatch[1]), relation: relationMatch ? unescape(relationMatch[1]) : '' };
    }
    throw new Error("분석 결과를 구조화된 데이터로 파싱하지 못했습니다.");
}

export function buildGlobalContextPrompt(allText: string, targetLanguage: string): string {
    return `당신은 방대한 교육 자료의 논리적 뼈대를 추출하는 '커리큘럼 설계 분석기'입니다.
[분석 미션]
1. Core Objective: 가장 높은 층위의 교육 목적
2. Logical Flow: 서론-본론-결론의 논리 전개 방식
3. Architecture Mapping: 전체 흐름을 챕터 단위로 목차 매핑

[응답 규격 - CRITICAL]
오직 아래 스키마의 순수 JSON 본체만 반환하십시오. 마크다운 백틱 금지.
모든 설명 텍스트는 반드시 **${targetLanguage}**로 작성하십시오.
{
"globalContext": "전체 구조를 관통하는 3문장 요약",
"chapters": [
  { "chapter_name": "챕터명", "slides": "시작~끝번호", "core_concept": "해당 챕터의 핵심 개념" }
]
}

[문서 전체 텍스트]
${allText}`;
}

/**
 * 강의록 → 슬라이드 매핑.
 * 강의는 슬라이드 순서대로 진행되므로 "각 슬라이드가 시작되는 청크 번호"만 받습니다.
 * (청크 번호 전체를 나열시키는 방식보다 출력 토큰이 훨씬 적고 순서가 뒤섞이지 않습니다.)
 */
export function buildTranscriptMappingPrompt(transcriptData: string, slideFullData: string): string {
    return `당신은 강의 대본을 슬라이드 진행 순서에 맞춰 구간으로 나누는 매핑 엔진입니다.
아래 [프레젠테이션 슬라이드 내용]과 번호가 붙은 [교수 강의 대본 청크]가 주어집니다.
강의는 슬라이드 순서대로 진행됩니다. 교수님이 각 슬라이드를 설명하기 시작하는 첫 청크 번호를 찾으십시오.

[규칙]
- "starts"의 키는 슬라이드 번호, 값은 그 슬라이드 설명이 시작되는 청크 번호입니다.
- 청크 번호는 슬라이드 번호가 커질수록 같거나 커져야 합니다(단조 증가).
- 대본에서 다루지 않고 건너뛴 슬라이드는 키를 생략하십시오.

[응답 규격 - CRITICAL]
오직 순수 JSON 본체만 반환하십시오. 마크다운 백틱 금지.
{ "starts": { "1": 1, "2": 4, "3": 9 } }

[프레젠테이션 슬라이드 내용]
${slideFullData}

[교수 강의 대본 청크]
${transcriptData}`;
}

/** 매핑 응답(starts)을 슬라이드별 청크 인덱스 범위로 변환 */
export function resolveTranscriptRanges(raw: string, chunkCount: number): Record<number, [number, number]> {
    const parsed = JSON.parse(extractSafeJSON(raw));
    const starts = parsed?.starts;
    if (!starts || typeof starts !== 'object') throw new Error("매핑 응답에 starts 필드가 없습니다.");

    const entries = Object.entries(starts)
        .map(([page, start]) => [parseInt(page, 10), Number(start)] as [number, number])
        .filter(([page, start]) => Number.isInteger(page) && Number.isInteger(start) && start >= 1 && start <= chunkCount)
        .sort((a, b) => a[0] - b[0]);

    // 단조 증가 위반 항목 제거
    const ordered: [number, number][] = [];
    for (const entry of entries) {
        if (ordered.length === 0 || entry[1] >= ordered[ordered.length - 1][1]) ordered.push(entry);
    }

    const ranges: Record<number, [number, number]> = {};
    ordered.forEach(([page, start], i) => {
        // 첫 슬라이드는 대본 맨 앞(인사말 등)부터 포함
        const from = i === 0 ? 1 : start;
        const to = i < ordered.length - 1 ? ordered[i + 1][1] - 1 : chunkCount;
        if (to >= from) ranges[page] = [from, to];
    });
    return ranges;
}
