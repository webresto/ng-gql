import type {ValuesOrBoolean} from '../values-or-boolean';

/**
 * Вход и подтверждения сервера, версия 2 (graphql: resolvers/auth.ts).
 *
 * Один цикл для любого способа: authMethods → authStart → шаг (authSubmit для кода,
 * опрос authStatus для бота / звонка / редиректа) → done с ticket → authExchange (JWT).
 * Экран рисуется по шагу, который прислал сервер: новый способ входа — новый тип шага, а не новый API.
 * Старые OTPRequest / login сервер больше не поддерживает.
 */

/**
 * provider_dialog — бот мессенджера (clientPayload: ссылка), redirect — redirectUrl,
 * enter_phone, enter_code — ячейки по codeLength, dial_number — позвонить на dialNumber, await_signal — ждать.
 */
export type AuthStepType =
  | 'provider_dialog'
  | 'redirect'
  | 'enter_phone'
  | 'enter_code'
  | 'dial_number'
  | 'await_signal';

export interface AuthStep {
  /** версия шага: отправляется обратно с ответом, устаревший шаг сервер отклоняет (stale_step) */
  id: string;
  type: AuthStepType | string;
  /** сколько ячеек рисовать — не 6 по умолчанию */
  codeLength: number | null;
  /** подсказка сервера под шагом, уже переведённая */
  hint: string | null;
  dialNumber: string | null;
  redirectUrl: string | null;
  /** provider_dialog: ссылка на бота (url / deepLink / link), QR, параметры виджета */
  clientPayload: Record<string, unknown> | null;
  expiresInSeconds: number | null;
  /** ответ требует решённой капчи с меткой authStart:<ответ> */
  captchaRequired: boolean;
}

/** started | awaiting_user | done | failed | expired | superseded */
export type AuthStatus = 'started' | 'awaiting_user' | 'done' | 'failed' | 'expired' | 'superseded';

/** Одна попытка входа или подтверждения: каждый ответ сервера перерисовывает экран. */
export interface AuthAttempt {
  id: string;
  status: AuthStatus | string;
  /** null, когда попытка закончилась */
  step: AuthStep | null;
  /** done: одноразовый результат для authExchange */
  ticket: string | null;
  /** маскированный номер: +7 ••• ••• 42-88 */
  phoneHint: string | null;
  /** adapter:offer, который ведёт попытку */
  method: string | null;
  /** другие способы, на которые можно переключиться (authSwitch) */
  availableMethods: string[];
  /** через сколько секунд можно отправить код ещё раз */
  nextAttemptAfterSeconds: number;
  /** сколько неверных кодов осталось */
  attemptsLeft: number | null;
  /** wrong_code | code_locked | expired | stale_step | phone_mismatch | send_failed | rate_limited | switch_limit | country_not_allowed … */
  failReason: string | null;
}

/** Способ войти (identity: провайдер — Telegram, MAX, …) или подтвердить номер (phone_proof: SMS, звонок). */
export interface AuthMethod {
  /** adapter:offer — для authStart и authSwitch */
  method: string;
  adapter: string;
  offer: string;
  kind: 'identity' | 'phone_proof' | string;
  /** identity: oauth2 | oidc | bot_dialog | signed_widget | email_link */
  flow: string | null;
  /** phone_proof: enter_code | dial_number | await_signal */
  mode: string | null;
  canVerifyPhone: boolean;
  title: string;
  hint: string | null;
  iconUrl: string | null;
  buttonColor: string | null;
  buttonTextColor: string | null;
  sortOrder: number | null;
}

/** Кнопки провайдеров (не зависят от номера) и способы подтвердить номер (для введённого номера). */
export interface AuthMethods {
  identity: AuthMethod[];
  proof: AuthMethod[];
  /** false — только провайдеры, поля телефона нет вообще */
  phoneLoginAvailable: boolean;
}

/**
 * Цель подтверждения: login — вход; verify:delete_account и другие verify:* — действие над аккаунтом токена.
 */
export type AuthPurpose =
  | 'login'
  | 'link'
  | 'verify:phone'
  | 'verify:phone_change'
  | 'verify:delete_account'
  | 'verify:link_identity'
  | 'verify:unlink_identity'
  | (string & {});

export const AUTH_METHOD_FRAGMENTS: ValuesOrBoolean<AuthMethod> = {
  method: true,
  adapter: true,
  offer: true,
  kind: true,
  flow: true,
  mode: true,
  canVerifyPhone: true,
  title: true,
  hint: true,
  iconUrl: true,
  buttonColor: true,
  buttonTextColor: true,
  sortOrder: true,
};

export const AUTH_METHODS_FRAGMENTS: ValuesOrBoolean<AuthMethods> = {
  identity: AUTH_METHOD_FRAGMENTS,
  proof: AUTH_METHOD_FRAGMENTS,
  phoneLoginAvailable: true,
};

export const AUTH_ATTEMPT_FRAGMENTS: ValuesOrBoolean<AuthAttempt> = {
  id: true,
  status: true,
  step: {
    id: true,
    type: true,
    codeLength: true,
    hint: true,
    dialNumber: true,
    redirectUrl: true,
    clientPayload: true,
    expiresInSeconds: true,
    captchaRequired: true,
  },
  ticket: true,
  phoneHint: true,
  method: true,
  availableMethods: true,
  nextAttemptAfterSeconds: true,
  attemptsLeft: true,
  failReason: true,
};

/** номер так, как сервер ключует вход: цифры вместе с кодом страны ("79001234567") */
export function authLoginOf(phone: {code?: string | null; number?: string | null}): string {
  return `${phone.code ?? ''}${phone.number ?? ''}`.replace(/\D/g, '');
}

/** метка капчи для authStart / authSubmit, как её проверяет сервер */
export function authCaptchaLabel(login: string): string {
  return `authStart:${login.replace(/\D/g, '')}`;
}

/** сервер отклонил капчу ("bad captcha"): задача потеряна (перезапуск, другой процесс) или решена неверно */
export function isBadCaptchaError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : JSON.stringify(error ?? '');
  return /bad captcha/i.test(text);
}

/** ссылка шага провайдера: redirectUrl или ссылка бота из clientPayload */
export function authProviderLink(step: Pick<AuthStep, 'clientPayload' | 'redirectUrl'> | null | undefined): string | null {
  if (!step) return null;
  if (step.redirectUrl) return step.redirectUrl;
  const payload = step.clientPayload;
  const link = payload?.['url'] ?? payload?.['deepLink'] ?? payload?.['link'];
  return typeof link === 'string' && link ? link : null;
}
