// 視窗內容自動排到剛好：
// - 只差一點點就放得下時，微縮內容排到剛好，並關掉捲動（不會只能滑一小段、文字切一半）
// - 內容真的很長才保留捲動，還能往下滑時底部淡出，不會硬切在文字中間
const FIT = '.char-body, .settings, .tab-pages, .ol-body, .diff-body, .app-controls, .ar-draft-wrap, .ar-rest-wrap, .ar-summary-wrap';
const SCROLL = `${FIT}, .skill-panel, .cp-skills-body, .ar-map-scroll`;
const minZoom = () => (window.innerWidth <= 640 ? 0.86 : 0.78);
const done = new WeakMap();
const watched = new WeakSet();

const over = (el) => el.scrollHeight - el.clientHeight;

// 目前內容的特徵：沒變就不用重算
function keyOf(el) {
  let h = '';
  for (const c of el.children) h += `${c.offsetHeight},`;
  return `${el.clientWidth}x${el.clientHeight}:${el.scrollHeight}:${h}`;
}

function setZoom(el, z) {
  if (z >= 1) el.style.removeProperty('--fz');
  else el.style.setProperty('--fz', z.toFixed(2));
}

function fitOne(el) {
  if (done.get(el) === keyOf(el)) return;
  const top = el.scrollTop;
  delete el.dataset.fit;
  el.style.overflow = 'hidden';                // 量的時候不要有捲軸佔寬度，結果才穩定
  setZoom(el, 1);
  if (over(el) > 1) {
    const min = minZoom();
    setZoom(el, min);
    if (over(el) > 1) setZoom(el, 1);          // 縮到底還是放不下：維持原尺寸，正常捲動
    else {
      let lo = Math.round(min * 100), hi = 100; // 找放得下的最大比例
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        setZoom(el, mid / 100);
        if (over(el) > 1) hi = mid; else lo = mid;
      }
      setZoom(el, lo / 100);
    }
  }
  const fits = over(el) <= 1;
  if (fits) el.dataset.fit = '1';
  el.style.overflow = '';
  if (!fits) el.scrollTop = top;
  done.set(el, keyOf(el));
}

function syncFade(el) {
  const more = over(el) - el.scrollTop > 6;
  if ((el.dataset.more === '1') !== more) {
    if (more) el.dataset.more = '1'; else delete el.dataset.more;
  }
}

export function fitOpenModal() {
  const modal = document.querySelector('.modal.open');
  if (!modal) return;
  for (const el of modal.querySelectorAll(SCROLL)) {
    if (!el.clientHeight) continue;
    if (el.matches(FIT)) fitOne(el);
    if (!watched.has(el)) {
      watched.add(el);
      el.addEventListener('scroll', () => syncFade(el), { passive: true });
    }
    syncFade(el);
  }
}

export function initFit() {
  // MutationObserver 在畫出來之前就會執行，不會看到「先大後小」的跳動
  const ob = new MutationObserver(fitOpenModal);
  document.querySelectorAll('.modal').forEach((m) => ob.observe(m, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'data-view', 'data-mode', 'data-page'],
  }));
  window.addEventListener('resize', fitOpenModal);
}
