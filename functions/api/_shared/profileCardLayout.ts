// functions/api/_shared/profileCardLayout.ts
// Satu sumber koordinat untuk background statis dan overlay dinamis.
// Generator background dan renderer runtime WAJIB pakai file ini.

export const CARD_WIDTH = 1000;
export const CARD_HEIGHT = 563;
export const FONT_NAME = 'Card';

export const COLOR = {
  bgStart: '#1a0b2e',
  bgEnd: '#090a0f',
  cyan: '#00f7ff',
  pink: '#ff007f',
  white: '#ffffff',
  muted: '#94a3b8',
  soft: '#cbd5e1',
  green: '#22c55e',
  footer: '#64748b',
} as const;

export const ROOT_STYLE: Record<string, any> = {
  position: 'relative',
  width: CARD_WIDTH,
  height: CARD_HEIGHT,
  boxSizing: 'border-box',
  overflow: 'hidden',
  display: 'flex',
  color: COLOR.white,
  fontFamily: FONT_NAME,
  background: `linear-gradient(135deg, ${COLOR.bgStart} 0%, ${COLOR.bgEnd} 100%)`,
  border: `1px solid rgba(0,247,255,0.25)`,
};

export const LAYOUT = {
  glow: { x: 0, y: 0, width: CARD_WIDTH, height: 4 },
  divider: { x: 40, y: 222, width: 920, height: 1 },
  avatar: { x: 40, y: 40, width: 160, height: 160, borderWidth: 3 },
  name: { x: 224, y: 58, width: 736, fontSize: 42 },
  rank: { x: 226, y: 116, width: 734, fontSize: 22 },
  status: { x: 226, y: 152, fontSize: 15 },
  box: {
    width: 440,
    height: 110,
    paddingTop: 14,
    paddingX: 20,
    gap: 4,
    labelFontSize: 16,
    valueFontSize: 28,
    subFontSize: 15,
    affiliationLabelFontSize: 14,
    affiliationValueFontSize: 22,
    affiliationSubFontSize: 14,
  },
  boxes: {
    damage: { x: 40, y: 250 },
    wealth: { x: 504, y: 250 },
    weekly: { x: 40, y: 380 },
    affiliation: { x: 504, y: 380 },
  },
  footer: { x: 40, y: 522, fontSize: 13 },
} as const;

/** Posisi label yang dibakar ke background PNG. */
export const BOX_LABEL_STYLE: Record<string, any> = {
  fontSize: LAYOUT.box.labelFontSize,
  color: COLOR.muted,
  lineHeight: 1.2,
};

/** Posisi value relatif terhadap box. Dipakai overlay runtime. */
export const BOX_TEXT_OFFSET = {
  labelTop: 14,
  valueTop: 38,
  subTop: 75,
  x: LAYOUT.box.paddingX,
} as const;

/** Posisi baris afiliasi relatif terhadap box. */
export const AFFILIATION_OFFSET = {
  labelTop: 14,
  countryTop: 37,
  muTop: 65,
  partyTop: 83,
  x: LAYOUT.box.paddingX,
} as const;

export function boxStyle(x: number, y: number): Record<string, any> {
  return {
    position: 'absolute',
    left: x,
    top: y,
    width: LAYOUT.box.width,
    height: LAYOUT.box.height,
    boxSizing: 'border-box',
    padding: `${LAYOUT.box.paddingTop}px ${LAYOUT.box.paddingX}px`,
    display: 'flex',
    flexDirection: 'column',
    gap: LAYOUT.box.gap,
    borderRadius: 12,
    background: 'rgba(255,255,255,0.05)',
    border: '1px solid rgba(0,247,255,0.35)',
  };
}
