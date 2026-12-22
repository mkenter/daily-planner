// Adapted from Take-Up; see modules/daily-planner-chatgpt/LICENSE.
import { requireOptionalNativeModule } from 'expo';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { ChatGPTSession } from './session';
import { identityFailure } from './identity';
import { accountRequest } from './accountRequest';
import {
  ChatGPTError,
  issuer,
  timed,
  type Identity,
  type Requester,
} from './oauth';

interface NativeChatGPT {
  startCallback(id: string, state: string): Promise<string>;
  awaitCallback(id: string): Promise<string>;
  cancelIfWaiting(id: string): Promise<void>;
  closeCallback(id: string): Promise<void>;
  verifyIdToken(
    token: string,
    jwks: string,
    clientId: string,
    nonce: string | null,
    subject: string | null,
  ): Promise<Identity>;
}
const native =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<NativeChatGPT>('DailyPlannerChatGPT')
    : null;
export const chatGPTSupported = !!native;
const vaultKey = 'daily-planner.chatgpt.v1';
let pendingId: string | undefined;
const request: Requester = accountRequest(expoFetch as unknown as Requester);
const base64url = (value: string) =>
  value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function requireAndroid(): NativeChatGPT {
  if (!native)
    throw new ChatGPTError(
      'ChatGPT sign-in requires the new Daily Planner Android development build.',
    );
  return native;
}
export const chatGPTSession = new ChatGPTSession({
  read: () => SecureStore.getItemAsync(vaultKey),
  write: (value) => SecureStore.setItemAsync(vaultKey, value),
  uuid: () => Crypto.randomUUID(),
  crypto: {
    // Use the async native source: Expo's sync API can fall back to Math.random in a debugger.
    secret: async () =>
      Array.from(await Crypto.getRandomBytesAsync(32), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join(''),
    sha256: async (value) =>
      base64url(
        await Crypto.digestStringAsync(
          Crypto.CryptoDigestAlgorithm.SHA256,
          value,
          { encoding: Crypto.CryptoEncoding.BASE64 },
        ),
      ),
  },
  request,
  async authenticate(attempt, url) {
    const module = requireAndroid();
    const id = Crypto.randomUUID();
    pendingId = id;
    try {
      const redirect = await module.startCallback(id, attempt.state);
      if (pendingId !== id) throw new ChatGPTError('ChatGPT sign-in was cancelled. Try again.');
      const callback = module.awaitCallback(id);
      // Attach a rejection handler immediately, including when browser launch fails.
      const settled = callback.then(
        (value) => ({ value }),
        () => ({ value: undefined }),
      );
      await WebBrowser.openBrowserAsync(url(redirect), { showTitle: false });
      const result = await settled;
      if (!result.value)
        throw new ChatGPTError(
          'ChatGPT sign-in was cancelled or timed out. Try again.',
        );
      return result.value;
    } catch (error) {
      throw error instanceof ChatGPTError
        ? error
        : new ChatGPTError(
            'The ChatGPT sign-in browser could not complete. Try again.',
          );
    } finally {
      if (pendingId === id) pendingId = undefined;
      await module.closeCallback(id).catch(() => {});
    }
  },
  cancelAuthentication() {
    const id = pendingId;
    pendingId = undefined;
    if (id && native)
      void native.closeCallback(id).catch(() => {});
  },
  async verifyId(token, clientId, nonce, subject) {
    const module = requireAndroid();
    return timed(async (signal) => {
      const response = await request(
        `${issuer}/.well-known/openid-configuration`,
        { signal },
      );
      if (!response.ok)
        throw new ChatGPTError(
          `ChatGPT identity discovery was unavailable (HTTP ${response.status}). Retry sign-in when connected.`,
        );
      const metadata = await response.json().catch(() => null);
      if (
        !metadata ||
        metadata.issuer !== issuer ||
        !Array.isArray(metadata.id_token_signing_alg_values_supported) ||
        !metadata.id_token_signing_alg_values_supported.includes('RS256')
      )
        throw new ChatGPTError(
          'ChatGPT identity configuration could not be verified. Retry sign-in.',
        );
      const keysUrl = new URL(metadata.jwks_uri);
      if (keysUrl.origin !== issuer || keysUrl.username || keysUrl.password)
        throw new ChatGPTError(
          'ChatGPT identity configuration could not be verified. Retry sign-in.',
        );
      // Fetch current published keys for every token verification, including rotated key IDs.
      const responseKeys = await request(keysUrl.toString(), { signal });
      if (!responseKeys.ok)
        throw new ChatGPTError(
          `ChatGPT identity keys are unavailable (HTTP ${responseKeys.status}). Retry sign-in when connected.`,
        );
      // Reading the HTTP body is transport work, not a failed identity check.
      const keys = await responseKeys.text();
      try {
        return await module.verifyIdToken(
          token,
          keys,
          clientId,
          nonce ?? null,
          subject ?? null,
        );
      } catch (error) {
        throw identityFailure(error);
      }
    });
  },
});
