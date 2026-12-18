/**
 * Items KonnectS does not allow on the Marketplace or in Shop & Drop: age-restricted goods (a peer
 * seller or driver cannot run a Challenge 25 check), weapons, drugs and medicines, and other goods UK
 * law restricts. Matching is on whole words and phrases, so everyday words like "ginger", "wine
 * glasses", "glue gun" or "weed killer" are not caught. It is a first filter, not the only one:
 * people can still report listings, and support can hide them.
 */
export type RestrictedCategory = 'alcohol' | 'tobacco' | 'weapons' | 'drugs' | 'other';

const RULES: { category: RestrictedCategory; label: string; terms: string[] }[] = [
  { category: 'alcohol', label: 'Alcohol', terms: ['alcohol', 'alcoholic', 'vodka', 'whisky', 'whiskey', 'tequila', 'lager', 'bottle of wine', 'bottles of wine', 'case of wine', 'case of beer', 'crate of beer', 'prosecco', 'champagne bottle'] },
  { category: 'tobacco', label: 'Tobacco, vapes and nicotine', terms: ['cigarette', 'cigarettes', 'cigar', 'cigars', 'tobacco', 'rolling tobacco', 'vape', 'vapes', 'vape pen', 'e-liquid', 'e liquid', 'nicotine', 'shisha'] },
  { category: 'weapons', label: 'Weapons and knives', terms: ['firearm', 'firearms', 'shotgun', 'rifle', 'air rifle', 'air pistol', 'pistol', 'handgun', 'ammunition', 'ammo', 'bullets', 'crossbow', 'taser', 'stun gun', 'pepper spray', 'cs spray', 'knuckle duster', 'knuckleduster', 'flick knife', 'butterfly knife', 'zombie knife', 'machete', 'samurai sword', 'knife', 'knives', 'blade', 'blades'] },
  { category: 'drugs', label: 'Drugs and medicines', terms: ['prescription', 'prescription only', 'cannabis', 'cocaine', 'ketamine', 'mdma', 'codeine', 'diazepam', 'tramadol', 'xanax', 'viagra', 'steroids', 'nitrous oxide', 'laughing gas', 'nos canisters'] },
  { category: 'other', label: 'Fireworks, lottery tickets and solvents', terms: ['firework', 'fireworks', 'lottery ticket', 'lottery tickets', 'scratchcard', 'scratch card', 'butane gas refill', 'lighter refill'] },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ -]/g, '[\\s-]+');
const COMPILED = RULES.map((r) => ({ ...r, re: new RegExp(`(^|[^a-z0-9])(${r.terms.map(escape).join('|')})(?=$|[^a-z0-9])`, 'i') }));

/** The restricted category a piece of text mentions, or null. */
export function restrictedItemMatch(...texts: (string | null | undefined)[]): { category: RestrictedCategory; label: string; term: string } | null {
  const text = texts.filter(Boolean).join(' \n ');
  for (const r of COMPILED) {
    const m = r.re.exec(text);
    if (m) return { category: r.category, label: r.label, term: m[2].toLowerCase() };
  }
  return null;
}

/** A sentence for a form error, or null when the text is fine. */
export function restrictedItemProblem(...texts: (string | null | undefined)[]): string | null {
  const m = restrictedItemMatch(...texts);
  return m ? `${m.label} can't be listed on KonnectS ("${m.term}"). If this is something else, describe it without that word.` : null;
}
