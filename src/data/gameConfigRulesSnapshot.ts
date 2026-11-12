// Snapshot aturan resmi dari gameConfig.getGameConfig (diambil 2026-11-07).
// Sumber: game_config_official.json. Items ada di gameConfigSnapshot.ts.
// Regenerate file ini bila ada update aturan dari API WarEra.

export const GAME_CONFIG_RULES = {
  "user": {
    "maxHunger": 10,
    "maxEnergy": 100,
    "maxConstructionPoints": 30,
    "dailyXp": 100,
    "isInactiveAfterDays": 3,
    "fieldsToPopulate": "_id avatar username infos country skills currentValues leveling isActive buffs dates avatarUrl createdAt rankings militaryRank stats.damagesCount",
    "dailyReward": {
      "xp": 50,
      "money": 10,
      "case1": 1
    },
    "constructionEnergyCost": 10,
    "xpPerAction": 10,
    "energyCostPerAction": 10,
    "resetSkillsCostPerPoint": 0.5,
    "resetSkillDaysCooldown": 7,
    "skillPresets": {
      "nonPremiumMax": 3,
      "premiumMax": 10
    },
    "takeControlCooldownInDays": 1,
    "citizenshipDaysCooldown": 30,
    "canTakeControlAtLevel": 25,
    "regenDividedBy": 10,
    "marketMinLevel": 5,
    "featureUnlockLevels": {
      "market": 5,
      "managerJob": 10,
      "mu": 5,
      "party": 15,
      "produceAll": 7,
      "craft": 7,
      "openAllCases": 7,
      "bulkDismantle": 7,
      "workforceChart": 15,
      "fightSkills": 10
    },
    "equipmentSets": {
      "nonPremiumMax": 1,
      "premiumMax": 5
    },
    "kits": {
      "nonPremiumMax": 6,
      "premiumMax": 30
    },
    "donationMinLevel": 5,
    "chatSlowmode": {
      "liftedAtLevel": 15,
      "duplicateWindowSeconds": 600,
      "tiers": [
        {
          "minLevel": 1,
          "cooldownSeconds": 30,
          "maxPerHour": 20,
          "newDirectPerDay": 3
        },
        {
          "minLevel": 5,
          "cooldownSeconds": 15,
          "maxPerHour": 40,
          "newDirectPerDay": 5
        },
        {
          "minLevel": 10,
          "cooldownSeconds": 5,
          "maxPerHour": 120,
          "newDirectPerDay": 10
        }
      ]
    },
    "activeCitizenMinLevel": 10,
    "prestige": {
      "enabled": true,
      "enabledLevel": 50,
      "xpPenalty": 65000,
      "xpMultiplierPercent": 50,
      "xpMultiplierPerLevelPercent": 10,
      "skillBonusLevels": 1
    }
  },
  "skills": {
    "energy": {
      "levels": {
        "0": {
          "value": 100,
          "totalCost": 0,
          "isABar": true,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 110,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 120,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 130,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 140,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 150,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 160,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 170,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 180,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 190,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 200,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    },
    "stamina": {
      "levels": {
        "0": {
          "value": 100,
          "totalCost": 0,
          "isABar": true,
          "unlockAtLevel": 1
        }
      }
    },
    "health": {
      "levels": {
        "0": {
          "value": 100,
          "totalCost": 0,
          "isABar": true,
          "unlockAtLevel": 5
        },
        "1": {
          "value": 110,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 5
        },
        "2": {
          "value": 120,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 5
        },
        "3": {
          "value": 130,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 5
        },
        "4": {
          "value": 140,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 5
        },
        "5": {
          "value": 150,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 5
        },
        "6": {
          "value": 160,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 5
        },
        "7": {
          "value": 170,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 5
        },
        "8": {
          "value": 180,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 5
        },
        "9": {
          "value": 190,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 5
        },
        "10": {
          "value": 200,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 5
        }
      }
    },
    "hunger": {
      "levels": {
        "0": {
          "value": 4,
          "totalCost": 0,
          "isABar": true,
          "unlockAtLevel": 10
        },
        "1": {
          "value": 5,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 10
        },
        "2": {
          "value": 6,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 10
        },
        "3": {
          "value": 7,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 10
        },
        "4": {
          "value": 8,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 10
        },
        "5": {
          "value": 9,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 10
        },
        "6": {
          "value": 10,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 10
        },
        "7": {
          "value": 11,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 10
        },
        "8": {
          "value": 12,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 10
        },
        "9": {
          "value": 13,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 10
        },
        "10": {
          "value": 14,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 10
        }
      }
    },
    "attack": {
      "levels": {
        "0": {
          "value": 100,
          "totalCost": 0,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 125,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 150,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 175,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 200,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 225,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 250,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 275,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 300,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 325,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 350,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    },
    "companies": {
      "levels": {
        "0": {
          "value": 2,
          "totalCost": 0,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 3,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 4,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 5,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 6,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 7,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 8,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 9,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 10,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 11,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 12,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    },
    "production": {
      "levels": {
        "0": {
          "value": 30,
          "totalCost": 0,
          "isABar": true,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 33,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 36,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 39,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 42,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 45,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 48,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 51,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 54,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 57,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 60,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    },
    "criticalChance": {
      "skillOverflow": "criticalDamages",
      "skillOverflowValue": 4,
      "levels": {
        "0": {
          "value": 10,
          "totalCost": 0,
          "unlockAtLevel": 5
        },
        "1": {
          "value": 15,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 5
        },
        "2": {
          "value": 20,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 5
        },
        "3": {
          "value": 25,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 5
        },
        "4": {
          "value": 30,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 5
        },
        "5": {
          "value": 35,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 5
        },
        "6": {
          "value": 40,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 5
        },
        "7": {
          "value": 45,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 5
        },
        "8": {
          "value": 50,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 5
        },
        "9": {
          "value": 55,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 5
        },
        "10": {
          "value": 60,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 5
        }
      }
    },
    "criticalDamages": {
      "levels": {
        "0": {
          "value": 100,
          "totalCost": 0,
          "unlockAtLevel": 10
        },
        "1": {
          "value": 120,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 10
        },
        "2": {
          "value": 140,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 10
        },
        "3": {
          "value": 160,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 10
        },
        "4": {
          "value": 180,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 10
        },
        "5": {
          "value": 200,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 10
        },
        "6": {
          "value": 220,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 10
        },
        "7": {
          "value": 240,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 10
        },
        "8": {
          "value": 260,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 10
        },
        "9": {
          "value": 280,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 10
        },
        "10": {
          "value": 300,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 10
        }
      }
    },
    "armor": {
      "softCap": 40,
      "levels": {
        "0": {
          "value": 0,
          "totalCost": 0,
          "unlockAtLevel": 5
        },
        "1": {
          "value": 6,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 5
        },
        "2": {
          "value": 12,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 5
        },
        "3": {
          "value": 18,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 5
        },
        "4": {
          "value": 24,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 5
        },
        "5": {
          "value": 30,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 5
        },
        "6": {
          "value": 36,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 5
        },
        "7": {
          "value": 42,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 5
        },
        "8": {
          "value": 48,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 5
        },
        "9": {
          "value": 54,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 5
        },
        "10": {
          "value": 60,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 5
        }
      }
    },
    "precision": {
      "skillOverflow": "attack",
      "skillOverflowValue": 4,
      "levels": {
        "0": {
          "value": 50,
          "totalCost": 0,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 55,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 60,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 65,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 70,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 75,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 80,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 85,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 90,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 95,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 100,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    },
    "dodge": {
      "softCap": 40,
      "levels": {
        "0": {
          "value": 0,
          "totalCost": 0,
          "unlockAtLevel": 10
        },
        "1": {
          "value": 4,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 10
        },
        "2": {
          "value": 8,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 10
        },
        "3": {
          "value": 12,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 10
        },
        "4": {
          "value": 16,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 10
        },
        "5": {
          "value": 20,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 10
        },
        "6": {
          "value": 24,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 10
        },
        "7": {
          "value": 28,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 10
        },
        "8": {
          "value": 32,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 10
        },
        "9": {
          "value": 36,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 10
        },
        "10": {
          "value": 40,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 10
        }
      }
    },
    "lootChance": {
      "levels": {
        "0": {
          "value": 5,
          "totalCost": 0,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 7,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 9,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 11,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 13,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 15,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 17,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 19,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 21,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 23,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 25,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    },
    "management": {
      "levels": {
        "0": {
          "value": 1,
          "totalCost": 0,
          "unlockAtLevel": 1
        },
        "1": {
          "value": 2,
          "totalCost": 1,
          "cost": 1,
          "unlockAtLevel": 1
        },
        "2": {
          "value": 3,
          "totalCost": 3,
          "cost": 2,
          "unlockAtLevel": 1
        },
        "3": {
          "value": 4,
          "totalCost": 6,
          "cost": 3,
          "unlockAtLevel": 1
        },
        "4": {
          "value": 5,
          "totalCost": 10,
          "cost": 4,
          "unlockAtLevel": 1
        },
        "5": {
          "value": 6,
          "totalCost": 15,
          "cost": 5,
          "unlockAtLevel": 1
        },
        "6": {
          "value": 7,
          "totalCost": 21,
          "cost": 6,
          "unlockAtLevel": 1
        },
        "7": {
          "value": 8,
          "totalCost": 28,
          "cost": 7,
          "unlockAtLevel": 1
        },
        "8": {
          "value": 9,
          "totalCost": 36,
          "cost": 8,
          "unlockAtLevel": 1
        },
        "9": {
          "value": 10,
          "totalCost": 45,
          "cost": 9,
          "unlockAtLevel": 1
        },
        "10": {
          "value": 11,
          "totalCost": 55,
          "cost": 10,
          "unlockAtLevel": 1
        }
      }
    }
  },
  "battle": {
    "locationGateEnabled": false,
    "roundsToWin": 2,
    "maxRounds": 15,
    "pointsToWinRound": 300,
    "tickPoints": {
      "1": 1,
      "100": 2,
      "200": 3,
      "300": 4,
      "400": 5,
      "500": 6
    },
    "healthCost": 10,
    "countryOrderBonusPercent": 10,
    "muOrderBonusPercent": 10,
    "allianceDamagesBonusPercent": 10,
    "enemyDamagesBonusPercent": 10,
    "regionNotLinkedToCapitalMalusPercent": -25,
    "lostAttackingRegionMalusPercent": -25,
    "setCountryOrderMoneyCost": 30,
    "setMuOrderMoneyCost": 10,
    "setOrderMoneyCost": 40,
    "patrioticBonusPercent": 20,
    "occupyingYourRegionsMalusPercent": -50,
    "govMemberBountyRewardPercent": 50,
    "hitFor1CaseInPool": 20,
    "casesPer1kDamagesInPool": 1,
    "rankingsLootPercentPer1kDmg": 1.5
  },
  "mapTravel": {
    "movementEnabled": true,
    "travelHomeEnabled": true,
    "mapCasesEnabled": true,
    "positionMarkerEnabled": true,
    "staminaBarEnabled": true
  },
  "org": {
    "constructionCost": 1000,
    "moveCost": 5
  },
  "company": {
    "constructionCostIncreasePerCompany": 50,
    "moveCost": 5,
    "changeItemCost": 5,
    "depositResourceBonus": 30,
    "destructionValuePercent": 80
  },
  "mu": {
    "constructionCost": 300,
    "moveCost": 5,
    "destructionValuePercent": 80,
    "maxOwnedMus": 3,
    "helpCooldownHours": 12,
    "healthPerHelp": 2,
    "helperHealthPerHelp": 1,
    "helpValue": 2,
    "nationalityChangeCooldownDays": 7
  },
  "law": {
    "abusiveLawPossibleVotersNeeded": 5,
    "abusiveLawsCooldownInDays": 3,
    "lawVotesDurationHours": 24,
    "votersRatioNeeded": 0.5,
    "create_alliance": {
      "cost": 20,
      "maintenanceCost": 1
    },
    "leave_alliance": {
      "cost": 0
    },
    "accept_join_alliance": {
      "cost": 0
    },
    "define_enemy_country": {
      "cost": 10,
      "maintenanceCost": 3
    },
    "set_color_scheme": {
      "cost": 5
    },
    "sendMoneyToCountry": {
      "allianceTaxRate": 0.5,
      "externalTaxRate": 1
    }
  },
  "election": {
    "candidateDurationHours": 24,
    "electionVoteDurationHours": 24,
    "voteMinLevel": 20,
    "voteMinDaysSinceCitizenshipChange": 7,
    "voteCitizenshipLockNewCountryMultiplier": 2,
    "candidateMinLevel": 20
  },
  "badge": {
    "referral": {
      "reward": 20,
      "availabilities": [
        "user"
      ]
    },
    "foundingFather": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "countryPresident": {
      "reward": 0,
      "availabilities": [
        "user"
      ],
      "cooldownDays": 20
    },
    "congressMember": {
      "reward": 0,
      "availabilities": [
        "user"
      ]
    },
    "vicePresident": {
      "reward": 0,
      "availabilities": [
        "user"
      ],
      "cooldownDays": 20
    },
    "govMember": {
      "reward": 0,
      "availabilities": [
        "user"
      ],
      "cooldownDays": 20
    },
    "battleTop1": {
      "reward": 10,
      "availabilities": [
        "user"
      ]
    },
    "roundTop1": {
      "reward": 5,
      "availabilities": [
        "user"
      ]
    },
    "hardWorker": {
      "reward": 5,
      "availabilities": [
        "user"
      ]
    },
    "battleTerrainTop1": {
      "reward": 10,
      "availabilities": [
        "user"
      ]
    },
    "roundTerrainTop1": {
      "reward": 5,
      "availabilities": [
        "user"
      ]
    },
    "voted": {
      "reward": 0,
      "availabilities": [
        "user"
      ]
    },
    "coffee": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "alphaTester": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "bugFinder": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "resetSurvivor": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "prestige": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "premium": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "staff": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "giftPremium": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "sugarDaddy": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "babyBoomer": {
      "reward": 100,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "countryTournamentWinner": {
      "reward": 50,
      "preserveBetweenReset": true,
      "availabilities": [
        "country",
        "user"
      ]
    },
    "muTournamentWinner": {
      "reward": 50,
      "preserveBetweenReset": true,
      "availabilities": [
        "mu",
        "user"
      ]
    },
    "giveawayWinner": {
      "reward": 0,
      "availabilities": [
        "user"
      ]
    },
    "popularArticle": {
      "reward": 0,
      "preserveBetweenReset": true,
      "uniqueMetadataKey": "article",
      "availabilities": [
        "user"
      ]
    },
    "translator": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    },
    "exploitFinder": {
      "reward": 0,
      "preserveBetweenReset": true,
      "availabilities": [
        "user"
      ]
    }
  },
  "mergingCost": {
    "common": 2,
    "uncommon": 4,
    "rare": 8,
    "epic": 16,
    "legendary": 32,
    "mythic": 64
  },
  "upgradesConfig": {
    "headquarters": {
      "canBeDisabled": true,
      "pendingDurationHours": 3,
      "canDowngrade": true,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 100,
          "maintenanceCost": 1,
          "stats": {
            "attackBonus": 5
          }
        },
        "2": {
          "level": 2,
          "steelCost": 200,
          "maintenanceCost": 2,
          "stats": {
            "attackBonus": 10
          }
        },
        "3": {
          "level": 3,
          "steelCost": 300,
          "maintenanceCost": 5,
          "stats": {
            "attackBonus": 15
          }
        },
        "4": {
          "level": 4,
          "steelCost": 600,
          "maintenanceCost": 10,
          "stats": {
            "attackBonus": 20
          }
        }
      }
    },
    "dormitories": {
      "canDowngrade": true,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 0,
          "stats": {
            "members": 5
          }
        },
        "2": {
          "level": 2,
          "steelCost": 200,
          "stats": {
            "members": 10
          }
        },
        "3": {
          "level": 3,
          "steelCost": 300,
          "stats": {
            "members": 15
          }
        },
        "4": {
          "level": 4,
          "steelCost": 400,
          "stats": {
            "members": 20
          }
        },
        "5": {
          "level": 5,
          "steelCost": 500,
          "stats": {
            "members": 25
          }
        }
      }
    },
    "bunker": {
      "canDowngrade": true,
      "pendingDurationHours": 12,
      "canBeDisabled": true,
      "canBeDestroyed": true,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 100,
          "constructionPointsCost": 100,
          "maintenanceCostCountryDevScale": 0.04,
          "minimumMaintenanceCost": 1,
          "stats": {
            "defenseBonus": 5
          }
        },
        "2": {
          "level": 2,
          "steelCost": 200,
          "constructionPointsCost": 200,
          "maintenanceCostCountryDevScale": 0.08,
          "minimumMaintenanceCost": 2,
          "stats": {
            "defenseBonus": 10
          }
        },
        "3": {
          "level": 3,
          "steelCost": 300,
          "constructionPointsCost": 300,
          "maintenanceCostCountryDevScale": 0.16,
          "minimumMaintenanceCost": 5,
          "stats": {
            "defenseBonus": 15
          }
        },
        "4": {
          "level": 4,
          "steelCost": 500,
          "constructionPointsCost": 500,
          "maintenanceCostCountryDevScale": 0.32,
          "minimumMaintenanceCost": 10,
          "stats": {
            "defenseBonus": 20
          }
        },
        "5": {
          "level": 5,
          "steelCost": 1000,
          "constructionPointsCost": 1000,
          "maintenanceCostCountryDevScale": 0.64,
          "minimumMaintenanceCost": 25,
          "stats": {
            "defenseBonus": 25
          }
        }
      }
    },
    "pacificationCenter": {
      "canDowngrade": true,
      "pendingDurationHours": 12,
      "canBeDisabled": true,
      "canBeDestroyed": true,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 100,
          "constructionPointsCost": 100,
          "maintenanceCostRegionDevScale": 0.05,
          "minimumMaintenanceCost": 1,
          "stats": {
            "resistanceGrowthReduction": 0.05
          }
        },
        "2": {
          "level": 2,
          "steelCost": 200,
          "constructionPointsCost": 200,
          "maintenanceCostRegionDevScale": 0.1,
          "minimumMaintenanceCost": 2,
          "stats": {
            "resistanceGrowthReduction": 0.1
          }
        },
        "3": {
          "level": 3,
          "steelCost": 300,
          "constructionPointsCost": 300,
          "maintenanceCostRegionDevScale": 0.2,
          "minimumMaintenanceCost": 5,
          "stats": {
            "resistanceGrowthReduction": 0.15
          }
        },
        "4": {
          "level": 4,
          "steelCost": 500,
          "constructionPointsCost": 500,
          "maintenanceCostRegionDevScale": 0.4,
          "minimumMaintenanceCost": 10,
          "stats": {
            "resistanceGrowthReduction": 0.2
          }
        },
        "5": {
          "level": 5,
          "steelCost": 1000,
          "constructionPointsCost": 1000,
          "maintenanceCostRegionDevScale": 0.8,
          "minimumMaintenanceCost": 25,
          "stats": {
            "resistanceGrowthReduction": 0.25
          }
        }
      }
    },
    "base": {
      "canDowngrade": true,
      "pendingDurationHours": 12,
      "canBeDisabled": true,
      "canBeDestroyed": true,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 100,
          "constructionPointsCost": 100,
          "maintenanceCostCountryDevScale": 0.04,
          "minimumMaintenanceCost": 1,
          "stats": {
            "attackBonus": 5
          }
        },
        "2": {
          "level": 2,
          "steelCost": 200,
          "constructionPointsCost": 200,
          "maintenanceCostCountryDevScale": 0.08,
          "minimumMaintenanceCost": 2,
          "stats": {
            "attackBonus": 10
          }
        },
        "3": {
          "level": 3,
          "steelCost": 300,
          "constructionPointsCost": 300,
          "maintenanceCostCountryDevScale": 0.16,
          "minimumMaintenanceCost": 5,
          "stats": {
            "attackBonus": 15
          }
        },
        "4": {
          "level": 4,
          "steelCost": 500,
          "constructionPointsCost": 500,
          "maintenanceCostCountryDevScale": 0.32,
          "minimumMaintenanceCost": 10,
          "stats": {
            "attackBonus": 20
          }
        },
        "5": {
          "level": 5,
          "steelCost": 1000,
          "constructionPointsCost": 1000,
          "maintenanceCostCountryDevScale": 0.64,
          "minimumMaintenanceCost": 25,
          "stats": {
            "attackBonus": 25
          }
        }
      }
    },
    "storage": {
      "canDowngrade": true,
      "pendingDurationHours": 6,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 0,
          "constructionPointsCost": 0,
          "stats": {
            "maxProduction": 200
          }
        },
        "2": {
          "level": 2,
          "steelCost": 10,
          "constructionPointsCost": 20,
          "stats": {
            "maxProduction": 400
          }
        },
        "3": {
          "level": 3,
          "steelCost": 20,
          "constructionPointsCost": 40,
          "stats": {
            "maxProduction": 600
          }
        },
        "4": {
          "level": 4,
          "steelCost": 40,
          "constructionPointsCost": 80,
          "stats": {
            "maxProduction": 800
          }
        },
        "5": {
          "level": 5,
          "steelCost": 80,
          "constructionPointsCost": 160,
          "stats": {
            "maxProduction": 1000
          }
        },
        "6": {
          "level": 6,
          "steelCost": 160,
          "constructionPointsCost": 320,
          "stats": {
            "maxProduction": 1200
          }
        },
        "7": {
          "level": 7,
          "steelCost": 320,
          "constructionPointsCost": 680,
          "stats": {
            "maxProduction": 1400
          }
        }
      }
    },
    "automatedEngine": {
      "canDowngrade": true,
      "pendingDurationHours": 6,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 0,
          "constructionPointsCost": 0,
          "stats": {
            "dailyProd": 24
          }
        },
        "2": {
          "level": 2,
          "steelCost": 20,
          "constructionPointsCost": 20,
          "stats": {
            "dailyProd": 48
          }
        },
        "3": {
          "level": 3,
          "steelCost": 40,
          "constructionPointsCost": 40,
          "stats": {
            "dailyProd": 72
          }
        },
        "4": {
          "level": 4,
          "steelCost": 80,
          "constructionPointsCost": 80,
          "stats": {
            "dailyProd": 96
          }
        },
        "5": {
          "level": 5,
          "steelCost": 160,
          "constructionPointsCost": 160,
          "stats": {
            "dailyProd": 120
          }
        },
        "6": {
          "level": 6,
          "steelCost": 320,
          "constructionPointsCost": 320,
          "stats": {
            "dailyProd": 144
          }
        },
        "7": {
          "level": 7,
          "steelCost": 640,
          "constructionPointsCost": 680,
          "stats": {
            "dailyProd": 168
          }
        }
      }
    },
    "breakRoom": {
      "canDowngrade": true,
      "levels": {
        "1": {
          "level": 1,
          "steelCost": 0,
          "stats": {
            "maxWorkers": 1
          }
        },
        "2": {
          "level": 2,
          "steelCost": 20,
          "stats": {
            "maxWorkers": 2
          }
        },
        "3": {
          "level": 3,
          "steelCost": 80,
          "stats": {
            "maxWorkers": 3
          }
        }
      }
    }
  },
  "upgrade": {
    "refundPercent": 80,
    "regionUpgradeCooldownHours": 8,
    "regionDowngradeCooldownHours": 8,
    "constructionPointsPerContribution": 10,
    "constructionContributionMinLevel": 15
  },
  "referral": {
    "levelNeededForBadge": 15,
    "moneyForBeingReferred": 10,
    "lifeTimeBadgeMoneySharePercent": 10,
    "canSetReferrerBeforeOrAtLevel": 10
  },
  "region": {
    "depositsEnabled": false,
    "developmentIncomeMultiplier": 2,
    "strategicResourceIncomeMultiplier": 2,
    "maxResistance": 40,
    "homeMoveConcreteCost": 100,
    "freeTravelHomeCooldownHours": 12,
    "minDailyResistance": 1,
    "maxDailyResistance": 4,
    "transferDaysCooldown": 5,
    "liberationDaysCooldown": 5,
    "nonAggressionHoursAfterLiberation": 24,
    "nonAggressionHoursAfterPeace": 72,
    "depleteHourlyPercent": 0.5,
    "increaseResistanceCost": 40,
    "decreaseResistanceCost": 30,
    "increaseBy": 5,
    "decreaseBy": 5,
    "resistanceBarMultiplier": 100,
    "resistanceDecayPercent": 0.2,
    "resistanceGrowthPercentMin": 0.1,
    "resistanceGrowthPercentMax": 0.35,
    "resistancePassiveGrowthPercent": 0.08,
    "resistanceContributionCost": 10,
    "resistanceContributionValue": 1,
    "resistanceContributionMinLevel": 15,
    "resistanceCitizenBonus": 2,
    "resistanceBattleStartCostMultiplier": 10,
    "resistanceForeignGovCostMultiplier": 2,
    "battleCooldownHours": 1,
    "resistanceBattleCooldownHours": 24,
    "resistanceContributionCooldownAfterRevoltHours": 24,
    "resistanceCitizenBonusPercent": 30,
    "resistanceAllyBonusPercent": 15
  },
  "unrest": {
    "barMultiplier": 50,
    "contributionCost": 10,
    "contributionValue": 1,
    "contributionMinLevel": 15,
    "battleStartCost": 100,
    "battleCooldownHours": 48,
    "bordersOpenDays": 7,
    "nominationPeriodHours": 24,
    "contributionCooldownAfterRevolutionHours": 72
  },
  "party": {
    "createCost": 150
  },
  "alliance": {
    "leaveCooldownDays": 7,
    "leaveCooldownDisabledUntil": "2026-10-30T00:00:00.000Z"
  },
  "newspaper": {
    "tipValue": 5,
    "gemTipValue": 5,
    "publishCost": 3,
    "createArticleMinLevel": 5,
    "tipMinLevel": 5
  },
  "country": {
    "maxTaxAmount": 45,
    "conqueredRegionCoreTaxPercent": 10
  },
  "citizenshipApplication": {
    "autoApprovalMaxPopulation": 5,
    "autoApprovalEnabled": true,
    "newCountryBordersOpenDays": 7
  },
  "government": {
    "resistanceIncreasedCooldownInHours": 6,
    "resistanceDecreasedCooldownInHours": 3,
    "nominationCooldownDays": 5,
    "presidentWagePercent": 3,
    "memberWagePercent": 1
  },
  "announcement": {
    "maxPerHour": 2,
    "durationHours": 24,
    "maxLength": 1000
  },
  "mercenaryContract": {
    "enabled": true,
    "bountyMinActiveCitizens": 0,
    "nationalBountyMinActiveCitizens": 40,
    "nationalBountyEnabled": false,
    "bountyCooldownMinutes": 3,
    "maxBountyPpMultiplier": 9,
    "auction": {
      "minDuration": 5,
      "maxDuration": 25,
      "maxPerKMultiplier": 6,
      "minPerK": 0.01,
      "bidStep": 0.01,
      "timerExtensionThreshold": 60,
      "timerExtensionAmount": 60,
      "maxDamagePerContract": 10000000
    },
    "acceptanceFeePercent": 10,
    "cancellationPenaltyPercent": 10,
    "reputation": {
      "professionalsOnlyThreshold": 5,
      "successPerDollar": 1000,
      "failurePerDollar": 1000,
      "failurePerDamage": 1000000,
      "weeklyDecayPercent": 20,
      "negativeBuyCost": 200,
      "negativeBuyAmount": 1,
      "negativeBuyCooldownHours": 24
    }
  },
  "loot": {
    "weaponChancePercent": 30,
    "damagePerLootItem": 200000,
    "battleLootDamagePerLootItem": 500000
  },
  "mission": {
    "reward": {
      "daily": {
        "xp": 10,
        "xpWhenFinished": 100,
        "cases": 1,
        "money": 10
      },
      "weekly": {
        "xp": 50,
        "xpWhenFinished": 500,
        "cases": 3,
        "money": 30
      },
      "monthly": {
        "xp": 100,
        "xpWhenFinished": 1000,
        "cases": 5,
        "money": 50
      },
      "starting": {
        "xp": 50,
        "xpWhenFinished": 500,
        "cases": 5,
        "money": 50
      }
    },
    "rerollMissionCost": {
      "0": 0,
      "1": 2,
      "2": 4,
      "3": 6,
      "4": 8,
      "5": 10,
      "6": 12,
      "7": 14,
      "8": 16,
      "9": 18,
      "10": 20,
      "11": 22,
      "12": 24,
      "13": 26,
      "14": 28,
      "15": 30,
      "16": 32,
      "17": 34,
      "18": 36,
      "19": 38,
      "20": 40
    }
  },
  "subSkinReward": {
    "skinKey": "1kSubRifle",
    "deadline": "2026-05-01T00:00:00.000Z"
  }
} as const;
