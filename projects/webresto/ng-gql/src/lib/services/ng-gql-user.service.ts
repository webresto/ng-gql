import {Inject, Injectable, Injector} from '@angular/core';
import {isValue} from '@axrl/common';
import Puzzle from 'crypto-puzzle';
import {
  BehaviorSubject,
  Observable,
  catchError,
  exhaustMap,
  firstValueFrom,
  map,
  of,
  shareReplay,
  switchMap,
} from 'rxjs';
import {
  AUTH_ATTEMPT_FRAGMENTS,
  AUTH_METHODS_FRAGMENTS,
  AuthAttempt,
  AuthMethods,
  AuthPurpose,
  AuthStep,
  Captcha,
  CaptchaJob,
  CaptchaTask,
  authCaptchaLabel,
  isBadCaptchaError,
  InputLocation,
  LoginPayload,
  OTPRequestPayload,
  OTPResponse,
  RegistrationPayload,
  RestorePasswordPayload,
  USER_FRAGMENTS,
  USER_LOCATION_FRAGMENTS,
  USER_ORDER_HYSTORY_FRAGMENTS,
  UpdateUserDataPayload,
  User,
  UserLocation,
  UserLocationResponse,
  UserOrderHystory,
  UserResponse,
  ValuesOrBoolean,
} from '../models';
import {NgGqlStoreService} from './ng-gql-storage.service';
import {NgGqlUserBusService} from './ng-gql-user-bus.service';
import {RequestService} from './request.service';

@Injectable()
export class NgGqlUserService {
  private readonly _user$ = this._storage.user.pipe(
    exhaustMap(user =>
      isValue(user)
        ? this._storage.user
        : this.getToken$().pipe(
            switchMap(token =>
              isValue(token)
                ? this._loadUser$().pipe(
                    switchMap(user => {
                      this.updateStorageUser(user);
                      return this._storage.user;
                    }),
                  )
                : this._storage.user,
            ),
          ),
    ),
    catchError(err => this._storage.user),
    shareReplay(1),
  );

  constructor(
    private _injector: Injector,
    private _storage: NgGqlStoreService,
    private _userBus: NgGqlUserBusService,
    @Inject(USER_ORDER_HYSTORY_FRAGMENTS)
    private _defaultUserOrderHystoryFragments: ValuesOrBoolean<UserOrderHystory>,
    @Inject(USER_FRAGMENTS)
    private _defaultUserFragments: ValuesOrBoolean<User>,
    @Inject(USER_LOCATION_FRAGMENTS)
    private _defaultuserLocationFragments: ValuesOrBoolean<UserLocation>,
  ) {}

  private get _requestService(): RequestService {
    return this._injector.get(RequestService);
  }

  updateStorageUser(newUser: User | null): void {
    this._storage.updateUser(newUser);
  }

  loadUserOrderHistory$(options: {skip: number; limit: number}): Observable<UserOrderHystory[]> {
    return this._storage.token.pipe(
      switchMap(token =>
        this._storage.orderHystory.pipe(
          exhaustMap(hystory => {
            if (isValue(token)) {
              if (hystory.length >= options.skip + options.limit) {
                return of(hystory.slice(0, options.skip + options.limit));
              } else {
                return this._requestService
                  .customQuery$<
                    UserOrderHystory,
                    'userOrderHistory',
                    {
                      skip: number;
                      limit: number;
                    }
                  >('userOrderHistory', this._defaultUserOrderHystoryFragments, {
                    skip: options.skip,
                    limit: options.limit,
                  })
                  .pipe(
                    switchMap(data => {
                      const result = Array.isArray(data.userOrderHistory)
                        ? data.userOrderHistory
                        : [data.userOrderHistory];
                      this._storage.updateOrderHystory(result);
                      return this._storage.orderHystory;
                    }),
                  );
              }
            } else {
              return of([]);
            }
          }),
        ),
      ),
    );
  }

