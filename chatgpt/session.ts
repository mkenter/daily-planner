// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import {
  ChatGPTError,
  IdentityValidationError,
  TokenError,
  authorizationUrl,
  hasPlanAccess,
  prepareAttempt,
  safeMessage,
  scopes,
  timed,
  tokenRequest,
  validateCallback,
  vaultSchema,
  type Account,
  type Attempt,
  type Credentials,
  type Identity,
  type RandomSource,
  type Requester,
  type Vault,
} from './oauth';
import { discoverModels, type Model } from './api';
import { inferenceModel } from './policy';

export interface SessionDependencies {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  uuid(): string;
  crypto: RandomSource;
  authenticate(
    attempt: Attempt,
    url: (redirect: string) => string,
  ): Promise<string>;
  cancelAuthentication(): void;
  verifyId(
    token: string,
    clientId: string,
    nonce?: string,
    subject?: string,
  ): Promise<Identity>;
  request: Requester;
}
export interface SessionSnapshot {
  ready: boolean;
  busy: boolean;
  signingIn: boolean;
  accounts: { key: string; label: string; signedIn: boolean }[];
  active?: string;
  connected: boolean;
  planAccess: boolean;
  models: Model[];
  model?: string;
  error: string;
}

/** Credentials never enter React state, SQLite, draft provenance, or diagnostics. */
export class ChatGPTSession {
  private vault?: Vault;
  private dirty = false;
  private stopped = false;
  private epoch = 0;
  private provisionalClient?: { clientId: string };
  private authentication?: AbortController;
  private queue: Promise<unknown> = Promise.resolve();
  private requests = new Set<AbortController>();
  private listeners = new Set<() => void>();
  private snapshot: SessionSnapshot = {
    ready: false,
    busy: false,
    signingIn: false,
    accounts: [],
    connected: false,
    planAccess: false,
    models: [],
    error: '',
  };
  constructor(private dependencies: SessionDependencies) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(changes: Partial<SessionSnapshot> = {}) {
    const active = this.vault?.accounts.find(
      (account) => account.clientId === this.vault?.active,
    );
    this.snapshot = {
      ...this.snapshot,
      accounts:
        this.vault?.accounts.map((account, index) => ({
          key: account.clientId,
          label: `${account.email ?? account.name ?? 'ChatGPT account'} · ${index + 1}`,
          signedIn: !!account.credentials,
        })) ?? [],
      active: active?.clientId,
      connected:
        !!active?.credentials &&
        active.credentials.verified !== false &&
        !this.stopped &&
        !this.dirty,
      planAccess:
        !!active?.credentials?.accessToken &&
        hasPlanAccess(active.credentials.scopes),
      model: active?.model,
      ...changes,
    };
    this.listeners.forEach((listener) => listener());
  }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }
  private async persist() {
    this.dirty = true;
    try {
      await this.dependencies.write(JSON.stringify(this.vault));
      this.dirty = false;
    } catch {
      throw new ChatGPTError(
        'ChatGPT credentials could not be saved securely. Retry before making another request; reconnect if the app was restarted.',
      );
    } finally {
      this.publish();
    }
  }
  async restore() {
    return this.exclusive(async () => {
      this.publish({ busy: true, error: '' });
      try {
        // A failed write may contain rotated or removed credentials in memory.
        // Retry that write before reading to avoid reviving stale credentials.
        if (this.dirty && this.vault) {
          await this.persist();
          this.publish({ ready: true });
          return;
        }
        const raw = await this.dependencies.read();
        this.vault =
          raw === null
            ? { version: 1, host: this.dependencies.uuid(), accounts: [] }
            : vaultSchema.parse(JSON.parse(raw));
        if (raw === null) await this.persist();
        else this.dirty = false;
        this.publish({ ready: true });
      } catch {
        // Never replace unreadable credentials (or touch the separate journal).
        this.publish({
          ready: false,
          error:
            'Secure ChatGPT storage is unavailable. Retry unlocking the device and opening the account screen.',
        });
      } finally {
        this.publish({ busy: false });
      }
    });
  }
  private active(): Account {
    const account = this.vault?.accounts.find(
      (value) => value.clientId === this.vault?.active,
    );
    if (!account)
      throw new ChatGPTError(
        'Continue with ChatGPT in the account screen first.',
      );
    return account;
  }
  private async credentials(): Promise<{
    account: Account;
    credentials: Credentials & { accessToken: string };
  }> {
    if (this.stopped)
      throw new ChatGPTError('ChatGPT is signed out. Reconnect your account.');
    if (this.dirty) await this.persist();
    const account = this.active();
    let credentials = account.credentials;
    if (!credentials)
      throw new ChatGPTError(
        'Reconnect your ChatGPT account before generating.',
      );
    if (credentials.verified === false) {
      try {
        await this.dependencies.verifyId(
          credentials.idToken,
          account.clientId,
          undefined,
          account.subject,
        );
        credentials.verified = true;
        await this.persist();
      } catch (error) {
        if (error instanceof IdentityValidationError) {
          account.credentials = undefined;
          await this.persist();
        }
        throw error;
      }
    }
    if (!hasPlanAccess(credentials.scopes)) {
      throw new ChatGPTError(
        'Signed in, but ChatGPT plan usage is not enabled. Enable plan access in the account screen.',
      );
    }
    if (credentials.expiresAt <= Date.now() + 60_000) {
      if (!credentials.refreshToken)
        throw new ChatGPTError(
          'ChatGPT authorization has expired. Reconnect your account.',
        );
      try {
        const token = await timed((signal) =>
          tokenRequest(
            this.dependencies.request,
            {
              grant_type: 'refresh_token',
              client_id: account.clientId,
              refresh_token: credentials!.refreshToken!,
            },
            signal,
          ),
        );
        credentials = {
          accessToken: token.access_token,
          refreshToken: token.refresh_token ?? credentials.refreshToken,
          idToken: token.id_token ?? credentials.idToken,
          scopes:
            token.scope === undefined
              ? credentials.scopes
              : scopes(token.scope),
          expiresAt: Date.now() + token.expires_in * 1000,
          verified: !token.id_token,
        };
        // Retain the rotated set in memory if disk persistence fails. Never reuse its predecessor.
        account.credentials = credentials;
        await this.persist();
        if (token.id_token) {
          await this.dependencies.verifyId(
            token.id_token,
            account.clientId,
            undefined,
            account.subject,
          );
          credentials.verified = true;
          await this.persist();
        }
      } catch (error) {
        if (
          (error instanceof TokenError && error.terminal) ||
          error instanceof IdentityValidationError
        ) {
          account.credentials = undefined;
          await this.persist();
        }
        this.publish({ error: safeMessage(error) });
        throw error;
      }
    }
    if (!hasPlanAccess(credentials.scopes) || !credentials.accessToken) {
      throw new ChatGPTError(
        'Signed in, but ChatGPT plan usage is not enabled. Enable plan access in the account screen.',
      );
    }
    return {
      account,
      credentials: { ...credentials, accessToken: credentials.accessToken },
    };
  }
  async signIn(key?: string, consent = false) {
    if (this.snapshot.busy || !this.snapshot.ready) return;
    const authentication = new AbortController();
    this.authentication = authentication;
    this.publish({ busy: true, signingIn: true, error: '' });
    return this.exclusive(async () => {
      if (!this.vault) return;
      this.stopRequests();
      let stage: 'prepare' | 'browser' | 'exchange' | 'identity' = 'prepare';
      try {
        const previous = this.vault.accounts.find(
          (account) => account.clientId === key,
        );
        const attempt = await prepareAttempt(
          this.dependencies.crypto,
          previous ?? this.provisionalClient,
        );
        if (authentication.signal.aborted)
          throw new ChatGPTError('ChatGPT sign-in was cancelled. Try again.');
        stage = 'browser';
        const callback = await this.dependencies.authenticate(
          attempt,
          (redirect) => {
            attempt.redirect = redirect;
            return authorizationUrl(
              `urn:uuid:${this.vault!.host}`,
              attempt,
              {
                idToken: previous?.credentials?.idToken,
                email: previous?.email,
              },
              consent,
            );
          },
        );
        const { clientId, code } = validateCallback(callback, attempt);
        if (authentication.signal.aborted)
          throw new ChatGPTError('ChatGPT sign-in was cancelled. Try again.');
        if (!previous) this.provisionalClient = { clientId };
        stage = 'exchange';
        const token = await timed(
          (signal) =>
            tokenRequest(
              this.dependencies.request,
              {
                grant_type: 'authorization_code',
                client_id: clientId,
                code,
                code_verifier: attempt.verifier,
                redirect_uri: attempt.redirect,
              },
              signal,
            ),
          30_000,
          authentication.signal,
        );
        if (!token.id_token)
          throw new ChatGPTError(
            'ChatGPT did not return a verifiable identity. Try signing in again.',
          );
        stage = 'identity';
        const identity = await this.dependencies.verifyId(
          token.id_token,
          clientId,
          attempt.nonce,
          attempt.subject,
        );
        if (authentication.signal.aborted)
          throw new ChatGPTError('ChatGPT sign-in was cancelled. Try again.');
        const credentials: Credentials = {
          accessToken: token.access_token,
          refreshToken: token.refresh_token,
          idToken: token.id_token,
          scopes: scopes(token.scope ?? ''),
          expiresAt: Date.now() + token.expires_in * 1000,
        };
        const existing = this.vault.accounts.find(
          (account) => account.clientId === clientId,
        );
        if (existing && existing.subject !== identity.subject)
          throw new ChatGPTError(
            'The ChatGPT account did not match the selected registration. Sign in again.',
          );
        const account: Account = {
          ...identity,
          clientId,
          credentials,
          model: existing?.model,
        };
        if (existing)
          this.vault.accounts = this.vault.accounts.map((value) =>
            value.clientId === clientId ? account : value,
          );
        else this.vault.accounts.push(account);
        this.vault.active = clientId;
        this.provisionalClient = undefined;
        this.stopped = false;
        await this.persist();
        this.publish({ models: [] });
      } catch (error) {
        this.publish({
          error: authentication.signal.aborted
            ? 'ChatGPT sign-in was cancelled. Try again.'
            : error instanceof ChatGPTError
              ? error.message
              : {
                  prepare:
                    'Could not prepare secure ChatGPT sign-in. Reload the Android development app and retry.',
                  browser:
                    'ChatGPT browser sign-in could not finish. Try again.',
                  exchange:
                    'ChatGPT browser authorization finished, but credential exchange could not complete. Check your connection and sign in again.',
                  identity:
                    'ChatGPT browser authorization finished, but identity verification could not complete. Check your connection and retry sign-in.',
                }[stage],
        });
      } finally {
        if (this.authentication === authentication)
          this.authentication = undefined;
        this.publish({ busy: false, signingIn: false });
      }
    });
  }
  cancelSignIn() {
    this.authentication?.abort();
    this.dependencies.cancelAuthentication();
  }
  private stopRequests() {
    this.epoch++;
    this.requests.forEach((request) => request.abort());
  }
  async selectAccount(key: string) {
    this.stopRequests();
    return this.exclusive(async () => {
      if (!this.vault?.accounts.some((account) => account.clientId === key))
        return;
      this.vault.active = key;
      this.stopped = false;
      await this.persist();
      this.publish({ models: [], error: '' });
    });
  }
  async selectModel(slug: string) {
    return this.exclusive(async () => {
      if (!this.snapshot.models.some((model) => model.slug === slug)) return;
      this.active().model = slug;
      await this.persist();
      this.publish();
    });
  }
  async refreshModels() {
    if (this.snapshot.busy) return;
    this.publish({ busy: true, error: '' });
    try {
      await this.exclusive(async () => {
        const { account, credentials } = await this.credentials();
        const models = await timed((signal) =>
          discoverModels(
            this.dependencies.request,
            credentials.accessToken,
            signal,
          ),
        );
        if (!models.length)
          throw new ChatGPTError(
            'No ChatGPT models are available for this account. Check plan access.',
          );
        const model = inferenceModel(models);
        if (account.model !== model.slug) {
          account.model = model.slug;
          await this.persist();
        }
        this.publish({ models });
      });
    } catch (error) {
      this.publish({ error: safeMessage(error) });
    } finally {
      this.publish({ busy: false });
    }
  }
  async authorized<T>(
    work: (token: string, model: string, signal: AbortSignal) => Promise<T>,
  ) {
    const epoch = this.epoch;
    const controller = new AbortController();
    this.requests.add(controller);
    try {
      const { credentials, account, model } = await this.exclusive(async () => {
        const value = await this.credentials();
        const models = await timed((signal) =>
          discoverModels(
            this.dependencies.request,
            value.credentials.accessToken,
            signal,
          ), 30_000, controller.signal,
        );
        const model = inferenceModel(models);
        value.account.model = model.slug;
        await this.persist();
        this.publish({ models });
        return { ...value, model: model.slug };
      });
      if (epoch !== this.epoch || controller.signal.aborted || this.stopped)
        throw new ChatGPTError(
          'ChatGPT generation was cancelled. Your transcript and earlier draft are retained.',
        );
      const result = await work(
        credentials.accessToken,
        model,
        controller.signal,
      );
      if (
        epoch !== this.epoch ||
        controller.signal.aborted ||
        account.clientId !== this.vault?.active
      )
        throw new ChatGPTError(
          'ChatGPT generation was cancelled. Your transcript and earlier draft are retained.',
        );
      return result;
    } catch (error) {
      if (!controller.signal.aborted && error instanceof ChatGPTError)
        throw error;
      throw new ChatGPTError(
        controller.signal.aborted
          ? 'ChatGPT generation was cancelled. Your transcript and earlier draft are retained.'
          : safeMessage(error),
      );
    } finally {
      this.requests.delete(controller);
    }
  }
  cancelGeneration() {
    this.stopRequests();
  }
  async signOut() {
    this.stopped = true;
    this.stopRequests();
    this.cancelSignIn();
    this.publish({ connected: false, busy: true, error: '' });
    return this.exclusive(async () => {
      let revoked = false;
      try {
        const account = this.active();
        const token = account.credentials?.refreshToken ?? account.credentials?.accessToken;
        const tokenType = account.credentials?.refreshToken ? 'refresh_token' : 'access_token';
        if (token) {
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              revoked = await timed(async (signal) => {
                const metadata = await this.dependencies.request(
                  'https://auth.openai.com/.well-known/openid-configuration',
                  { signal },
                );
                const config = await metadata.json();
                if (!metadata.ok || config.issuer !== 'https://auth.openai.com')
                  return false;
                const endpoint = new URL(config.revocation_endpoint);
                if (
                  endpoint.origin !== 'https://auth.openai.com' ||
                  endpoint.username ||
                  endpoint.password
                )
                  return false;
                const response = await this.dependencies.request(
                  endpoint.toString(),
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams({
                      token,
                      token_type_hint: tokenType,
                      client_id: account.clientId,
                    }).toString(),
                    signal,
                  },
                );
                return response.status === 200;
              }, 10_000);
              if (revoked) break;
            } catch {
              /* Local cleanup must still happen after a network failure. */
            }
            if (attempt === 0)
              await new Promise((resolve) => setTimeout(resolve, 500));
          }
        } else revoked = !account.credentials && !this.dirty;
        account.credentials = undefined;
        await this.persist();
        this.publish({
          models: [],
          error: revoked
            ? ''
            : 'Signed out on this device. Remote revocation was not confirmed. Disconnect Daily Planner in ChatGPT settings to end remote access.',
        });
      } catch {
        this.publish({
          error:
            'Secure sign-out could not be saved. Requests are stopped. Retry sign-out before closing the app.',
        });
      } finally {
        this.publish({ busy: false });
      }
    });
  }
}
