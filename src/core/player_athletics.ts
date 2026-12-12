export const PLAYER_ATHLETICS = {
  male: { speed: 1.04, agility: 1 },
  female: { speed: .96, agility: 1.06 },
} as const;

export type AthleticGender = keyof typeof PLAYER_ATHLETICS;
