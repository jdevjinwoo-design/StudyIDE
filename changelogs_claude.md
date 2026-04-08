# 🔄 Changelogs — Claude Opus Session (2026-04-08)

## 세션 목표
1. AI 분석 파이프라인 고도화 (Chapter Map 기반 거시적 문맥 주입)
2. 교수 강의록(Transcript) 자동 매핑 파이프라인 구축
3. GitHub 초기 Push

---

## ✅ 완료된 작업 (Completed)

### 1. GitHub 초기 Push
- **파일:** `.gitignore` (이전 세션), 전체 소스
- **내용:** `git init` → `git remote add origin` → `git push -u origin main`
- **레포:** https://github.com/jdevjinwoo-design/StudyIDE.git
- **상태:** ✅ 성공

---

### 2. Phase 1 프롬프트 개편 — Semantic Chapter Map 도입
- **파일:** `src/components/ControlPanel.tsx` (L24~50)
- **변경 전:** Phase 1이 단순 3문장 요약(`globalContext`)만 생성
- **변경 후:** Phase 1이 JSON으로 `globalContext` + `chapters[]` 배열(챕터명, 슬라이드 범위, 핵심 개념)을 함께 반환
- **효과:** Phase 2에서 매 슬라이드가 전체 목차 흐름 속 위치를 파악 가능
- **비용 영향:** Phase 1 출력 토큰 미미하게 증가 (챕터 배열 ~10줄), Phase 2 입력에 목차 지도 추가 (슬라이드별 ~200토큰 추가)

---

### 3. Phase 2 프롬프트 개편 — 목차 지도 + 직전/직후 슬라이드 + 강의록 주입
- **파일:** `src/components/ControlPanel.tsx` (L59~85)
- **주입 데이터 3종:**
  1. `chapterMapStr` — 전체 목차 흐름도 (Phase 1에서 생성)
  2. `prevSlide.text` / `nextSlide.text` — 직전/직후 슬라이드 원문 (슬라이딩 윈도우)
  3. `slideTranscript` — 교수 강의록 (있을 경우에만 주입)
- **프롬프트 지시어:** 교수가 강조한 뉘앙스/비유/시험 포인트를 Deep Analysis에 최우선 반영하라는 명시적 지시

---

### 4. `useSlideStore.ts` — `transcript` 필드 추가
- **파일:** `src/store/useSlideStore.ts`
- **변경:**
  - `SlideData` 인터페이스에 `transcript?: string` 추가 (L24)
  - `initSlideData()`에서 기존 transcript를 보존하도록 spread 로직 변경 (L122~133)
- **이유:** 대본 매핑 후 상세분석을 다시 돌려도 이미 매핑된 transcript가 날아가지 않도록 보호

---

### 5. `AnalysisPanel.tsx` — [강의록] 탭 UI 추가
- **파일:** `src/components/AnalysisPanel.tsx`
- **변경:**
  - 탭 배열에 `{ id: 'transcript', label: '강의록' }` 추가 (L31)
  - `activeTab` 타입에 `'transcript'` 추가 (L10)
  - `currentData` 기본값에 `transcript: ""` 추가 (L16)
  - `activeTab === 'transcript'` 렌더링 블록 (L88~115): 매핑된 대본 표시 또는 안내 문구
  - 매핑 상태 뱃지: `매핑 완료` (초록) / `대본 없음` (회색)

---

### 6. `ControlPanel.tsx` — 대본 업로드 & AI 인덱스 매핑 파이프라인
- **파일:** `src/components/ControlPanel.tsx` (L132~233)
- **추가된 함수:**
  - `handleTranscriptUpload()` — `.txt` 파일 읽기 → `runTranscriptMapping()` 호출
  - `runTranscriptMapping(text)` — 핵심 파이프라인:
    1. **Chunking:** 빈 줄(`\n\n`) 기준 분할, 너무 적으면 문장 단위로 300자씩 재분할
    2. **인덱스 매핑 프롬프트:** 청크 번호를 슬라이드 페이지 번호에 매핑하는 JSON만 반환하도록 지시
    3. **병합:** AI 응답의 `mappings` 객체를 순회하며 각 슬라이드의 `transcript`에 합성 저장
- **UI:** API Key 입력란 아래에 파일 업로드 카드 배치 (L253~266)
  - `.txt` 파일만 허용, 파이프라인 실행 중 비활성화

---

### 7. Phase 2에서 transcript 참조 버그 수정
- **파일:** `src/components/ControlPanel.tsx` (L58)
- **버그:** `slideObj.transcript`로 참조했으나, `slideObj`는 `pagesText` 배열의 `{page, text}` 객체라서 항상 `undefined`
- **수정:** `useSlideStore.getState().slidesData[slideObj.page]?.transcript`로 스토어에서 직접 조회
- **상태:** ✅ 수정 완료

---

## 🔍 빌드 검증
- `npx tsc --noEmit` → **Exit code: 0** (에러 없음)
- `npm run dev` → 정상 가동 중 (18시간+ 무중단)

---

## 📁 변경된 파일 목록
| 파일 | 변경 유형 | 요약 |
|------|----------|------|
| `src/store/useSlideStore.ts` | MODIFY | `transcript` 필드 추가, `initSlideData` 보존 로직 |
| `src/components/AnalysisPanel.tsx` | MODIFY | [강의록] 탭 UI 전체 구현 |
| `src/components/ControlPanel.tsx` | MODIFY | Chapter Map Phase1, 대본 매핑 파이프라인, Phase2 transcript 주입 |
| `changelogs_claude.md` | NEW | 이 파일 |

---

## ⏭️ 다음 작업 (Pending)
- [ ] GitHub에 이 세션 커밋 Push
- [ ] 실제 대본 파일로 매핑 테스트 (클로바노트 출력물 등)
- [ ] AI 스레드(질의응답) 기능 구현
- [ ] Quiz 생성 파이프라인 구현
