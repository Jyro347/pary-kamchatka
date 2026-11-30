'use client';

import { designNames, type Appearance, type AppCorners, type AppTheme, type ColorMode } from '@/domain/appearance';

const designs = Object.keys(designNames) as AppTheme[];
const modes: { id: ColorMode; label: string }[] = [
  { id: 'light', label: 'Светлая' }, { id: 'dark', label: 'Тёмная' }, { id: 'system', label: 'Системная' },
];
const corners: { id: AppCorners; label: string }[] = [
  { id: 'standard', label: 'Обычные' }, { id: 'soft', label: 'Мягкие' }, { id: 'square', label: 'Почти квадратные' },
];

export function AppearanceSettings({ appearance, onChange }: { appearance: Appearance; onChange: (value: Appearance) => void }) {
  return <section className="profile-section appearance-settings">
    <div className="section-caption"><h2>Внешний вид</h2></div>
    <fieldset><legend>Стиль оформления</legend><div className="appearance-options">
      {designs.map(theme => <button key={theme} type="button" className="appearance-option" aria-pressed={appearance.theme === theme}
        onClick={() => onChange({ ...appearance, theme })}><span className="appearance-swatch" data-design={theme} aria-hidden="true"><i/><i/><i/></span>{designNames[theme]}</button>)}
    </div></fieldset>
    <fieldset><legend>Тема</legend><div className="appearance-options appearance-corners">
      {modes.map(({ id, label }) => <button key={id} type="button" className="appearance-option" aria-pressed={appearance.mode === id}
        onClick={() => onChange({ ...appearance, mode: id })}>
        <span className="appearance-swatch" data-design={appearance.theme} data-preview-mode={id} aria-hidden="true"><i/><i/><i/></span>{label}
      </button>)}
    </div></fieldset>
    <fieldset><legend>Форма углов</legend><div className="appearance-options appearance-corners">
      {corners.map(option => <button key={option.id} type="button" className="appearance-option" aria-pressed={appearance.corners === option.id}
        onClick={() => onChange({ ...appearance, corners: option.id })}>{option.label}</button>)}
    </div></fieldset>
  </section>;
}
