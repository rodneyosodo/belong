import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};

const getSnapshot = () => document.documentElement.classList.contains('dark');

/** Follows the resolved theme applied to the document, including live system changes. */
export function useIsDark() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
