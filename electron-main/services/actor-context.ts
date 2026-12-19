import { AsyncLocalStorage } from 'node:async_hooks';

/** Who is doing the current work. Set by the main process around each IPC call, never by the renderer. */
export interface Actor { id: number | null; name: string; }

export const actorContext = new AsyncLocalStorage<Actor | null>();
export function currentActor(): Actor | null { return actorContext.getStore() || null; }
