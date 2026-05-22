# GPT-5-mini Vision 이미지 분석 요청 가이드

이 설명서는 **GPT-5-mini** 모델을 사용하여 프레젠테이션(PPT) 및 PDF 슬라이드를 고성능·저비용으로 이미지 분석하는 방법과 실제 API 요청 규격, 그리고 실시간 사용 토큰량을 모니터링하는 방법을 기술합니다. 현재 프로젝트에 적용된 **멀티스테이지 비전 파이프라인(Multi-Stage Vision Pipeline)**의 설계 구조를 기반으로 작성되었습니다.

---

## 1. GPT-5-mini Vision 핵심 과금 공식 및 설정

GPT-5-mini는 OpenAI의 최신 경량화 모델로 비전 기능을 지원하며, 이미지 분석 시 이미지 해상도에 따라 다음과 같은 타일 기반 공식으로 입력 토큰(Prompt Tokens)을 산정합니다.

### 🔍 현재 프로젝트 구현 상태 (High Detail 기본 적용)
> [!IMPORTANT]
> **현재 우리 대시보드 프로젝트(`index.html` Line 1876 근처)에서는 정밀한 텍스트 및 표/차트 분석을 위해 기본적으로 `detail: "high"` 설정을 명시적으로 지정하여 API를 호출하고 있습니다.** 

### 1.1. 상세도 설정 (detail) 옵션 비교
* **`low` detail**: 이미지 크기와 무관하게 단일 **85 토큰**으로 고정 과금됩니다. (대략적인 레이아웃 형태만 파악할 때 유용)
* **`high` detail**: 이미지의 실제 해상도(가로×세로)를 기반으로 512px 단위의 격자 타일 수를 계산하여 과금합니다. (프로젝트 기본값)

### 1.2. High Detail 토큰 계산 공식
1. **1단계 (제한 조정)**: 가로와 세로 비율을 유지하면서 $2048 \times 2048$ 크기 사각형 내에 들어가도록 스케일 다운합니다.
2. **2단계 (최소 조정)**: 이미지의 짧은 면이 **768px**이 되도록 비율을 유지하며 재조정합니다.
3. **3단계 (타일 분할)**: 이미지를 가로와 세로 각각 512px 크기의 타일로 분할하여 전체 타일 개수를 산정합니다.
4. **4단계 (최종 공식)**:
   $$\text{소비 토큰} = 85 + (170 \times \text{타일 수})$$

> **예시 (16:9 HD 슬라이드 - $1280 \times 720$)**:
> * 짧은 면(768px) 기준 조정: $1365 \times 768$
> * 타일 그리드 분할: 가로 3개 타일 ($\lceil 1365/512 \rceil$) $\times$ 세로 2개 타일 ($\lceil 768/512 \rceil$) = **총 6개 타일**
> * 최종 비전 입력 토큰: $85 + (170 \times 6) = 1,105 \text{ tokens}$

---

## 2. 멀티스테이지 파이프라인 설계 전략

단일 프롬프트로 이미지 전체를 분석하는 것보다, 역할을 분담하여 여러 단계로 나누어 호출하는 것이 **분석 품질 극대화** 및 **비용 효율** 면에서 압도적으로 유리합니다.

```mermaid
graph TD
    A[PDF Slide Image] --> B["Stage 1: Layout & OCR (Vision)"]
    B -->|layoutJSON 전달| C["Stage 2: Semantic Deep Dive (Vision)"]
    C -->|semanticDetails 전달| D["Stage 3: Executive Synthesis (Text-only)"]
    D -->|최종 요약 & Q&A| E[Executive Briefing Report]
```

### 💡 비용 절감 포인트 (Stage 3의 텍스트 변환)
* **Stage 1 & 2**는 실제 이미지 파일을 넘기는 **비전 호출**로 진행하여 구조적 정보와 세부 의미를 정확히 추출합니다.
* **Stage 3**는 이전 단계에서 추출한 텍스트 구조체(`layoutJSON`, `semanticDetails`)만을 조합하여 처리하는 **텍스트 전용(Text-only) 호출**로 구성되어 있습니다.
* 무거운 Base64 이미지를 매번 실어 나르지 않으므로, **최종 종합 분석 시 대량의 토큰(Stage당 약 1,100+ 토큰)을 절약**합니다.

---

## 3. API 요청 Payload 규격 및 예시 코드

실제 서비스에서 OpenAI Chat Completions API를 호출하는 방법과 JSON 페이로드 규격입니다.

### 3.1. [Stage 1 / 2] Vision 이미지 분석 API 요청 페이로드
가장 중요한 부분은 `messages` 배열 내에 `type: "image_url"` 객체를 텍스트 프롬프트와 함께 배열로 실어 보내는 것입니다.

```json
{
  "model": "gpt-5-mini",
  "messages": [
    {
      "role": "system",
      "content": "You are a visual layout analyzer. Analyze the provided presentation slide and extract its structure as a JSON object containing: 1) Title, 2) Layout type, 3) Key visual zones. You must also include a detailed explanation of the layout and structure in Korean under a \"layoutDescription\" key."
    },
    {
      "role": "user",
      "content": [
        {
          "type": "text",
          "text": "Analyze this slide image and return a JSON containing the slide layout and key structural components including a \"layoutDescription\" property explaining the layout and elements structure in detail in Korean."
        },
        {
          "type": "image_url",
          "image_url": {
            "url": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQE...",
            "detail": "high"
          }
        }
      ]
    }
  ]
}
```

### 3.2. JavaScript (fetch) 연동 실전 구현 예제

프론트엔드나 Node.js 환경에서 위의 페이로드를 사용해 연동하는 비동기 함수 예제입니다.