  getUserLocations$(
    options: {
      skip: number;
      limit: number;
    },
    update: boolean = false,
  ): Observable<UserLocationResponse> {
    return this._storage.token.pipe(
      switchMap(token =>
        this._storage.userLocations.pipe(
          exhaustMap(data => {
            if (isValue(token)) {
              if (
                !update &&
                isValue(data) &&
                data.userLocation.length >= options.skip + options.limit
              ) {
                return of({
                  userLocationCount: data.userLocationCount,
                  userLocation: data.userLocation.slice(0, options.skip + options.limit),
                });
              } else {
                return this._getUserLocations(options);
              }
            } else {
              return of({
                userLocationCount: 0,
                userLocation: [],
              });
            }
          }),
        ),
      ),
    );
  }

  getUser$(): Observable<User | null> {
    return this._user$;
  }

  getToken$(): Observable<string | null> {
    return this._storage.token;
  }

  /** Добавляет блюдо в избранное */
  addDishFavor(dishId: string, loading?: BehaviorSubject<boolean>): Promise<boolean> {
    return this._userBus.emitToBus({
      type: 'AddDishFavor',
      payload: dishId,
      loading,
    });
  }

  /** Обновление данных о пользователе */
  updateUserData(
    data: UpdateUserDataPayload,
    loading?: BehaviorSubject<boolean>,
  ): Promise<UserResponse> {
    return this._userBus.emitToBus({
      type: 'UpdateUserData',
      payload: data,
      loading,
    });
  }

  captchaGetJob<T extends CaptchaTask>(
    label: string,
    loading?: BehaviorSubject<boolean>,
  ): Promise<CaptchaJob<T>> {
    return this._userBus.emitToBus({
      type: 'captchaGetJob',
      payload: {label},
      loading,
    });
  }

  async getCaptchaSolution(task: CaptchaTask): Promise<bigint> {
    return await Puzzle.solve(task);
  }

  registrationApp(
    data: RegistrationPayload,
    loading?: BehaviorSubject<boolean>,
  ): Promise<UserResponse> {
    return this._userBus.emitToBus({
      type: 'registrationApp',
      payload: data,
      loading,
    });
  }

  otpRequest(data: OTPRequestPayload, loading?: BehaviorSubject<boolean>): Promise<OTPResponse> {
    return this._userBus.emitToBus({
      type: 'OTPRequest',
      payload: data,
      loading,
    });
  }

  login(data: LoginPayload, loading?: BehaviorSubject<boolean>): Promise<UserResponse> {
    return this._userBus.emitToBus({
      type: 'login',
      payload: data,
      loading,
    });
  }

