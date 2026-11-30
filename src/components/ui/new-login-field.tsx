export function NewLoginField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return <label>{label}
    <input name="username" value={value} onChange={event => onChange(event.target.value)}
      autoComplete="username" autoCapitalize="none" spellCheck={false}
      minLength={3} maxLength={80} pattern={'[A-Za-z0-9_\\-]+'} required/>
    <span className="helper">От 3 до 80 символов. Латинские буквы, цифры, дефис и подчёркивание.</span>
  </label>;
}
