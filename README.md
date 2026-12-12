# StudyIDE

강의 슬라이드(PDF)를 올리면 AI가 **슬라이드 한 장씩 대학 강의 수준으로 해설**해 주는 학습 스튜디오입니다.

- **슬라이드별 해설**: 경제형(핵심 요약) / 프리미엄(강의 전체 흐름과 앞뒤 슬라이드까지 반영한 심층 해설)
- **교수님 강의록 반영**: 수업 대본(.txt)을 슬라이드별 구간으로 자동 매핑하고, 강조한 부분은 "중요"로 표시
- **연습문제 단계별 풀이**: 슬라이드에 실제 예제가 있을 때만 풀이 (없는 문제는 지어내지 않음)
- **슬라이드 맞춤 AI 질문**, **퀴즈 자동 출제**(범위·난이도·문항 수·유형 선택)와 오답 리포트
- **PDF / HTML 정리본 내보내기**, 다국어 출력, OpenAI Batch를 쓰는 "천천히 분석"(원가 절반)

기술 스택: Next.js 16 · React 19 · Supabase(Auth/DB/Storage) · OpenAI / Gemini / Gemma · pdf.js · KaTeX

## 직접 배포하기 (약 30분, 코딩 불필요)

필요한 것: GitHub, [Supabase](https://supabase.com), [Vercel](https://vercel.com) 계정(모두 무료 플랜 가능)과 OpenAI API 키.

1. **Fork**: 이 저장소 오른쪽 위 **Fork** → **Create fork**
2. **Supabase**
   1. 새 프로젝트 생성 (Region: Northeast Asia (Seoul) 추천)
   2. **SQL Editor**에 [`supabase/schema.sql`](supabase/schema.sql) 전체를 붙여넣고 **Run**. 테이블, 보안 규칙(RLS), 새 계정 토큰 지급, PDF 저장 버킷이 만들어집니다. 여러 번 실행해도 안전합니다.
   3. **Authentication → Sign In / Providers**에서 **Allow new users to sign up을 끄기**. 앱에 가입 화면은 없지만, 켜 두면 누구나 API로 가입해 내 AI 요금을 쓸 수 있습니다.
   4. **Authentication → Users → Add user**로 로그인 계정 생성 (**Auto Confirm User** 체크)
   5. **Project Settings → API**에서 Project URL과 `anon` public 키 복사 (`service_role` 키는 쓰지 않습니다)
3. **OpenAI**: API 키를 만들고, **Settings → Limits**에서 월 사용 한도를 꼭 걸어 두세요.
4. **Vercel**: **Add New → Project**에서 Fork한 저장소를 Import하고, 아래 환경 변수를 넣은 뒤 **Deploy**

| 환경 변수 | 필수 | 설명 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | 필수 | Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 필수 | Supabase `anon` public 키 |
| `OPENAI_API_KEY` | 필수 | OpenAI API 키 |
| `GEMINI_API_KEY` | 선택 | Gemini / Gemma 엔진용 (Google AI Studio) |
| `OPENAI_MODEL` | 선택 | 기본 `gpt-6-luna` |
| `OPENAI_REASONING_EFFORT` | 선택 | 기본 `low`. 모델이 이 옵션을 거부하면 `off` |
| `GEMINI_THINKING_LEVEL` | 선택 | 기본 `low` |
| `OPENAI_BASE_URL` | 선택 | OpenAI 호환 프록시를 쓸 때 |

배포가 끝나면 `https://<프로젝트>.vercel.app`에서 만든 계정으로 로그인하면 됩니다. 원본이 업데이트되면 Fork 페이지의 **Sync fork**를 누르세요.

> Vercel 무료(Hobby) 플랜은 비공개 저장소에서 본인이 작성하지 않은 커밋을 배포하지 않습니다. 반드시 **내 Fork**를 Import하세요.

## 로컬 개발

```bash
npm install
```

`.env.local`에 위 환경 변수를 넣고 실행합니다.

```bash
npm run dev
```

## 보안 수칙

- API 키는 **Vercel 환경 변수나 `.env.local`에만** 넣으세요. `.env*` 파일은 `.gitignore`에 들어 있습니다. 코드에 키를 적어 커밋하면 공개 저장소에서는 몇 분 안에 도용됩니다.
- 토큰 잔액은 사용량 관리용입니다. 로그인한 사용자는 화면의 충전 버튼으로 토큰을 채울 수 있으므로, 계정은 믿을 수 있는 사람에게만 만들어 주세요.

## 주의

AI 해설은 틀릴 수 있습니다. 강의자료와 수업 녹음에는 저작권이 있으니 개인 학습용으로만 사용하세요.
