import type { ComponentProps, JSX } from 'solid-js';

export function Button(props: ComponentProps<'button'>): JSX.Element {
  return (
    <button
      class="rounded-md bg-indigo-50 px-3.5 py-2.5 text-sm font-semibold text-indigo-600 shadow-xs hover:bg-indigo-100"
      {...props}
    />
  );
}
