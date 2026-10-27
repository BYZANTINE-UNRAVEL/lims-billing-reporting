import { Injectable } from '@angular/core';
import { ConfirmDialogTone } from './confirm-dialog.component';

export type UiDialogRequest = {
  title: string;
  message: string;
  details?: string;
  tone?: ConfirmDialogTone;
  confirmText?: string;
  cancelText?: string;
  showCancel?: boolean;
  /** When set, shows an input field and resolves with the entered text (or null if cancelled). */
  promptLabel?: string;
  promptValue?: string;
  promptPlaceholder?: string;
};

type DialogHandler = (options: UiDialogRequest) => Promise<boolean | string | null>;

/**
 * App-wide confirm / alert / prompt — uses the in-app ConfirmDialog host (never window.confirm / alert / prompt).
 */
@Injectable({ providedIn: 'root' })
export class UiDialogService {
  private handler: DialogHandler | null = null;

  /** Called once from AppComponent when the confirm dialog host is ready. */
  register(handler: DialogHandler) {
    this.handler = handler;
  }

  confirm(options: UiDialogRequest): Promise<boolean> {
    return this.run(options).then((v) => v === true);
  }

  alert(options: Omit<UiDialogRequest, 'showCancel'> & { confirmText?: string }): Promise<boolean> {
    return this.confirm({
      ...options,
      showCancel: false,
      confirmText: options.confirmText || 'OK',
      tone: options.tone || 'info'
    });
  }

  /** Returns trimmed string on OK, or null if cancelled / empty. */
  prompt(options: UiDialogRequest & { promptLabel?: string }): Promise<string | null> {
    return this.run({
      ...options,
      showCancel: true,
      confirmText: options.confirmText || 'Add',
      cancelText: options.cancelText || 'Cancel',
      tone: options.tone || 'info',
      promptLabel: options.promptLabel || options.title || 'Value',
      promptValue: options.promptValue || '',
      promptPlaceholder: options.promptPlaceholder || ''
    }).then((v) => {
      if (typeof v !== 'string') return null;
      const text = v.trim();
      return text || null;
    });
  }

  private run(options: UiDialogRequest): Promise<boolean | string | null> {
    if (!this.handler) {
      console.error('[UiDialogService] No dialog host registered. Falling back to false.');
      return Promise.resolve(false);
    }
    return this.handler(options);
  }
}
