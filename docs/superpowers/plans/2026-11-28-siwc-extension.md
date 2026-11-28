# Vivaldi SIWC 번역 확장 구현 계획

명세는 docs/superpowers/specs/2026-11-28-siwc-vivaldi-translation-design.md v0.3을 따른다.

## 브라우저 확장

- 확장 전용 디렉터리 extension/에 MV3, 우클릭 메뉴, 페이지 및 선택 번역, 페이지 진행 UI와 복구, 계정·모델·목표 언어·프롬프트 설정을 구현한다.
- 실제 브라우저 입력과 목 응답으로 대상 수집, 인라인 보존, 취소·복구 및 설정을 확인한다.
- 테스트는 Chromium API와 네이티브 호스트 연결 경계에서 외부 호출을 대체한다.

## Windows SIWC 호스트

- host/에 Node.js 표준 라이브러리 기반 Native Messaging 호스트, 공식 로그인/플랜 사용, 계정 관리, 카탈로그 조회, 취소 가능한 번역 연결을 구현한다.
- 토큰은 사용자 범위 Windows DPAPI로 보호한다. 설치 스크립트는 브라우저에 네이티브 호스트를 등록한다.
- 프로토콜, 승인 없는 요청 차단, 완료 응답 검증을 테스트한다. 번역용 계정으로 인증하고 실제 번역을 완료하는 확인은 계정 동의 이후 가능하다.

## Native Messaging 계약

호스트 이름은 com.siwc.translate이다. 요청은 {id,type,...}, 결과는 {id,ok:true,data} 또는 {id,ok:false,error:{code,message}}이다. id는 호출 측이 생성한 문자열이다.

- status → {accounts:[{id,email,label}],activeAccountId,planEnabled}. 로그아웃 상태의 activeAccountId는 null이다.
- signIn(accountId 선택) → status와 같은 데이터. 브라우저 인증 후 응답한다. accountId 생략은 새 계정 연결이다.
- switchAccount(accountId), signOut(accountId 기본값 현재 계정) → status와 같은 데이터. 원격 폐지 미확인 시 warning을 추가한다.
- models(accountId 기본값 현재 계정) → {models:[{slug,displayName}]}. 카탈로그의 표시 가능한 항목을 반환한다.
- translate(accountId,model,targetLanguage,prompt,mode,units) → {units:[{id,text}]}. mode는 selection 또는 page이다. units는 {id,text} 목록이며 페이지 배치에는 구조를 위한 선택적 blockId 문자열을 포함할 수 있다.
- cancel(requestId) → {}. requestId는 취소할 호스트 요청 id다.
