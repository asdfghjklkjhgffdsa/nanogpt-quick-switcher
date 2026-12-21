# NanoGPT Quick Switcher

**채팅 입력창에서 NanoGPT 모델과 샘플링 설정을 빠르게 전환하는 SillyTavern 확장입니다.**

| 기능 | 동작 |
| --- | --- |
| 모델 전환 | 입력창의 레이어 아이콘으로 즐겨찾기 열기 |
| 모델별 설정 | 별명, 온도, Top P 저장. Top K는 고급 설정에서 표시 |
| 목록 필터 | 구독 모델 확인 및 유료·미확인 모델 숨기기 |

## 설치

SillyTavern의 **확장 → 확장 설치**에서 아래 주소를 붙여넣고 새로고침합니다.

```text
https://github.com/asdfghjklkjhgffdsa/nanogpt-quick-switcher
```

NanoGPT 연결은 SillyTavern의 **NanoGPT** 소스 또는 **Custom (OpenAI-compatible)** 소스를 사용합니다. Custom 기본 URL은 `https://nano-gpt.com/api/v1`입니다.

## 사용 방법

1. 채팅 입력창의 **레이어 아이콘**을 누릅니다.
2. **모델 관리**에서 모델을 검색하고 ☆를 눌러 즐겨찾기에 추가합니다.
3. 온도와 Top P를 입력하고 목록에서 모델을 선택합니다. 빈칸의 흐린 숫자는 현재 SillyTavern 기본값입니다.

> 프리셋 화면에는 기본값이 표시됩니다. 확장에서 모델을 선택하면 입력한 값이 이 탭의 일반 채팅 요청에 적용되며, 프리셋과 연결 프로필은 그대로 유지됩니다. 새로고침하면 즐겨찾기는 유지되고 적용 상태는 해제됩니다.

구독 표시는 NanoGPT 공개 목록 기준입니다. 실제 과금은 계정과 연결 설정에 따릅니다.
