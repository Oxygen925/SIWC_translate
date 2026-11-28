# SIWC 번역

Vivaldi에서 선택한 글과 현재 웹페이지를 ChatGPT 플랜으로 번역하는 Windows용 확장입니다. 기본 모델은 GPT-6 Luna · Medium이고 기본 번역 언어는 한국어입니다.

## 설치

1. Windows에서 Vivaldi와 Node.js 22 이상을 준비합니다. PowerShell에서 이 프로젝트 폴더를 열고 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Install-Host.ps1`를 실행합니다. 스크립트는 네이티브 호스트를 현재 사용자에게만 설치합니다. 관리자 권한은 필요 없습니다.
2. Vivaldi 주소창에 `vivaldi://extensions`를 열고 **개발자 모드 → 압축해제된 확장 프로그램을 로드합니다**를 선택한 뒤, 이 프로젝트의 `extension` 폴더를 지정합니다.
3. 확장 아이콘에서 **설정**을 열고 전송 안내를 읽은 뒤 **Continue with ChatGPT**로 로그인합니다. OpenAI 화면에서 ChatGPT 플랜 사용을 승인합니다. 로그인 탭에 연결 응답이 표시되면 확장 설정으로 돌아옵니다.

## 사용

- **선택 영역**은 텍스트를 드래그하고 우클릭한 뒤 **선택 영역 번역**을 누릅니다.
- **페이지**는 본문에서 우클릭하고 **이 페이지 번역**을 누르거나 확장 아이콘에서 같은 메뉴를 선택합니다. 진행 중에 취소하거나 **원문 보기**로 복구할 수 있습니다. 팝업 오른쪽 위의 **×**는 팝업만 숨깁니다. **이 페이지 번역**을 다시 선택하면 숨긴 팝업을 열 수 있습니다.
- **설정**에서 계정에 제공되는 모델, 목표 언어, 번역 지시 프롬프트를 바꿀 수 있습니다. 두 번역 기능은 같은 설정을 사용합니다.

페이지 번역은 현재 로드된 웹페이지 텍스트를 처리합니다. 이미지, PDF, iframe, 입력란과 숨겨진 텍스트는 범위에서 제외됩니다. 원문은 번역을 실행할 때 OpenAI에 전송되고, SIWC 토큰은 Windows 사용자 범위 DPAPI로 보호해 PC에 저장합니다. ChatGPT 플랜과 모델 사용 가능 여부는 연결한 계정에 따라 결정됩니다.

## 확인

```powershell
node --test host/test/*.test.mjs extension-tests/*.test.cjs
node extension-tests/vivaldi-smoke.mjs
node extension-tests/vivaldi-smoke.mjs --dom
```

두 번째 검사는 호스트 설치 후 임시 Vivaldi 프로필에서 우클릭 메뉴 등록과 로컬 호스트 연결을 확인합니다. 기본 경로와 다른 곳에 Vivaldi를 설치했다면 뒤에 `vivaldi.exe`의 전체 경로를 인수로 전달합니다. 세 번째 검사는 Chrome에서 모의 번역 응답으로 선택 영역과 페이지 번역의 표시 및 복구를 확인합니다. 실제 번역을 확인하려면 본인 계정으로 로그인하고, 일반 페이지에서 짧은 글을 선택해 번역합니다.

## 라이선스

이 프로젝트의 코드는 [MIT 라이선스](LICENSE)로 제공됩니다. ChatGPT 계정 연결과 플랜 사용에는 별도로 [Sign in with ChatGPT 약관](https://openai.com/policies/sign-in-with-chatgpt-terms/)이 적용됩니다.

### 관련 문서

[확장 명세서](docs/superpowers/specs/2026-11-28-siwc-vivaldi-translation-design.md) · [SIWC 등록 및 로그인](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) · [SIWC 모델 및 추론](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
