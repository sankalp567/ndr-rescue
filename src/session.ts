import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { config } from './config.ts';
import { hash } from './tenants.ts';

/** `guest` is a random id for a visitor without the password. */
export interface Session { name: string; guest?: string; until: number }
const HOURS = 12;
export const same = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

/** Who is using the site, kept in a signed cookie. A new password signs everyone out. */
export function sessions(password: string) {
  const sign = (body: string) => createHmac('sha256', `${config.appSecret}|${password}|ops-session`).update(body).digest('base64url');
  const cookie = (value: string, age: number) => `ops=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;
  return {
    read(req: FastifyRequest): Session | null {
      const [body, mac] = (req.headers.cookie?.match(/(?:^|;\s*)ops=([\w.-]+)/)?.[1] ?? '').split('.');
      if (!body || !mac || !same(mac, sign(body))) return null;
      const s: Session = JSON.parse(Buffer.from(body, 'base64url').toString());
      return s.until > Date.now() && ['string', 'undefined'].includes(typeof s.guest) ? s : null; // visitors' first cookies had no id
    },
    cookie(s: Omit<Session, 'until'>): string {
      const body = Buffer.from(JSON.stringify({ ...s, until: Date.now() + HOURS * 3600_000 })).toString('base64url');
      return cookie(`${body}.${sign(body)}`, HOURS * 3600);
    },
    end: () => cookie('', 0),
  };
}
export type Sessions = ReturnType<typeof sessions>;
