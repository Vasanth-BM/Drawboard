import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Conditional class names with Tailwind conflict resolution.
 *
 * `clsx` alone would leave `px-2 px-4` both in the string and let CSS source
 * order decide; `twMerge` resolves the conflict in favour of the later class,
 * which is what makes component-level overrides predictable.
 */
export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
