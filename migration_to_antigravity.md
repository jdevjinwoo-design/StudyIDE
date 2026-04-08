Project Migration Specification: Smart Edu Slide App

1. 프로젝트 개요

이 프로젝트는 PDF 슬라이드를 업로드하면, Gemini API를 통해 슬라이드의 기저 원리를 분석하고 질의응답 및 퀴즈를 생성하는 에듀테크 애플리케이션입니다. 기존 단일 HTML 프로토타입을 Next.js(React) + TypeScript + Tailwind CSS 기반의 모듈화된 아키텍처로 마이그레이션하는 것이 목표입니다.

2. 모듈화 아키텍처 설계 지침 (Directory Structure)

코드를 기능별로 분리하여 다음 구조를 지향합니다.

/src/components/: PdfViewer, AnalysisPanel, DebugConsole, ControlPanel 등 UI 컴포넌트

/src/store/: useSlideStore.ts (Zustand 등을 활용한 전역 상태 관리)

/src/utils/: pdfParser.ts, jsonExtractor.ts (확정적 파서)

/src/services/: apiQueue.ts (1-by-1 순차/병렬 API 호출 로직)

/src/app/api/: Gemini API 통신을 위한 백엔드 프록시 라우트

3. 절대 보존해야 할 핵심 기저 로직 (CRITICAL)

에이전트는 리팩토링 시 아래의 코어 로직들을 절대 '표준적이고 단순한 방식'으로 임의 축약해서는 안 됩니다. 각 로직은 LLM의 편향성과 브라우저 한계를 방어하기 위해 설계되었습니다.

A. 검증 기반 확정적 JSON 파서 (extractSafeJSON)

배경: LLM(Gemini)은 지시문을 복기하거나 마크다운 백틱 바깥에 쓰레기 텍스트를 생성하는 편향이 있습니다.

구현 요구사항: 단순한 Regex 매칭을 넘어서, 추출된 문자열 후보군을 JSON.parse()로 실제 검증(Try-Parse)하여 통과한 객체만 반환하는 유틸리티 구조를 반드시 유지해야 합니다.

B. 1-by-1 단일 슬라이드 처리 및 Tier 1 병렬 버스트 로직

배경: 여러 장을 한 번에 전송하면 LLM은 이를 하나의 텍스트로 인식하여 병합(Aggregation Bias)하는 문제가 발생합니다.

구현 요구사항: * 상태값 CONFIG.IS_TIER_1 플래그를 유지합니다.

false일 경우: 4.5초의 간격을 두는 setTimeout 기반의 순차 대기열(Queue) 로직을 유지하여 Rate Limit(15 RPM)을 방어합니다.

true일 경우: 큐를 우회하고 Promise.all을 사용해 전체 슬라이드를 비동기 병렬로 발사하는 로직을 유지합니다.

API 실패(503, 429) 시 지수 백오프(Exponential Backoff)를 적용한 재시도 로직을 포함해야 합니다.

C. Intersection Observer 기반 스크롤 동기화

배경: 좌측 PDF 슬라이드 영역의 스크롤에 따라 우측 데이터 패널이 동기화되어야 합니다.

구현 요구사항: <canvas> 요소가 뷰포트의 50% 이상 교차(Intersecting)할 때를 감지하여 전역 상태의 currentSlideIndex를 갱신하는 옵저버 패턴을 React Hook(useIntersectionObserver 등)으로 구현해야 합니다.

D. API Key 보안 (Backend Proxy)

배경: 기존에는 클라이언트에서 API 통신을 직접 수행했습니다.

구현 요구사항: 클라이언트 컴포넌트에서는 Next.js의 내장 API 라우트(예: /api/generate)로 텍스트 프롬프트를 전송하고, 서버 환경에서 process.env.GEMINI_API_KEY를 덧붙여 Google API와 통신하도록 통신 계층을 분리하십시오.

4. 디버그 로깅 시스템

기존 UI 하단에 위치한 Debug Console의 기능적 요구사항을 유지합니다. API 요청의 성공/실패, 파싱 에러, 큐 적재 상태 등의 시스템 로그가 React 컴포넌트 단에서 시각적으로 렌더링되어야 합니다. 로깅 유틸리티를 전역에서 접근 가능하도록 설계하십시오.