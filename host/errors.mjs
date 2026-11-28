const messages = {
  invalid_request: '번역 요청 형식이 올바르지 않습니다.',
  not_signed_in: 'ChatGPT 계정을 연결해 주세요.',
  plan_not_enabled: 'ChatGPT 플랜 사용을 승인해 주세요.',
  account_changed: '연결 계정이 변경되었습니다. 새로 시작해 주세요.',
  model_unavailable: '선택한 모델이나 추론 설정을 사용할 수 없습니다. 설정에서 모델을 다시 선택해 주세요.',
  network_error: 'OpenAI에 연결할 수 없습니다. 연결을 확인하고 다시 시도해 주세요.',
  stream_interrupted: '번역 응답이 완료되기 전에 연결이 끊겼습니다.',
  invalid_translation: '번역 응답을 페이지에 적용할 수 없습니다. 다시 시도해 주세요.',
  cancelled: '요청을 취소했습니다.',
  auth_in_progress: '이미 진행 중인 로그인 창을 확인해 주세요.',
  auth_denied: 'ChatGPT 로그인 또는 플랜 승인이 취소되었습니다.',
  auth_timeout: 'ChatGPT 로그인 시간이 초과되었습니다.',
  auth_failed: 'ChatGPT 로그인에 실패했습니다.',
  auth_required: 'ChatGPT 계정을 다시 연결해 주세요.',
  credential_error: 'Windows 로컬 계정 데이터를 열 수 없습니다.',
  subscription_sharing_usage_limit_exceeded: 'ChatGPT 플랜 사용량 한도에 도달했습니다.',
  subscription_sharing_user_not_eligible: '선택한 계정 또는 작업 공간에서 ChatGPT 플랜을 사용할 수 없습니다.',
  subscription_sharing_usage_unavailable: 'ChatGPT 플랜 사용량을 일시적으로 확인할 수 없습니다.',
  service_error: 'OpenAI 요청을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  internal_error: '로컬 번역 프로그램에서 오류가 발생했습니다.',
};

export class AppError extends Error {
  constructor(code) {
    super(messages[code] ?? messages.service_error);
    this.code = code;
  }
}

export function providerError(error = {}, status) {
  if (typeof error?.code === 'string' && Object.hasOwn(messages, error.code) &&
      error.code.startsWith('subscription_sharing_')) return new AppError(error.code);
  if (status === 401) return new AppError('auth_required');
  if (error?.param === 'model' || error?.param?.startsWith?.('reasoning') ||
      ['model_not_found', 'subscription_sharing_unsupported_model'].includes(error?.code)) {
    return new AppError('model_unavailable');
  }
  return new AppError('service_error');
}
