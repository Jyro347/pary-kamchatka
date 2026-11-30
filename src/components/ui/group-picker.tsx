'use client';

import { useId, useRef, useState } from 'react';
import { ChevronDown, GraduationCap, Search, X } from 'lucide-react';
import type { Group } from '@/domain/types';
import { Dialog, DialogCloseButton } from './dialog';
import './group-picker.css';

type GroupPickerProps = {
  groups: Group[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
  label?: string;
};

const letterAliases: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function searchKey(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[а-яё]/g, letter => letterAliases[letter])
    .replace(/[^a-z0-9]/g, '');
}

export function GroupPicker({ groups, value, onChange, disabled = false, id, label = 'Учебная группа' }: GroupPickerProps) {
  const generatedId = useId();
  const triggerId = id ?? `group-picker-${generatedId}`;
  const searchId = `${triggerId}-search`;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const selectionPending = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const selected = groups.find(group => group.id === value);
  const query = searchKey(search);
  const filtered = groups.filter(group => searchKey(group.name).includes(query));

  function showPicker() {
    selectionPending.current = false;
    setSearch('');
    setOpen(true);
  }

  function chooseGroup(groupId: string) {
    if (selectionPending.current || disabled) return;
    selectionPending.current = true;
    onChange(groupId);
  }

  function clearSearch() {
    setSearch('');
    searchInput.current?.focus({ preventScroll: true });
  }

  return <div className="group-picker">
    <button
      id={triggerId}
      type="button"
      className="group-picker-trigger"
      disabled={disabled || groups.length === 0}
      aria-label={`${label}: ${selected?.name ?? 'не выбрана'}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={showPicker}
    >
      <span className="group-picker-icon" aria-hidden="true"><GraduationCap size={21}/></span>
      <span className="group-picker-value"><strong>{selected?.name ?? 'Выбрать группу'}</strong><small>Выбрать группу</small></span>
      <ChevronDown className="group-picker-chevron" size={18} aria-hidden="true"/>
    </button>
    {open && <Dialog title="Выберите группу" onClose={() => setOpen(false)}>
      <div className="group-picker-sheet">
        <p className="group-picker-intro">Найдите свою группу и нажмите на неё.</p>
        <div className="group-picker-search">
          <Search size={19} aria-hidden="true"/>
          <label className="sr-only" htmlFor={searchId}>Поиск группы</label>
          <input
            ref={searchInput}
            id={searchId}
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Например, 24 ИС"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
          />
          {search && <button type="button" className="group-picker-clear" aria-label="Очистить поиск" onClick={clearSearch}><X size={17}/></button>}
        </div>
        <div className="group-picker-caption"><span>{query ? 'Результаты поиска' : 'Все группы'}</span><span role="status">Групп: {filtered.length}</span></div>
        <div className="group-picker-options" role="group" aria-label="Доступные группы">
          {filtered.map(group => <DialogCloseButton
            key={group.id}
            type="button"
            className={`group-picker-option ${group.id === value ? 'group-picker-selected' : ''}`}
            aria-pressed={group.id === value}
            disabled={disabled}
            onClickCapture={() => chooseGroup(group.id)}
          >
            <span><strong>{group.name}</strong><small>{group.id === value ? 'Выбрана' : 'Учебная группа'}</small></span>
            <span className="group-picker-selection" aria-hidden="true"/>
          </DialogCloseButton>)}
        </div>
        {filtered.length === 0 && <div className="group-picker-empty"><GraduationCap size={30} aria-hidden="true"/><strong>Группа не найдена</strong><p>Проверьте название или попробуйте номер группы.</p><button type="button" className="text-button" onClick={clearSearch}>Сбросить поиск</button></div>}
      </div>
    </Dialog>}
  </div>;
}
