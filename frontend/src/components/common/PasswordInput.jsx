import { useState } from 'react';
import { FiEye, FiEyeOff, FiLock } from 'react-icons/fi';

export default function PasswordInput({ id, label = 'Password', hint, ...inputProps }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700 dark:text-slate-200">{label}</label>
      {hint && <p id={id + '-hint'} className="text-sm text-slate-600 dark:text-slate-400">{hint}</p>}
      <div className="relative">
        <FiLock aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-300" />
        <input {...inputProps} id={id} name="password" type={visible ? 'text' : 'password'}
          aria-describedby={hint ? id + '-hint' : undefined} className="auth-field pl-10 pr-14" />
        <button type="button" aria-controls={id} aria-pressed={visible} aria-label="Show password"
          onClick={() => setVisible(!visible)}
          className="absolute inset-y-1 right-1 grid w-11 place-items-center rounded-lg text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-700">
          {visible ? <FiEyeOff aria-hidden="true" /> : <FiEye aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
