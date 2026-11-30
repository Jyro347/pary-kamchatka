export const CAT_MAX_FEEDINGS = 100;

export type CatProgress = { attended: number; fed: number; food: number };

export function catStage(fed: number) {
  if (fed >= CAT_MAX_FEEDINGS) return { id: 'adult', label: 'Взрослый кот' };
  if (fed >= 60) return { id: 'grown', label: 'Подросший кот' };
  if (fed >= 25) return { id: 'young', label: 'Юный кот' };
  return { id: 'kitten', label: 'Котёнок' };
}
