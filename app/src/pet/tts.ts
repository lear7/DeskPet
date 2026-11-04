/** Browser / WebView2 speech — uses Windows 已安装中文语音。 */
export function speakText(
  text: string,
  onBoundary?: (progress: number) => void,
): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) {
      resolve();
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    u.rate = 1.05;
    u.pitch = 1.15;

    const voices = window.speechSynthesis.getVoices();
    const zh =
      voices.find((v) => /xiaoyi|xiaoxiao|huihui|yaoyao|chinese|zh[-_]cn/i.test(v.name)) ||
      voices.find((v) => v.lang.toLowerCase().startsWith("zh"));
    if (zh) u.voice = zh;

    const started = performance.now();
    const approxMs = Math.max(1200, text.length * 220);
    let raf = 0;
    const pulse = () => {
      const p = Math.min(1, (performance.now() - started) / approxMs);
      onBoundary?.(0.35 + Math.abs(Math.sin(p * Math.PI * 8)) * 0.55);
      if (p < 1) raf = requestAnimationFrame(pulse);
    };
    raf = requestAnimationFrame(pulse);

    u.onend = () => {
      cancelAnimationFrame(raf);
      onBoundary?.(0);
      resolve();
    };
    u.onerror = () => {
      cancelAnimationFrame(raf);
      onBoundary?.(0);
      resolve();
    };
    window.speechSynthesis.speak(u);
  });
}

/** Chrome/Edge often load voices async. */
export function warmVoices() {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
  };
}
