# Total Architecture: AI Lecture Analysis Platform

이 문서는 현재 구축된 **AI 강의 통합 분석 플랫폼**의 시스템 구조와 핵심 메커니즘을 설명하며, 향후 AWS/Vercel 등 클라우드 환경으로 전환하기 위한 기술적 전략을 제시합니다.

---

## 1. System Overview (현재 구조)

현재 플랫폼은 **Next.js 15+ (App Router)**를 기반으로 한 풀스택 애플리케이션이며, 로컬 개발 환경에 최적화된 파일 시스템 기반의 데이터 구조를 가지고 있습니다.

### 1-1. 기술 스택
- **Framework**: Next.js (TypeScript, App Router)
- **Styling**: Tailwind CSS, Vanilla CSS
- **State Management**: Zustand (Persist middle-ware 사용)
- **AI Engine**: Google Gemini API (`gemini-3-flash-preview`)
- **Storage**: Local File System (JSON/TXT 기반 데이터베이스)
- **Build Tool**: Turbopack (개발 모드 최적화)

### 1-2. 핵심 아키텍처 다이렉션
- **Server Action 중심**: 데이터 쓰기 및 API 조율은 Server Action에서 처리하여 서버-클라이언트 보안을 유지합니다.
- **Robust Streaming**: 브라우저의 파싱 에러를 방지하기 위해 **서버 측 스트림 펌프(Regex Extractor)**를 구현하여 매끄러운 AI Q&A를 제공합니다.
- **Slide-Centric State**: 모든 분석 데이터와 AI 스레드는 슬라이드 번호를 키로 하여 독립적으로 관리됩니다.

---

## 2. Directory & File Details (폴더 및 파일 구조)

### 2-1. Root Directory 구성
- `_projects_db/`: **데이터베이스 역할의 디렉토리**. 모든 사용자 프로젝트 데이터가 영구 저장됩니다.
- `src/`: 애플리케이션의 모든 소스 코드가 포함됩니다.
- `public/`: PDF 라이브러리(PDF.js) 및 정적 에셋이 포함됩니다.
- `.env.local`: `GEMINI_API_KEY` 등 보안이 필요한 환경 변수 저장.

### 2-2. `src/` 하위 주요 파일 및 역할
- **`src/actions/projectActions.ts`**: **서버 로직**. 파일 시스템(FileSystem)에 직접 접근하여 프로젝트를 생성, 로드, 저장, 삭제하는 함수들을 포함합니다 (Next.js Server Actions).
- **`src/app/`**: **라우팅 및 API**. 
  - `project/[id]/page.tsx`: 프로젝트 메인 화면.
  - `api/generate/stream/route.ts`: AI 스트리밍 응답을 생성하고 서버 측에서 파싱하는 로직.
- **`src/components/`**: **UI 레이어**.
  - `AnalysisPanel.tsx`: AI 분석 결과 표시, 실시간 질문/답변 스레드 UI.
  - `ControlPanel.tsx`: 프로젝트 관리, PDF/강의록 업로드, 설정 제어.
  - `PdfViewer.tsx`: PDFJS를 이용한 문서 렌더링 및 페이지 동기화.
- **`src/store/useSlideStore.ts`**: **상태 관리**. Zustand를 사용하여 전역 상태(현재 프로젝트 ID, 슬라이드 데이터, 분석 중 상태 등)를 관리하며 브라우저 메모리에 유지됩니다.
- **`src/services/apiQueue.ts`**: **통신 관리**. AI 요청의 순서를 제어하고, 서버로부터 오는 스트림 데이터를 받아 UI에 전달합니다.

---

## 3. Storage & Persistence Logic (데이터 저장 및 영속성)

본 플랫폼은 별도의 외부 DB 없이 **Local File System**을 효율적으로 활용하여 데이터를 관리합니다.

