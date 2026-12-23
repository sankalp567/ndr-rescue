import { waitUntil } from '@vercel/functions';

/** Work that goes on after the reply is sent. On Vercel the app would otherwise be paused at that moment. */
export function background(work: Promise<unknown>): void {
  if (process.env.VERCEL) waitUntil(work); else void work;
}
