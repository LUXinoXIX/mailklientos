// Akcie nad správami pre pravidlá a rýchle kroky: presun, prečítané, vlajka, kategória, pripnutie, archív, odstránenie.
import type { AccountConfig } from '../core/account';
import { PIN_KEYWORD, ruleMatches, type Rule, type RuleAction } from '../core/settings';
import * as cache from './cache';
import { log } from './diagnostics';
import * as offline from './offline';

/** Vykoná akcie postupne; presun/archív/odstránenie ukončia reťaz (správa už v priečinku nie je). */
export async function applyActions(acc: AccountConfig, folder: string, uids: number[], actions: RuleAction[]) {
  for (const a of actions) {
    switch (a.type) {
      case 'read':
        await offline.apply(acc, folder, uids, { kind: 'flags', seen: true });
        break;
      case 'unread':
        await offline.apply(acc, folder, uids, { kind: 'flags', seen: false });
        break;
      case 'flag':
        await offline.apply(acc, folder, uids, { kind: 'flags', flagged: true });
        break;
      case 'category':
        if (a.category) await offline.apply(acc, folder, uids, { kind: 'keywords', add: [a.category], remove: [] });
        break;
      case 'pin':
        await offline.apply(acc, folder, uids, { kind: 'keywords', add: [PIN_KEYWORD], remove: [] });
        break;
      case 'move':
        if (a.folder && a.folder !== folder) {
          await offline.apply(acc, folder, uids, { kind: 'move', dest: a.folder });
          return;
        }
        break;
      case 'archive':
        await offline.apply(acc, folder, uids, { kind: 'archive' });
        return;
      case 'delete':
        await offline.apply(acc, folder, uids, { kind: 'delete' });
        return;
    }
  }
}

/** Spustí pravidlá na zadané správy (nové v Doručenej pošte alebo „Spustiť teraz“). Vráti počet správ, na ktoré sa použili. */
export async function runRules(
  acc: AccountConfig,
  folder: string,
  rules: Rule[],
  msgs: Array<{ uid: number; from: string; to: string; subject: string }>,
): Promise<number> {
  const active = rules.filter((r) => r.enabled && (!r.accountId || r.accountId === acc.id) && r.actions.length);
  if (!active.length) return 0;
  let hits = 0;
  for (const m of msgs) {
    for (const r of active) {
      if (!ruleMatches(r, m)) continue;
      hits++;
      try {
        await applyActions(acc, folder, [m.uid], r.actions);
      } catch (e) {
        log(`pravidlo „${r.name}“ zlyhalo`, String((e as Error)?.message ?? e));
      }
      if (r.stop || r.actions.some((x) => ['move', 'archive', 'delete'].includes(x.type))) break;
    }
  }
  return hits;
}

/** „Spustiť pravidlá teraz“ na uložených správach priečinka. */
export async function runRulesOnFolder(acc: AccountConfig, folder: string, rules: Rule[]) {
  const list = cache.cachedList(acc.id, folder, 500);
  const msgs = list.map((m) => ({ uid: m.uid, from: `${m.fromName} ${m.fromAddress}`, to: cache.recipientsOf(acc.id, folder, m.uid), subject: m.subject }));
  return runRules(acc, folder, rules, msgs);
}