### 3-1. 프로젝트별 저장 구조 (`_projects_db/proj_<id>/`)
각 프로젝트는 생성 시 부여된 고유 ID 폴더 내에 다음 파일들을 생성합니다.
1.  `global.json`: 프로젝트 제목, 생성 시간, 설정값 등 전역 메타데이터.
2.  `pages_text.json`: **핵심 데이터셋**. 슬라이드별 분석 요약, 교수님 언급 관계, 누적된 AI 대화 내역(aiThreads), 퀴즈 데이터를 JSON 배열로 보관합니다.
3.  `transcript.txt`: 사용자가 업로드한 강의록 원본 텍스트.
4.  `*.pdf`: 프로젝트에 로드된 원본 PDF 파일.

### 3-2. 데이터 저장 로직 (Save Flow)
- 사용자가 분석을 수행하거나 질문을 던져 답변을 받으면, `useSlideStore`의 데이터가 먼저 업데이트됩니다.
- 이후 `saveSlideData` Server Action이 호출되어, 메모리상의 최신 데이터를 서버의 `pages_text.json`에 즉시 덮어씌웁니다.

### 3-3. 데이터 복구 로직 (Load/Hydration Flow)
- 페이지를 새로고침하거나 프로젝트에 진입하면 `hydrateProject` 액션이 실행됩니다.
- 서버는 해당 프로젝트 폴더의 모든 JSON/TXT 파일을 읽어와 클라이언트 상태(`useSlideStore`)에 주입함으로써, 세션 끊김 없이 작업을 이어갈 수 있게 합니다.

---

## 4. Key Mechanisms (핵심 동작 원리)

### 4-1. Robust Streaming Pipeline
- **과정**: 클라이언트 요청 → `/api/generate/stream` API → Google API 수신 → **서버 측 정규표현식 파싱(Regex)** → 필터링된 텍스트만 전송 → 클라이언트 즉시 반영.
- **특징**: 구글의 불완전한 JSON 조각(Fragment)으로 인한 브라우저 파싱 에러를 서버에서 원천 차단합니다.

---

## 5. Cloud Migration 전략 (24/7 가동 및 상용화)

현재의 로컬 파일 시스템 기반(`_projects_db`) 구조는 클라우드(Vercel, AWS ECS 등)에서 데이터 유실 위험이 있으므로, 다음과 같은 전환이 필요합니다.

### 3-1. DB & Storage 전환 (필수)
> [!IMPORTANT]
> 로컬 파일 시스템은 클라우드 서버 배포 시 매번 초기화되므로 영구 저장소로 교체해야 합니다.

1.  **데이터베이스**: `pages_text.json`을 **PostgreSQL** (AWS RDS 또는 Supabase)로 이전.
    - JSONB 타입을 지원하므로 기존 JSON 구조를 큰 수정 없이 마이그레이션 가능.
2.  **파일 스토리지**: `PDF` 파일 및 `transcript.txt`를 **AWS S3** 또는 **Google Cloud Storage**로 이전.
    - 업로드된 PDF의 유효 URL을 DB에 저장하여 관리.

### 3-2. 배포 아키텍처 제안
1.  **Vercel 기반 (권장)**:
    - Next.js와의 최상의 궁합. 엣지 런타임(Edge Runtime)을 사용하여 AI 스트리밍 응답 속도 극대화.
2.  **AWS 기반 (확장성 중심)**:
    - **AWS App Runner** 또는 **Fargate**: 24/7 구동되는 서버리스 컨테이너 환경.
    - **AWS Lambda**: 특정 분석 작업(PDF 파싱 등)을 비동기로 처리할 때 유리.

### 3-3. 보안 및 운영
- **Secrets Management**: `GEMINI_API_KEY` 등을 클라우드 시스템의 환경 변수 관리 서비스(AWS Secrets Manager)로 이전.
- **Monitoring**: AI 사용량 및 응답 성공률을 추적하기 위한 로깅 시스템 추가.

---

## 4. 로드맵 (Next Steps)
1.  **Phase 1**: S3/PostgreSQL 연결을 지원하는 `DatabaseAdapter` 레이어 구축.
2.  **Phase 2**: 사용자 인증(Auth) 시스템 도입을 통한 개인별 프로젝트 관리.
3.  **Phase 3**: 클라우드 인프라 배포 (CI/CD 파이프라인 구축).

---
*Last Updated: 2026-04-10 | Antigravity AI Assistant*
