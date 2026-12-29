'use client';

import type * as React from 'react';
import { Field as BaseField } from '@base-ui/react/field';
import { LiquiGlass, type LiquiGlassProps } from '@liqui-design/glass';

import { cn } from '@/lib/utils';

/**
 * liqui Field — Base UI field with the control sitting on its own glass
 * surface (https://liqui.design/docs/components/field).
 *
 * The `<input>` stays a plain transparent element *inside* the glass content
 * layer. Focus and invalid rings live on the surface, driven by `has-*`.
 */

const CONTROL_GLASS = {
  radius: 9,
  blur: 1,
  refraction: 60,
  bezel: 12,
} satisfies Partial<LiquiGlassProps>;

export function Field({ className, ...props }: BaseField.Root.Props) {
  return <BaseField.Root {...props} className={cn('flex flex-col gap-1.5', className)} />;
}

export function FieldLabel({ className, ...props }: BaseField.Label.Props) {
  return (
    <BaseField.Label
      {...props}
      className={cn('text-[13px] font-medium text-[var(--lq-text)]', className)}
    />
  );
}

export function FieldDescription({ className, ...props }: BaseField.Description.Props) {
  return (
    <BaseField.Description
      {...props}
      className={cn('text-xs text-[var(--lq-text-dim)]', className)}
    />
  );
}

export function FieldError({ className, ...props }: BaseField.Error.Props) {
  return (
    <BaseField.Error
      {...props}
      className={cn('text-xs font-semibold text-[var(--lq-danger-text)]', className)}
    />
  );
}

export interface FieldControlProps extends BaseField.Control.Props {
  glass?: Partial<LiquiGlassProps>;
  wrapperClassName?: string;
  start?: React.ReactNode;
  end?: React.ReactNode;
}

export function FieldControl({
  glass,
  className,
  wrapperClassName,
  start,
  end,
  ...props
}: FieldControlProps) {
  return (
    <LiquiGlass
      {...CONTROL_GLASS}
      {...glass}
      className={cn(
        'w-full transition-shadow duration-150',
        'has-[input:focus-visible]:shadow-[0_0_0_3.5px_color-mix(in_srgb,var(--lq-accent)_50%,transparent)]',
        'has-[input[data-invalid][data-touched]]:shadow-[0_0_0_2px_color-mix(in_srgb,var(--lq-danger)_55%,transparent)]',
        wrapperClassName,
      )}
      contentClassName="flex w-full items-center gap-2 px-3 py-[9px]"
    >
      {start && <span className="flex shrink-0 items-center text-[var(--lq-text-dim)]">{start}</span>}
      <BaseField.Control
        {...props}
        className={cn(
          'block min-w-0 flex-1 border-none bg-transparent p-0 font-[inherit] text-[13px] leading-[18px] text-[var(--lq-text)] outline-none',
          'placeholder:text-[var(--lq-text-dim)]',
          'data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55',
          className,
        )}
      />
      {end && <span className="flex shrink-0 items-center">{end}</span>}
    </LiquiGlass>
  );
}

export const FieldValidity = BaseField.Validity;
