import { ChatGPTError } from './oauth';

interface CallbackModule {
  startCallback(id: string, state: string): Promise<string>;
  awaitCallback(id: string): Promise<string>;
  closeCallback(id: string): Promise<void>;
}

/** Coordinates browser startup with cancellation, including native startup in flight. */
export class BrowserAuthentication {
  private pendingId?: string;
  constructor(private module: CallbackModule, private openBrowser: (url: string) => Promise<unknown>) {}

  async authenticate(id: string, state: string, url: (redirect: string) => string): Promise<string> {
    this.pendingId = id;
    try {
      const redirect = await this.module.startCallback(id, state);
      if (this.pendingId !== id) throw new ChatGPTError('ChatGPT sign-in was cancelled. Try again.');
      const settled = this.module.awaitCallback(id).then(
        (value) => ({ value }),
        () => ({ value: undefined }),
      );
      await this.openBrowser(url(redirect));
      const result = await settled;
      if (!result.value) throw new ChatGPTError('ChatGPT sign-in was cancelled or timed out. Try again.');
      return result.value;
    } catch (error) {
      throw error instanceof ChatGPTError ? error : new ChatGPTError('The ChatGPT sign-in browser could not complete. Try again.');
    } finally {
      if (this.pendingId === id) this.pendingId = undefined;
      await this.module.closeCallback(id).catch(() => {});
    }
  }

  cancel() {
    const id = this.pendingId;
    this.pendingId = undefined;
    if (id) void this.module.closeCallback(id).catch(() => {});
  }
}