```javascript
async function analyzeSlideVision(base64Image, systemPrompt, userPrompt) {
  const apiKey = "YOUR_OPENAI_API_KEY"; // 환경 변수 또는 안전하게 주입된 키 사용
  
  const payload = {
    model: "gpt-5-mini",
    messages: [
      {
        role: "system",
        content: systemPrompt
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: userPrompt
          },
          {
            type: "image_url",
            image_url: {
              url: `data:image/jpeg;base64,${base64Image}`,
              detail: "high" // 정밀한 표/차트 분석을 위해 high 권장
            }
          }
        ]
      }
    ]
  };

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const err = await response.json();
      throw new Error(err.error?.message || "API 호출 에러 발생");
    }

    const data = await response.json();
    
    // 공식 usage 정보를 파싱하여 누수 및 캐싱 모니터링 가능
    console.log("공식 소비 토큰:", data.usage);
    console.log("캐시 적중 토큰:", data.usage.prompt_tokens_details?.cached_tokens || 0);
    
    // 모델의 응답 텍스트 반환
    return data.choices[0].message.content;
  } catch (error) {
    console.error("비전 분석 실패:", error);
    throw error;
  }
}
```

---

## 4. 실전 개발자 주의사항 및 팁

### ⚠️ 1. `temperature` 파라미터 설정 주의
> **[CRITICAL]** GPT-5-mini 모델은 특정 게이트웨이 버전에서 `temperature` 속성으로 기본값(`1`) 이외의 값(예: `0.2` 등)을 수동 설정하여 요청 시 **400 Bad Request (Unsupported Value)** 에러를 발생시킬 수 있습니다.
> 따라서 API를 보낼 때는 **`temperature` 매개변수를 생략(Default로 적용)**하여 호출하는 것이 시스템 안정성 면에서 가장 안전합니다.

### ⚡ 2. Prompt Caching 자동 할인 효과
* GPT-5-mini는 입력 컨텍스트(프롬프트 내용)가 **1,024 토큰 이상**이고, 동일한 접두사(Prefix)를 연속해서 재사용할 경우 **Prompt Caching**이 자동으로 적용됩니다.
* 캐시 적중 시 **50% 할인된 가격($0.075 / 1M)**으로 과금되므로, 멀티스테이지 파이프라인에서 System Prompt 및 공통 슬라이드 원문을 일관되게 앞에 배치하여 성능 상승과 극적인 비용 절감을 한 번에 획득할 수 있습니다.

### 🖼️ 3. Base64 이미지 해상도 조율
* 무조건 높은 해상도의 이미지를 올린다고 분석 품질이 정비례하지 않습니다. OpenAI가 $768\text{px}$ 스케일링을 강제하기 때문입니다.
* PDF.js 등을 통해 슬라이드를 이미지로 변환해 올릴 때는 **가로 1280px ~ 1920px (1.25 ~ 1.5 scale)** 사이로 최적화하여 캔버스를 렌더링한 후 업로드해야 속도 지연(Payload 전송 지연) 및 불필요한 토큰 누수 현상을 방지할 수 있습니다.

---

## 5. 실시간 사용 토큰량 확인 방법

분석을 마친 후 실제로 소모된 토큰량을 확인하는 방법은 크게 두 가지로 분류됩니다.

### 5.1. 프로젝트 웹 대시보드 UI를 통한 확인
개발이 완료된 UI 화면의 각 탭을 통해 즉각적으로 파악할 수 있습니다.
* **Token Dashboard 탭**: 파이프라인 전체 과정에서 사용된 누적 총 토큰 수와 입력/출력 비율, 예측 모델 기준 누적 사용 요금($)이 그래프와 카드로 시각화됩니다.
* **Token Leakage & Caching Audit Log**: 하단 테이블을 통해 각 Stage별로 규칙 기반 예측치(Estimated)와 실제 공식 청구치(Billed)를 나란히 비교 진단할 수 있으며, 캐싱 절감액이 실시간 추적됩니다.
* **API Request Payload 탭**: 최하단의 `API Response` 출력 영역에 기록되는 실제 OpenAI JSON 응답 원본에서 최하단의 `"usage"` 블록을 즉시 확인할 수 있습니다.

### 5.2. 개발 API 응답 JSON 데이터를 통한 직접 수집 (공식 검증)
백엔드 서버나 자동화 파이프라인 코드를 통해 토큰 청구 수량을 데이터베이스에 집계하거나 로깅할 때 사용하는 가장 확실한 공식 검증 방법입니다.

OpenAI `chat/completions` API 응답 객체의 최상위 `usage` 블록을 파싱합니다.
```json
{
  "id": "chatcmpl-Di0vHK...",
  "object": "chat.completion",
  "model": "gpt-5-mini-2024-07-18",
  "choices": [ ... ],
  "usage": {
    "prompt_tokens": 1510,        // 이미지 및 프롬프트가 차지하는 총 입력 토큰 수
    "completion_tokens": 310,     // 모델이 생성한 출력(설명서) 텍스트 토큰 수
    "total_tokens": 1820,         // 이번 호출에서 소모된 총 합계 토큰
    "prompt_tokens_details": {
      "cached_tokens": 1024       // 이전 컨텍스트 재사용으로 50% 할인 청구된 캐시 토큰 수!
    }
  }
}
```

#### JavaScript 수집 자동화 예제
```javascript
const apiResponse = await fetch("https://api.openai.com/v1/chat/completions", { ... });
const result = await apiResponse.json();

// usage 데이터 수집 및 로깅
const billedPrompt = result.usage.prompt_tokens;
const billedCompletion = result.usage.completion_tokens;
const cachedCount = result.usage.prompt_tokens_details?.cached_tokens || 0;

console.log(`[Stage 통계] 입력: ${billedPrompt} / 출력: ${billedCompletion} (캐시 서빙: ${cachedCount})`);
```
