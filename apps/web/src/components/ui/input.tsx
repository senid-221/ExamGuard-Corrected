import type { InputHTMLAttributes } from 'react';
import './ui.css';
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {}
export function Input({ className = '', ...props }: InputProps) {
  return <input data-slot="input" className={['ui-input', className].filter(Boolean).join(' ')} {...props} />;
}
