/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { forwardRef, useId } from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  containerClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      error,
      hint,
      leftIcon,
      rightIcon,
      id,
      className = '',
      containerClassName = '',
      disabled,
      required,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const inputId = id || generatedId;
    const errorId = `${inputId}-error`;
    const hintId = `${inputId}-hint`;

    return (
      <div className={`flex flex-col space-y-1.5 w-full ${containerClassName}`}>
        {label && (
          <label
            htmlFor={inputId}
            className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between"
          >
            <span>
              {label}
              {required && <span className="text-rose-500 ml-0.5">*</span>}
            </span>
          </label>
        )}
        <div className="relative flex items-center w-full">
          {leftIcon && (
            <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
              {leftIcon}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            disabled={disabled}
            required={required}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errorId : hint ? hintId : undefined}
            className={`
              w-full min-h-[44px] px-3.5 py-2.5 text-xs sm:text-sm font-medium rounded-2xl border transition-all
              bg-white text-slate-900 border-slate-200 placeholder:text-slate-400
              dark:bg-slate-900 dark:text-slate-100 dark:border-slate-800 dark:placeholder:text-slate-500
              focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-600 dark:focus:border-indigo-500
              disabled:opacity-50 disabled:bg-slate-50 dark:disabled:bg-slate-800 disabled:cursor-not-allowed
              ${leftIcon ? 'pl-10' : ''}
              ${rightIcon ? 'pr-10' : ''}
              ${error ? 'border-rose-400 dark:border-rose-500 focus:ring-rose-500/40 focus:border-rose-500' : ''}
              ${className}
            `}
            {...props}
          />
          {rightIcon && (
            <div className="absolute right-3.5 flex items-center text-slate-400 dark:text-slate-500">
              {rightIcon}
            </div>
          )}
        </div>
        {error ? (
          <p id={errorId} className="text-xs font-semibold text-rose-500 dark:text-rose-400 mt-1">
            {error}
          </p>
        ) : hint ? (
          <p id={hintId} className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            {hint}
          </p>
        ) : null}
      </div>
    );
  }
);

Input.displayName = 'Input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
  containerClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      label,
      error,
      hint,
      id,
      className = '',
      containerClassName = '',
      disabled,
      required,
      rows = 3,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const textareaId = id || generatedId;
    const errorId = `${textareaId}-error`;
    const hintId = `${textareaId}-hint`;

    return (
      <div className={`flex flex-col space-y-1.5 w-full ${containerClassName}`}>
        {label && (
          <label
            htmlFor={textareaId}
            className="text-xs font-bold text-slate-700 dark:text-slate-300"
          >
            {label}
            {required && <span className="text-rose-500 ml-0.5">*</span>}
          </label>
        )}
        <textarea
          ref={ref}
          id={textareaId}
          disabled={disabled}
          required={required}
          rows={rows}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : hint ? hintId : undefined}
          className={`
            w-full min-h-[88px] px-3.5 py-2.5 text-xs sm:text-sm font-medium rounded-2xl border transition-all resize-y
            bg-white text-slate-900 border-slate-200 placeholder:text-slate-400
            dark:bg-slate-900 dark:text-slate-100 dark:border-slate-800 dark:placeholder:text-slate-500
            focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-600 dark:focus:border-indigo-500
            disabled:opacity-50 disabled:bg-slate-50 dark:disabled:bg-slate-800 disabled:cursor-not-allowed
            ${error ? 'border-rose-400 dark:border-rose-500 focus:ring-rose-500/40 focus:border-rose-500' : ''}
            ${className}
          `}
          {...props}
        />
        {error ? (
          <p id={errorId} className="text-xs font-semibold text-rose-500 dark:text-rose-400 mt-1">
            {error}
          </p>
        ) : hint ? (
          <p id={hintId} className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            {hint}
          </p>
        ) : null}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  hint?: string;
  containerClassName?: string;
  options?: { value: string | number; label: string }[];
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      label,
      error,
      hint,
      id,
      options,
      children,
      className = '',
      containerClassName = '',
      disabled,
      required,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const selectId = id || generatedId;

    return (
      <div className={`flex flex-col space-y-1.5 w-full ${containerClassName}`}>
        {label && (
          <label
            htmlFor={selectId}
            className="text-xs font-bold text-slate-700 dark:text-slate-300"
          >
            {label}
            {required && <span className="text-rose-500 ml-0.5">*</span>}
          </label>
        )}
        <select
          ref={ref}
          id={selectId}
          disabled={disabled}
          required={required}
          className={`
            w-full min-h-[44px] px-3.5 py-2.5 text-xs sm:text-sm font-medium rounded-2xl border transition-all appearance-none
            bg-white text-slate-900 border-slate-200
            dark:bg-slate-900 dark:text-slate-100 dark:border-slate-800
            focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-600 dark:focus:border-indigo-500
            disabled:opacity-50 disabled:bg-slate-50 dark:disabled:bg-slate-800 disabled:cursor-not-allowed
            ${error ? 'border-rose-400 dark:border-rose-500 focus:ring-rose-500/40 focus:border-rose-500' : ''}
            ${className}
          `}
          {...props}
        >
          {options
            ? options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))
            : children}
        </select>
        {error && (
          <p className="text-xs font-semibold text-rose-500 dark:text-rose-400 mt-1">{error}</p>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';
