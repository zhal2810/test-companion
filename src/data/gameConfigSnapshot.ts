// Snapshot otoritatif dari gameConfig.getGameConfig -> items (diverifikasi ulang 2026-11-19).
// Dipakai sebagai data bawaan aplikasi; bisa di-refresh runtime lewat refreshGameConfig().
// IconComponent (ref React) sengaja dibuang karena tidak bisa diserialisasi.

export interface RawGameItem {
  type: string;
  code: string;
  rarity: string;
  productionPoints?: number;
  productionNeeds?: Record<string, number>;
  flatStats?: Record<string, number>;
  dynamicStats?: Record<string, number[]>;
  isConsumable?: boolean;
  isTradable?: boolean;
  iconImg?: string;
  usage?: string;
  skinSlot?: string;
  isDeposit?: boolean;
  climates?: string[];
}

export const GAME_CONFIG_ITEMS: Record<string, RawGameItem> = {
  limestone: { type: 'raw', code: 'limestone', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['moderate', 'arid'], isTradable: true },
  grain: { type: 'raw', code: 'grain', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['moderate', 'tropical'], isTradable: true },
  livestock: { type: 'raw', code: 'livestock', rarity: 'common', productionPoints: 20, isDeposit: true, climates: ['moderate', 'tropical'], isTradable: true },
  fish: { type: 'raw', code: 'fish', rarity: 'common', productionPoints: 40, isDeposit: true, climates: ['polar'], isTradable: true },
  iron: { type: 'raw', code: 'iron', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['moderate', 'arid', 'tropical', 'polar'], isTradable: true },
  coca: { type: 'raw', code: 'coca', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['tropical'], isTradable: true },
  lead: { type: 'raw', code: 'lead', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['moderate', 'arid', 'polar'], isTradable: true },
  petroleum: { type: 'raw', code: 'petroleum', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['moderate', 'arid', 'tropical'], isTradable: true },
  wood: { type: 'raw', code: 'wood', rarity: 'common', productionPoints: 1, isDeposit: true, climates: ['moderate', 'tropical', 'polar'], isTradable: true },
  concrete: { type: 'product', code: 'concrete', rarity: 'uncommon', productionPoints: 10, productionNeeds: { limestone: 10 }, isTradable: true },
  steel: { type: 'product', code: 'steel', rarity: 'uncommon', productionPoints: 10, productionNeeds: { iron: 10 }, isTradable: true },
  bread: { type: 'product', code: 'bread', rarity: 'uncommon', productionPoints: 10, productionNeeds: { grain: 10 }, flatStats: { healthRegenPercent: 10 }, isConsumable: true, isTradable: true, iconImg: 'bread.webp' },
  steak: { type: 'product', code: 'steak', rarity: 'rare', productionPoints: 20, productionNeeds: { livestock: 1 }, flatStats: { healthRegenPercent: 15 }, isConsumable: true, isTradable: true },
  cookedFish: { type: 'product', code: 'cookedFish', rarity: 'epic', productionPoints: 40, productionNeeds: { fish: 1 }, flatStats: { healthRegenPercent: 20 }, isConsumable: true, isTradable: true },
  lightAmmo: { type: 'product', code: 'lightAmmo', usage: 'ammo', skinSlot: 'lightAmmo', rarity: 'uncommon', productionPoints: 1, productionNeeds: { lead: 1 }, flatStats: { percentAttack: 10 }, isTradable: true },
  ammo: { type: 'product', code: 'ammo', usage: 'ammo', skinSlot: 'ammo', rarity: 'rare', productionPoints: 4, productionNeeds: { lead: 4 }, flatStats: { percentAttack: 20 }, isTradable: true },
  cocain: { type: 'product', code: 'cocain', rarity: 'epic', productionPoints: 200, productionNeeds: { coca: 200 }, flatStats: { percentAttack: 60, buffDurationHours: 8, debuffDurationHours: 15.5 }, isTradable: true },
  oil: { type: 'product', code: 'oil', rarity: 'uncommon', productionPoints: 1, productionNeeds: { petroleum: 1 }, isTradable: true },
  paper: { type: 'product', code: 'paper', rarity: 'uncommon', productionPoints: 1, productionNeeds: { wood: 1 }, isTradable: true },
  heavyAmmo: { type: 'product', code: 'heavyAmmo', usage: 'ammo', skinSlot: 'heavyAmmo', rarity: 'epic', productionPoints: 16, productionNeeds: { lead: 16 }, flatStats: { percentAttack: 40 }, isTradable: true },
  scraps: { type: 'product', code: 'scraps', rarity: 'rare', isTradable: true },
  knife: { type: 'weapon', code: 'knife', usage: 'weapon', skinSlot: 'knife', rarity: 'common', dynamicStats: { attack: [21, 40], criticalChance: [1, 5] } },
  gun: { type: 'weapon', code: 'gun', usage: 'weapon', skinSlot: 'gun', rarity: 'uncommon', dynamicStats: { attack: [51, 60], criticalChance: [6, 10] } },
  rifle: { type: 'weapon', code: 'rifle', usage: 'weapon', skinSlot: 'rifle', rarity: 'rare', dynamicStats: { attack: [71, 90], criticalChance: [11, 15] } },
  sniper: { type: 'weapon', code: 'sniper', usage: 'weapon', skinSlot: 'sniper', rarity: 'epic', dynamicStats: { attack: [101, 130], criticalChance: [16, 20] } },
  tank: { type: 'weapon', code: 'tank', usage: 'weapon', skinSlot: 'tank', rarity: 'legendary', dynamicStats: { attack: [141, 170], criticalChance: [26, 35] } },
  jet: { type: 'weapon', code: 'jet', usage: 'weapon', skinSlot: 'jet', rarity: 'mythic', dynamicStats: { attack: [221, 300], criticalChance: [41, 50] } },
  case1: { usage: 'case', type: 'case', code: 'case1', rarity: 'legendary', isTradable: true },
  case2: { usage: 'case', type: 'case', code: 'case2', rarity: 'mythic', isTradable: true },
  woodenCase: { usage: 'case', type: 'case', code: 'woodenCase', rarity: 'legendary', isTradable: false },
  helmet1: { type: 'equipment', code: 'helmet1', usage: 'helmet', skinSlot: 'helmet', rarity: 'common', iconImg: 'helmet.webp', dynamicStats: { criticalDamages: [1, 15] } },
  helmet2: { type: 'equipment', code: 'helmet2', usage: 'helmet', skinSlot: 'helmet', rarity: 'uncommon', iconImg: 'helmet.webp', dynamicStats: { criticalDamages: [16, 30] } },
  helmet3: { type: 'equipment', code: 'helmet3', usage: 'helmet', skinSlot: 'helmet', rarity: 'rare', iconImg: 'helmet.webp', dynamicStats: { criticalDamages: [31, 50] } },
  helmet4: { type: 'equipment', code: 'helmet4', usage: 'helmet', skinSlot: 'helmet', rarity: 'epic', iconImg: 'helmet.webp', dynamicStats: { criticalDamages: [71, 90] } },
  helmet5: { type: 'equipment', code: 'helmet5', usage: 'helmet', skinSlot: 'helmet', rarity: 'legendary', iconImg: 'helmet.webp', dynamicStats: { criticalDamages: [91, 110] } },
  helmet6: { type: 'equipment', code: 'helmet6', usage: 'helmet', skinSlot: 'helmet', rarity: 'mythic', iconImg: 'helmet.webp', dynamicStats: { criticalDamages: [121, 150] } },
  chest1: { type: 'equipment', code: 'chest1', usage: 'chest', skinSlot: 'chest', rarity: 'common', iconImg: 'chest.webp', dynamicStats: { armor: [1, 5] } },
  chest2: { type: 'equipment', code: 'chest2', usage: 'chest', skinSlot: 'chest', rarity: 'uncommon', iconImg: 'chest.webp', dynamicStats: { armor: [6, 10] } },
  chest3: { type: 'equipment', code: 'chest3', usage: 'chest', skinSlot: 'chest', rarity: 'rare', iconImg: 'chest.webp', dynamicStats: { armor: [11, 15] } },
  chest4: { type: 'equipment', code: 'chest4', usage: 'chest', skinSlot: 'chest', rarity: 'epic', iconImg: 'chest.webp', dynamicStats: { armor: [21, 30] } },
  chest5: { type: 'equipment', code: 'chest5', usage: 'chest', skinSlot: 'chest', rarity: 'legendary', iconImg: 'chest.webp', dynamicStats: { armor: [36, 50] } },
  chest6: { type: 'equipment', code: 'chest6', usage: 'chest', skinSlot: 'chest', rarity: 'mythic', iconImg: 'chest.webp', dynamicStats: { armor: [56, 70] } },
  boots1: { type: 'equipment', code: 'boots1', usage: 'boots', skinSlot: 'boots', rarity: 'common', iconImg: 'boots.webp', dynamicStats: { dodge: [1, 5] } },
  boots2: { type: 'equipment', code: 'boots2', usage: 'boots', skinSlot: 'boots', rarity: 'uncommon', iconImg: 'boots.webp', dynamicStats: { dodge: [6, 10] } },
  boots3: { type: 'equipment', code: 'boots3', usage: 'boots', skinSlot: 'boots', rarity: 'rare', iconImg: 'boots.webp', dynamicStats: { dodge: [11, 15] } },
  boots4: { type: 'equipment', code: 'boots4', usage: 'boots', skinSlot: 'boots', rarity: 'epic', iconImg: 'boots.webp', dynamicStats: { dodge: [21, 25] } },
  boots5: { type: 'equipment', code: 'boots5', usage: 'boots', skinSlot: 'boots', rarity: 'legendary', iconImg: 'boots.webp', dynamicStats: { dodge: [31, 40] } },
  boots6: { type: 'equipment', code: 'boots6', usage: 'boots', skinSlot: 'boots', rarity: 'mythic', iconImg: 'boots.webp', dynamicStats: { dodge: [51, 60] } },
  gloves1: { type: 'equipment', code: 'gloves1', usage: 'gloves', skinSlot: 'gloves', rarity: 'common', iconImg: 'gloves.webp', dynamicStats: { precision: [1, 5] } },
  gloves2: { type: 'equipment', code: 'gloves2', usage: 'gloves', skinSlot: 'gloves', rarity: 'uncommon', iconImg: 'gloves.webp', dynamicStats: { precision: [6, 10] } },
  gloves3: { type: 'equipment', code: 'gloves3', usage: 'gloves', skinSlot: 'gloves', rarity: 'rare', iconImg: 'gloves.webp', dynamicStats: { precision: [11, 15] } },
  gloves4: { type: 'equipment', code: 'gloves4', usage: 'gloves', skinSlot: 'gloves', rarity: 'epic', iconImg: 'gloves.webp', dynamicStats: { precision: [21, 25] } },
  gloves5: { type: 'equipment', code: 'gloves5', usage: 'gloves', skinSlot: 'gloves', rarity: 'legendary', iconImg: 'gloves.webp', dynamicStats: { precision: [31, 40] } },
  gloves6: { type: 'equipment', code: 'gloves6', usage: 'gloves', skinSlot: 'gloves', rarity: 'mythic', iconImg: 'gloves.webp', dynamicStats: { precision: [51, 60] } },
  pants1: { usage: 'pants', type: 'equipment', code: 'pants1', skinSlot: 'pants', rarity: 'common', iconImg: 'pants.webp', dynamicStats: { armor: [1, 5] } },
  pants2: { usage: 'pants', type: 'equipment', code: 'pants2', skinSlot: 'pants', rarity: 'uncommon', iconImg: 'pants.webp', dynamicStats: { armor: [6, 10] } },
  pants3: { usage: 'pants', type: 'equipment', code: 'pants3', skinSlot: 'pants', rarity: 'rare', iconImg: 'pants.webp', dynamicStats: { armor: [11, 15] } },
  pants4: { usage: 'pants', type: 'equipment', code: 'pants4', skinSlot: 'pants', rarity: 'epic', iconImg: 'pants.webp', dynamicStats: { armor: [21, 30] } },
  pants5: { usage: 'pants', type: 'equipment', code: 'pants5', skinSlot: 'pants', rarity: 'legendary', iconImg: 'pants.webp', dynamicStats: { armor: [36, 50] } },
  pants6: { usage: 'pants', type: 'equipment', code: 'pants6', skinSlot: 'pants', rarity: 'mythic', iconImg: 'pants.webp', dynamicStats: { armor: [56, 70] } },
  // Tools & Toolbox
  toolbox: { usage: 'case', type: 'case', code: 'toolbox', rarity: 'legendary', iconImg: 'toolbox.webp', isTradable: false },
  sickle1: { type: 'tool', code: 'sickle1', rarity: 'common', iconImg: 'sickle.webp', dynamicStats: { production: [3, 6] }, isTradable: false },
  sickle2: { type: 'tool', code: 'sickle2', rarity: 'uncommon', iconImg: 'sickle.webp', dynamicStats: { production: [7, 12] }, isTradable: false },
  sickle3: { type: 'tool', code: 'sickle3', rarity: 'rare', iconImg: 'sickle.webp', dynamicStats: { production: [13, 20] }, isTradable: false },
  sickle4: { type: 'tool', code: 'sickle4', rarity: 'epic', iconImg: 'sickle.webp', dynamicStats: { production: [21, 30] }, isTradable: false },
  sickle5: { type: 'tool', code: 'sickle5', rarity: 'legendary', iconImg: 'sickle.webp', dynamicStats: { production: [31, 45] }, isTradable: false },
  sickle6: { type: 'tool', code: 'sickle6', rarity: 'mythic', iconImg: 'sickle.webp', dynamicStats: { production: [46, 65] }, isTradable: false },
  pickaxe1: { type: 'tool', code: 'pickaxe1', rarity: 'common', iconImg: 'pickaxe.webp', dynamicStats: { production: [3, 6] }, isTradable: false },
  pickaxe2: { type: 'tool', code: 'pickaxe2', rarity: 'uncommon', iconImg: 'pickaxe.webp', dynamicStats: { production: [7, 12] }, isTradable: false },
  pickaxe3: { type: 'tool', code: 'pickaxe3', rarity: 'rare', iconImg: 'pickaxe.webp', dynamicStats: { production: [13, 20] }, isTradable: false },
  pickaxe4: { type: 'tool', code: 'pickaxe4', rarity: 'epic', iconImg: 'pickaxe.webp', dynamicStats: { production: [21, 30] }, isTradable: false },
  pickaxe5: { type: 'tool', code: 'pickaxe5', rarity: 'legendary', iconImg: 'pickaxe.webp', dynamicStats: { production: [31, 45] }, isTradable: false },
  pickaxe6: { type: 'tool', code: 'pickaxe6', rarity: 'mythic', iconImg: 'pickaxe.webp', dynamicStats: { production: [46, 65] }, isTradable: false },
  skillet1: { type: 'tool', code: 'skillet1', rarity: 'common', iconImg: 'skillet.webp', dynamicStats: { production: [3, 6] }, isTradable: false },
  skillet2: { type: 'tool', code: 'skillet2', rarity: 'uncommon', iconImg: 'skillet.webp', dynamicStats: { production: [7, 12] }, isTradable: false },
  skillet3: { type: 'tool', code: 'skillet3', rarity: 'rare', iconImg: 'skillet.webp', dynamicStats: { production: [13, 20] }, isTradable: false },
  skillet4: { type: 'tool', code: 'skillet4', rarity: 'epic', iconImg: 'skillet.webp', dynamicStats: { production: [21, 30] }, isTradable: false },
  skillet5: { type: 'tool', code: 'skillet5', rarity: 'legendary', iconImg: 'skillet.webp', dynamicStats: { production: [31, 45] }, isTradable: false },
  skillet6: { type: 'tool', code: 'skillet6', rarity: 'mythic', iconImg: 'skillet.webp', dynamicStats: { production: [46, 65] }, isTradable: false },
  hammer1: { type: 'tool', code: 'hammer1', rarity: 'common', iconImg: 'hammer.webp', dynamicStats: { production: [3, 6] }, isTradable: false },
  hammer2: { type: 'tool', code: 'hammer2', rarity: 'uncommon', iconImg: 'hammer.webp', dynamicStats: { production: [7, 12] }, isTradable: false },
  hammer3: { type: 'tool', code: 'hammer3', rarity: 'rare', iconImg: 'hammer.webp', dynamicStats: { production: [13, 20] }, isTradable: false },
  hammer4: { type: 'tool', code: 'hammer4', rarity: 'epic', iconImg: 'hammer.webp', dynamicStats: { production: [21, 30] }, isTradable: false },
  hammer5: { type: 'tool', code: 'hammer5', rarity: 'legendary', iconImg: 'hammer.webp', dynamicStats: { production: [31, 45] }, isTradable: false },
  hammer6: { type: 'tool', code: 'hammer6', rarity: 'mythic', iconImg: 'hammer.webp', dynamicStats: { production: [46, 65] }, isTradable: false },
  flask1: { type: 'tool', code: 'flask1', rarity: 'common', iconImg: 'flask.webp', dynamicStats: { production: [3, 6] }, isTradable: false },
  flask2: { type: 'tool', code: 'flask2', rarity: 'uncommon', iconImg: 'flask.webp', dynamicStats: { production: [7, 12] }, isTradable: false },
  flask3: { type: 'tool', code: 'flask3', rarity: 'rare', iconImg: 'flask.webp', dynamicStats: { production: [13, 20] }, isTradable: false },
  flask4: { type: 'tool', code: 'flask4', rarity: 'epic', iconImg: 'flask.webp', dynamicStats: { production: [21, 30] }, isTradable: false },
  flask5: { type: 'tool', code: 'flask5', rarity: 'legendary', iconImg: 'flask.webp', dynamicStats: { production: [31, 45] }, isTradable: false },
  flask6: { type: 'tool', code: 'flask6', rarity: 'mythic', iconImg: 'flask.webp', dynamicStats: { production: [46, 65] }, isTradable: false },
  caliper1: { type: 'tool', code: 'caliper1', rarity: 'common', iconImg: 'caliper.webp', dynamicStats: { production: [3, 6] }, isTradable: false },
  caliper2: { type: 'tool', code: 'caliper2', rarity: 'uncommon', iconImg: 'caliper.webp', dynamicStats: { production: [7, 12] }, isTradable: false },
  caliper3: { type: 'tool', code: 'caliper3', rarity: 'rare', iconImg: 'caliper.webp', dynamicStats: { production: [13, 20] }, isTradable: false },
  caliper4: { type: 'tool', code: 'caliper4', rarity: 'epic', iconImg: 'caliper.webp', dynamicStats: { production: [21, 30] }, isTradable: false },
  caliper5: { type: 'tool', code: 'caliper5', rarity: 'legendary', iconImg: 'caliper.webp', dynamicStats: { production: [31, 45] }, isTradable: false },
  caliper6: { type: 'tool', code: 'caliper6', rarity: 'mythic', iconImg: 'caliper.webp', dynamicStats: { production: [46, 65] }, isTradable: false },
};

export const GAME_CONFIG_ITEM_CODES = Object.keys(GAME_CONFIG_ITEMS);