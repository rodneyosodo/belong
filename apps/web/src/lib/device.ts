export const isTouch = () => matchMedia('(pointer: coarse)').matches;
export const isPhone = () => matchMedia('(max-width: 767px)').matches;

/**
 * Copies text, also when the page is served without HTTPS, where browsers offer no clipboard
 * (a phone opening a home server by its address, for example). False if nothing worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    // An open dialog takes focus back from anything outside it.
    const host = document.querySelector('[role=dialog]') ?? document.body;
    host.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
}
