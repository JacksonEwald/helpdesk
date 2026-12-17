// Points, par times and ranks.
import type { Level } from './tickets/types.ts';
export const BASE: Record<Level, number> = { easy: 500, medium: 1000, hard: 2000 };
export const PAR: Record<Level, number> = { easy: 10, medium: 20, hard: 40 };
export const RANKS: [number, string][] = [[0, 'Trainee'], [400, 'Support Tech'], [1200, 'Technician'], [2200, 'Systems Engineer'], [6000, 'Senior Engineer'], [10000, 'Incident Commander']];
export const rank = (points: number) => [...RANKS].reverse().find(r => points >= r[0])![1];
export interface Score { total: number; lines: [string, string][] }
export function score(o: { level: Level; seconds: number; hints: number; cause: boolean; report: string; relaxed: boolean; tries: number }): Score {
  const lines: [string, string][] = [[`${o.level[0].toUpperCase() + o.level.slice(1)} ticket`, String(BASE[o.level])]];
  let x = BASE[o.level];
  const times = (f: number, why: string) => { x *= f; lines.push([why, `×${f.toFixed(2).replace(/0$/, '')}`]); };
  const over = Math.max(0, o.seconds / 60 - PAR[o.level]);
  if (o.relaxed) lines.push(['Relaxed mode, no clock', '×1.0']); else if (over > 0) times(Math.max(0.5, 1 - 0.02 * Math.ceil(over)), `${Math.ceil(over)} min over the ${PAR[o.level]} min target`); else lines.push([`Inside the ${PAR[o.level]} min target`, '×1.0']);
  if (o.hints) times(1 - 0.15 * o.hints, `${o.hints} hint${o.hints > 1 ? 's' : ''}`);
  if (o.tries > 1) times(Math.max(0.8, 1 - 0.05 * (o.tries - 1)), `Told the client it was fixed ${o.tries - 1} time${o.tries > 2 ? 's' : ''} too early`);
  if (!o.cause) times(0.6, 'Fixed, but the real cause was missed');
  if (o.report.trim().length >= 120) times(1.1, 'Wrote the client a proper report');
  return { total: Math.round(x / 5) * 5, lines };
}