  restorePassword(
    data: RestorePasswordPayload,
    loading?: BehaviorSubject<boolean>,
  ): Promise<UserResponse> {
    return this._userBus.emitToBus({
      type: 'RestorePassword',
      payload: data,
      loading,
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Вход и подтверждения, версия 2 (authMethods → authStart → authSubmit / authStatus → authExchange).
  // Сам цикл (опрос, экраны) — на стороне приложения; здесь только операции сервера.
  // ---------------------------------------------------------------------------------------------

  /**
   * Способы входа для цели: провайдеры (identity) — сразу; с login — ещё и способы подтвердить
   * именно этот номер (их выбирают страна и оператор).
   */
  authMethods(purpose: AuthPurpose, login?: string | null): Promise<AuthMethods> {
    return firstValueFrom(
      this._requestService
        .customQuery$<AuthMethods, 'authMethods', {purpose: string; login?: string}>(
          'authMethods',
          AUTH_METHODS_FRAGMENTS,
          {purpose, login: login || undefined},
          {requiredFields: ['purpose'], fetchPolicy: 'no-cache'},
        )
        .pipe(map(data => data.authMethods as AuthMethods)),
    );
  }

  /**
   * Начинает попытку. Вход по номеру передаёт login (капча с меткой authStart:<login> решается здесь),
   * провайдер — только method. Цель, отличная от login, действует над аккаунтом текущего токена.
   */
  authStart(request: {
    purpose: AuthPurpose;
    method?: string | null;
    login?: string | null;
  }): Promise<AuthAttempt> {
    const start = (captcha?: Captcha) =>
      firstValueFrom(
        this._requestService
          .customMutation$<AuthAttempt, 'authStart', {purpose: string; method?: string; login?: string; captcha?: Captcha}>(
            'authStart',
            AUTH_ATTEMPT_FRAGMENTS,
            {
              purpose: request.purpose,
              method: request.method || undefined,
              login: request.login || undefined,
              captcha,
            },
            {requiredFields: ['purpose'], fieldsTypeMap: new Map([['captcha', 'Captcha']])},
          )
          .pipe(map(data => data.authStart)),
      );
    return request.login ? this._withCaptcha(authCaptchaLabel(request.login), start) : start();
  }

  /** Ответ на шаг (номер или код). Если шаг требует капчу — решается капча с меткой ответа. */
  authSubmit(request: {
    id: string;
    step: Pick<AuthStep, 'id' | 'captchaRequired'>;
    input: string;
  }): Promise<AuthAttempt> {
    const submit = (captcha?: Captcha) =>
      firstValueFrom(
        this._requestService
          .customMutation$<AuthAttempt, 'authSubmit', {id: string; stepId: string; input: string; captcha?: Captcha}>(
            'authSubmit',
            AUTH_ATTEMPT_FRAGMENTS,
            {id: request.id, stepId: request.step.id, input: request.input, captcha},
            {requiredFields: ['id', 'stepId', 'input'], fieldsTypeMap: new Map([['captcha', 'Captcha']])},
          )
          .pipe(map(data => data.authSubmit)),
      );
    return request.step.captchaRequired
      ? this._withCaptcha(authCaptchaLabel(request.input), submit)
      : submit();
  }

  /** Состояние попытки сейчас: опрашивается, пока пользователь в боте или звонит. Ничего не отправляет. */
  authStatus(id: string): Promise<AuthAttempt> {
    return firstValueFrom(
      this._requestService
        .customQuery$<AuthAttempt, 'authStatus', {id: string}>(
          'authStatus',
          AUTH_ATTEMPT_FRAGMENTS,
          {id},
          {requiredFields: ['id'], fetchPolicy: 'no-cache'},
        )
        .pipe(map(data => data.authStatus as AuthAttempt)),
    );
  }

  /** Код ещё раз (повторный звонок — новый шаг). */
  authResend(id: string): Promise<AuthAttempt> {
    return firstValueFrom(
      this._requestService
        .customMutation$<AuthAttempt, 'authResend', {id: string}>('authResend', AUTH_ATTEMPT_FRAGMENTS, {id}, {
          requiredFields: ['id'],
        })
        .pipe(map(data => data.authResend)),
    );
  }

  /** Другой способ подтвердить номер («другим способом»). */
  authSwitch(id: string, method: string): Promise<AuthAttempt> {
    return firstValueFrom(
      this._requestService
        .customMutation$<AuthAttempt, 'authSwitch', {id: string; method: string}>(
          'authSwitch',
          AUTH_ATTEMPT_FRAGMENTS,
          {id, method},
          {requiredFields: ['id', 'method']},
        )
        .pipe(map(data => data.authSwitch)),
    );
  }

  /**
   * Обменивает ticket завершённого входа на JWT и пользователя — и сохраняет их, как это делал login:
   * токен (action Authorization) и пользователь попадают в хранилище.
   */
  authExchange(ticket: string): Promise<UserResponse> {
    return firstValueFrom(
      this._requestService
        .customMutation$<UserResponse, 'authExchange', {ticket: string}>(
          'authExchange',
          {
            user: this._defaultUserFragments,
            message: {title: true, type: true, message: true},
            action: {type: true, data: true},
          } as ValuesOrBoolean<UserResponse>,
          {ticket},
          {requiredFields: ['ticket']},
        )
        .pipe(
          map(data => {
            const response = data.authExchange;
            const token = response.action?.type === 'Authorization' ? response.action.data?.token : null;
            if (isValue(response.user)) {
              this._storage.updateUser(response.user);
            }
            if (typeof token === 'string' && token) {
              this._storage.updateToken(token);
            }
            return response;
          }),
        ),
    );
  }

  /** Операция с решённой капчей метки; отказ "bad captcha" — ещё раз с новой задачей. */
  private async _withCaptcha<T>(label: string, operation: (captcha: Captcha) => Promise<T>): Promise<T> {
    const solved = async (): Promise<Captcha> => {
      const job = await this.captchaGetJob<CaptchaTask>(label);
      return {id: job.id, solution: String(await this.getCaptchaSolution(job.task))};
    };
    try {
      return await operation(await solved());
    } catch (error) {
      if (!isBadCaptchaError(error)) throw error;
      return operation(await solved());
    }
  }

  async logout(loading?: BehaviorSubject<boolean>): Promise<Response> {
    this._storage.updateToken(null);
    this._storage.updateUser(null);

    const reloadTimeout = setTimeout(() => {
      console.warn('Logout timeout exceeded, reloading page...');
      window.location.reload();
    }, 5000);

    try {
      const res = await this._userBus.emitToBus<'logout', null, Response>({
        type: 'logout',
        payload: null,
        loading,
      });
      clearTimeout(reloadTimeout);
      return res;
    } catch (error) {
      window.location.reload();
      throw error;
    }
  }

  async userDelete(otp: string, loading?: BehaviorSubject<boolean>): Promise<Response> {
    this._storage.updateToken(null);
    this._storage.updateUser(null);

    const res = await this._userBus.emitToBus<'userDelete', string, Response>({
      type: 'userDelete',
      payload: otp,
      loading,
    });
    return res;
  }

  /** Добавить адрес у пользователя */
  locationCreate(location: InputLocation, loading?: BehaviorSubject<boolean>): Promise<boolean> {
    return this._userBus.emitToBus<'locationCreate', InputLocation, boolean>({
      type: 'locationCreate',
      payload: location,
      loading,
    });
  }

  /** Удалить сохраненный у пользователя адрес */
  locationDelete(locationId: string, loading?: BehaviorSubject<boolean>): Promise<boolean> {
    return this._userBus.emitToBus<'locationDelete', string, boolean>({
      type: 'locationDelete',
      payload: locationId,
      loading,
    });
  }

  /** Установить адрес в качестве адреса по-умолчанию */
  locationSetIsDefault(locationId: string, loading?: BehaviorSubject<boolean>): Promise<boolean> {
    return this._userBus.emitToBus<'locationSetIsDefault', string, boolean>({
      type: 'locationSetIsDefault',
      payload: locationId,
      loading,
    });
  }

  private _loadUser$(): Observable<User | null> {
    return this._requestService
      .queryAndSubscribe('user', 'user', this._defaultUserFragments, 'id')
      .pipe(
        map(result => {
          console.log(result);
          return result[0] ?? null;
        }),
      );
  }

  private _getUserLocations(options: {
    skip: number;
    limit: number;
  }): Observable<UserLocationResponse> {
    return this._requestService
      .customQuery$<number, 'userLocationCount', {criteria: {}}>('userLocationCount', 1, {
        criteria: {},
      })
      .pipe(
        switchMap(data => {
          const userLocationCount = Array.isArray(data.userLocationCount)
            ? data.userLocationCount[0]
            : data.userLocationCount;
          return this._requestService
            .customQuery$('userLocation', this._defaultuserLocationFragments, options)
            .pipe(
              map(data => {
                const userLocation = Array.isArray(data.userLocation)
                  ? data.userLocation
                  : [data.userLocation];
                const result = {
                  userLocationCount,
                  userLocation,
                };
                this._storage.updateUserLocations(result);
                return result;
              }),
            );
        }),
      );
  }
}
