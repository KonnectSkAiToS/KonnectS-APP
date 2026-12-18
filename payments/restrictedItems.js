// Server copy of konnects/src/lib/restrictedItems.ts (the payment server can't import the app's
// TypeScript). lib.test.js fails if the two lists drift apart: change both together.
const RULES = [
  { category: 'alcohol', label: 'Alcohol', terms: ['alcohol', 'alcoholic', 'vodka', 'whisky', 'whiskey', 'tequila', 'lager', 'bottle of wine', 'bottles of wine', 'case of wine', 'case of beer', 'crate of beer', 'prosecco', 'champagne bottle'] },
  { category: 'tobacco', label: 'Tobacco, vapes and nicotine', terms: ['cigarette', 'cigarettes', 'cigar', 'cigars', 'tobacco', 'rolling tobacco', 'vape', 'vapes', 'vape pen', 'e-liquid', 'e liquid', 'nicotine', 'shisha'] },
  { category: 'weapons', label: 'Weapons and knives', terms: ['firearm', 'firearms', 'shotgun', 'rifle', 'air rifle', 'air pistol', 'pistol', 'handgun', 'ammunition', 'ammo', 'bullets', 'crossbow', 'taser', 'stun gun', 'pepper spray', 'cs spray', 'knuckle duster', 'knuckleduster', 'flick knife', 'butterfly knife', 'zombie knife', 'machete', 'samurai sword', 'knife', 'knives', 'blade', 'blades'] },
  { category: 'drugs', label: 'Drugs and medicines', terms: ['prescription', 'prescription only', 'cannabis', 'cocaine', 'ketamine', 'mdma', 'codeine', 'diazepam', 'tramadol', 'xanax', 'viagra', 'steroids', 'nitrous oxide', 'laughing gas', 'nos canisters'] },
  { category: 'other', label: 'Fireworks, lottery tickets and solvents', terms: ['firework', 'fireworks', 'lottery ticket', 'lottery tickets', 'scratchcard', 'scratch card', 'butane gas refill', 'lighter refill'] },
];

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ -]/g, '[\\s-]+');
const COMPILED = RULES.map(r => ({ ...r, re: new RegExp(`(^|[^a-z0-9])(${r.terms.map(escape).join('|')})(?=$|[^a-z0-9])`, 'i') }));

function restrictedItemMatch(...texts) {
  const text = texts.filter(t => typeof t === 'string' && t).join(' \n ');
  for (const r of COMPILED) {
    const m = r.re.exec(text);
    if (m) return { category: r.category, label: r.label, term: m[2].toLowerCase() };
  }
  return null;
}

module.exports = { RULES, restrictedItemMatch };
