'use client';

import * as React from 'react';
import { Toast as BaseToast } from '@base-ui/react/toast';
import { LiquiGlass, type LiquiGlassProps } from '@liqui-design/glass';

import { cn } from '@/lib/utils';

/**
 * liqui Toast — notifications in a column, deliberately not a stack.
 *
 * Adapted from https://liqui.design/docs/components/toast and extended with
 * `ToastImage` (to display an image instead of the action button) and
 * `ToastSurface` (the same LiquiGlass toast surface laid out in normal flow,
 * e.g. for card grids like Discover).
 */

export const ToastProvider = BaseToast.Provider;
export const useToast = BaseToast.useToastManager;

export const TOAST_GLASS = {
  elevated: true,
  radius: 18,
  blur: 1,
  refraction: 130,
  bezel: 26,
} satisfies Partial<LiquiGlassProps>;

/** Vertical gap between toasts. Referenced by the transform and the hover bridge. */
const GAP = '0.75rem';

export function Toast({
  toast,
  glass,
  children,
  className,
  ...props
}: BaseToast.Root.Props & { glass?: Partial<LiquiGlassProps> }) {
  return (
    <BaseToast.Root
      toast={toast}
      {...props}
      style={{ '--gap': GAP } as React.CSSProperties}
      className={cn(
        'absolute right-0 bottom-0 left-auto w-full origin-bottom select-none',
        'z-[calc(1000-var(--toast-index))]',
        '[--offset-y:calc(var(--toast-offset-y)*-1+(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]',
        '[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))]',
        'transition-[transform,opacity] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
        'data-[swiping]:transition-none',
        'data-[starting-style]:[transform:translateY(150%)]',
        'data-[limited]:opacity-0',
        'data-[ending-style]:opacity-0',
        'data-[ending-style]:[transform:translateY(150%)]',
        'data-[ending-style]:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+150%))]',
        'data-[ending-style]:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-150%))]',
        'data-[ending-style]:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))]',
        'data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]',
        "after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-['']",
        'focus-visible:shadow-[0_0_0_3.5px_color-mix(in_srgb,var(--lq-accent)_50%,transparent)]',
        className,
      )}
      render={<LiquiGlass {...TOAST_GLASS} {...glass} />}
    >
      <BaseToast.Content className="flex items-start gap-3 px-4 py-3.5">{children}</BaseToast.Content>
    </BaseToast.Root>
  );
}

export interface ToastSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  glass?: Partial<LiquiGlassProps>;
  contentClassName?: string;
}

/**
 * Static Liqui Toast surface using the exact same glass material as `Toast`,
 * for rendering toast-styled items inline (for example, in the Discover grid).
 */
export function ToastSurface({
  glass,
  className,
  contentClassName,
  children,
  ...props
}: ToastSurfaceProps) {
  return (
    <LiquiGlass
      {...TOAST_GLASS}
      {...glass}
      className={cn(
        'block w-full select-none',
        'focus-visible:shadow-[0_0_0_3.5px_color-mix(in_srgb,var(--lq-accent)_50%,transparent)]',
        className,
      )}
      contentClassName={cn('flex flex-col gap-2.5 p-3', contentClassName)}
      {...props}
    >
      {children}
    </LiquiGlass>
  );
}

export function ToastTitle({ className, ...props }: BaseToast.Title.Props) {
  return (
    <BaseToast.Title
      {...props}
      className={cn(
        'text-[13px] font-bold tracking-[-0.005em] text-[var(--lq-text)]',
        className,
      )}
    />
  );
}

export function ToastDescription({ className, ...props }: BaseToast.Description.Props) {
  return (
    <BaseToast.Description
      {...props}
      className={cn('mt-1 text-[13px] leading-[1.5] text-[var(--lq-text-dim)]', className)}
    />
  );
}

/**
 * The action button. Flat, like every control that lives *on* a glass surface.
 */
export function ToastAction({ className, ...props }: BaseToast.Action.Props) {
  return (
    <BaseToast.Action
      {...props}
      className={cn(
        'mt-2.5 inline-flex cursor-default items-center justify-center lq-squircle [--lq-r:8px] [--lq-h:27px] px-2.5 py-1.5',
        'text-xs font-semibold text-[var(--lq-accent)] outline-none',
        'transition-[background-color] duration-150',
        'hover:bg-[color-mix(in_srgb,var(--lq-highlight)_45%,transparent)]',
        'focus-visible:shadow-[0_0_0_3.5px_color-mix(in_srgb,var(--lq-accent)_50%,transparent)]',
        className,
      )}
    />
  );
}

export interface ToastImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  wrapperClassName?: string;
}

/**
 * Image slot shown in place of the action button inside a Toast.
 */
export function ToastImage({
  className,
  wrapperClassName,
  alt = '',
  ...props
}: ToastImageProps) {
  return (
    <div
      className={cn(
        'mt-2.5 overflow-hidden rounded-[10px] border border-white/10 bg-black/20',
        wrapperClassName,
      )}
    >
      <img
        alt={alt}
        {...props}
        className={cn('block h-full w-full object-cover', className)}
      />
    </div>
  );
}

const XIcon = (
  <svg viewBox="0 0 12 12" width="10" height="10" fill="none" aria-hidden>
    <path
      d="M2.5 2.5 9.5 9.5M9.5 2.5 2.5 9.5"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
  </svg>
);

export function ToastClose({ className, ...props }: BaseToast.Close.Props) {
  return (
    <BaseToast.Close
      {...props}
      className={cn(
        'ml-auto inline-flex size-6 flex-none cursor-default items-center justify-center rounded-full',
        'text-[var(--lq-text-dim)] outline-none transition-[background-color,color] duration-150',
        'hover:bg-[color-mix(in_srgb,var(--lq-highlight)_45%,transparent)] hover:text-[var(--lq-text)]',
        'focus-visible:shadow-[0_0_0_3.5px_color-mix(in_srgb,var(--lq-accent)_50%,transparent)]',
        className,
      )}
    >
      {XIcon}
      <span className="sr-only">Close</span>
    </BaseToast.Close>
  );
}

export interface ToastMediaData {
  image?: string;
  imageAlt?: string;
  imageClassName?: string;
}

/**
 * The whole viewport, ready to drop next to your app inside a `ToastProvider`.
 * If `toast.data?.image` is provided, renders `ToastImage` instead of `ToastAction`.
 */
export function Toaster({
  glass,
  className,
  ...props
}: BaseToast.Viewport.Props & { glass?: Partial<LiquiGlassProps> }) {
  const { toasts } = BaseToast.useToastManager();

  return (
    <BaseToast.Portal>
      <BaseToast.Viewport
        {...props}
        className={cn(
          'fixed right-4 bottom-4 z-300 w-[calc(100vw-2rem)] outline-none sm:right-6 sm:bottom-6 sm:w-90',
          className,
        )}
      >
        {toasts.map((toast) => {
          const data = toast.data as ToastMediaData | undefined;
          const hasImage = Boolean(data?.image);

          return (
            <Toast key={toast.id} toast={toast} glass={glass}>
              <div className="min-w-0 flex-1">
                <ToastTitle />
                <ToastDescription />
                {hasImage ? (
                  <ToastImage
                    src={data!.image}
                    alt={data?.imageAlt ?? ''}
                    className={data?.imageClassName}
                  />
                ) : toast.actionProps ? (
                  <ToastAction />
                ) : null}
              </div>
              <ToastClose />
            </Toast>
          );
        })}
      </BaseToast.Viewport>
    </BaseToast.Portal>
  );
}
