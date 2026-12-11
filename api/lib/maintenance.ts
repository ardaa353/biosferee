let restoring = false;
let active = 0;
export const isRestoring = () => restoring;
export function beginRestore() { if (restoring) throw new Error('Başka bir geri yükleme sürüyor.'); restoring = true; }
export function endRestore() { restoring = false; }
export function trackActivity() { active++; let done = false; return () => {if (!done) {active--; done = true;}}; }
export async function waitForOtherActivity() {
  const deadline = Date.now() + 60000;
  while (active > 1) {
    if (Date.now() > deadline) throw new Error('Devam eden işlemler tamamlanamadı; geri yükleme başlatılmadı.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
