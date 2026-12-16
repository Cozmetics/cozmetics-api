export interface PlacementPreset {
  key: string;
  label: string;
  category: string;
  slot: string;
  scale: number;
  translateY: number;
  translateZ: number;
  floating: boolean;
}

export const PLACEMENT_PRESETS: PlacementPreset[] = [
  {
    key: 'halo',
    label: 'Floating Headwear',
    category: 'HEADWEAR',
    slot: 'HEAD',
    scale: 1.0,
    translateY: 0.35,
    translateZ: 0.0,
    floating: true
  },
  {
    key: 'head',
    label: 'On Head',
    category: 'HEADWEAR',
    slot: 'HEAD',
    scale: 1.0,
    translateY: 0.0,
    translateZ: 0.0,
    floating: false
  },
  {
    key: 'mask',
    label: 'Face / Bandana',
    category: 'FACE',
    slot: 'HEAD',
    scale: 1.0,
    translateY: 0.0,
    translateZ: 0.0,
    floating: false
  },
  {
    key: 'pet_float',
    label: 'Floating Pet',
    category: 'PET',
    slot: 'PET',
    scale: 0.65,
    translateY: 0.15,
    translateZ: 0.0,
    floating: true
  },
  {
    key: 'basket_back',
    label: 'Back / Basket',
    category: 'BACK',
    slot: 'BODY',
    scale: 1.0,
    translateY: 0.0,
    translateZ: 0.25,
    floating: false
  },
  {
    key: 'face_hud',
    label: 'Face / HUD',
    category: 'FACE',
    slot: 'HEAD',
    scale: 1.0,
    translateY: 0.0,
    translateZ: -0.25,
    floating: false
  },
  {
    key: 'wings',
    label: 'Wings',
    category: 'WINGS',
    slot: 'BODY',
    scale: 1.0,
    translateY: 0.0,
    translateZ: 0.05,
    floating: false
  }
];
