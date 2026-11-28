// Daftar item yang dikenal slash command Discord dan worker sinyal otomatis.
// Satu sumber supaya /item, /turnover, dan cron sinyal tidak beda watchlist.

export function itemName(code: string): string {
  return code
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export const ITEM_CHOICES: { code: string; name: string }[] = [
  'ammo', 'bread', 'case1', 'case2', 'coca', 'cocain', 'concrete', 'cookedFish',
  'fish', 'grain', 'heavyAmmo', 'iron', 'lead', 'lightAmmo', 'limestone',
  'livestock', 'oil', 'paper', 'petroleum', 'scraps', 'steak', 'steel', 'wood',
].map((code) => ({ code, name: itemName(code) }));
