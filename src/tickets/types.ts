import type { Machine } from '../sim/machine.ts';
export type Level = 'easy' | 'medium' | 'hard';
export interface Ticket {
  id: string; subject: string; level: Level; company: string; url: string;
  from: { name: string; role: string }; body: string;
  /** Questions you can ask, and what they say. */
  ask: { q: string; a: string; who?: string }[];
  hints: [string, string, string];
  build(now?: () => number): Machine;
  break(m: Machine): void;
  /** Is it really fixed? If not, what the client sees. Never says what's wrong, only what they notice. */
  check(m: Machine): { ok: boolean; says: string };
  causes: string[]; right: number;
  /** The practice ticket the tutorial uses. Not in the list, no points. */
  tutorial?: boolean;
  answer: { what: string; fix: string; learn: string; report: string };
}
