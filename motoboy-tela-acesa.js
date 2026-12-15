// Mantiene la pantalla del conductor encendida mientras rueda con el GPS de la app (como hace Google Maps).
// Uso: MotojaTelaAcesa.ligar("nav") / MotojaTelaAcesa.desligar("nav"). Fica acesa enquanto
// existir pelo menos um motivo ligado.
// 1) App Android (WebView): NexusNative.keepScreenOn -> FLAG_KEEP_SCREEN_ON de la ventana.
// 2) Navegador/PWA: Screen Wake Lock (navigator.wakeLock), pedido de nuevo al volver a la app.
// 3) Reserva: video negro mudo en loop (el navegador no apaga la pantalla con video sonando).
(function () {
  "use strict";
  const motivos = new Set();
  let trava = null, pedindo = false, video = null;

  const nativo = () => {
    try { return typeof window.NexusNative?.keepScreenOn === "function" ? window.NexusNative : null; } catch (_) { return null; }
  };
  const ativa = () => motivos.size > 0;

  async function pedirWakeLock() {
    if (!ativa() || trava || pedindo || document.visibilityState !== "visible" || !navigator.wakeLock?.request) return !!trava;
    pedindo = true;
    try {
      trava = await navigator.wakeLock.request("screen");
      trava.addEventListener?.("release", () => { trava = null; });
      if (!ativa()) soltarWakeLock();
      return true;
    } catch (_) {
      trava = null;
      return false;
    } finally {
      pedindo = false;
    }
  }
  function soltarWakeLock() {
    const t = trava;
    trava = null;
    try { t?.release?.(); } catch (_) {}
  }

  function criarVideo() {
    if (video) return video;
    video = document.createElement("video");
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    video.setAttribute("aria-hidden", "true");
    video.muted = true;
    video.loop = true;
    video.preload = "auto";
    // Pantalla entera y transparente: el navegador solo sostiene la pantalla con el video "visible".
    video.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;opacity:0.01;pointer-events:none;z-index:-1;object-fit:cover";
    for (const [src, type] of [["./motoboy-tela-acesa.webm", "video/webm"], ["./motoboy-tela-acesa.mp4", "video/mp4"]]) {
      const s = document.createElement("source");
      s.src = src;
      s.type = type;
      video.appendChild(s);
    }
    document.body.appendChild(video);
    return video;
  }
  function tocarVideo() {
    if (!ativa() || document.visibilityState !== "visible" || !document.body) return;
    const v = criarVideo();
    if (v.paused) v.play().catch(() => {});
  }
  function pararVideo() {
    if (video && !video.paused) video.pause();
  }

  async function aplicar() {
    const app = nativo();
    if (app) {
      try { app.keepScreenOn(ativa()); } catch (_) {}
      return;
    }
    if (!ativa()) {
      soltarWakeLock();
      pararVideo();
      return;
    }
    if (await pedirWakeLock()) pararVideo();
    else tocarVideo();
  }

  function ligar(motivo = "geral") {
    const antes = motivos.size;
    motivos.add(motivo);
    if (!antes || (!trava && !nativo())) aplicar();
  }
  function desligar(motivo = "geral") {
    if (!motivos.delete(motivo)) return;
    if (!motivos.size) aplicar();
  }

  // Android suelta el wake lock cuando la app va al fondo; al volver, lo pide de nuevo.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ativa()) aplicar();
  });
  // Sin permiso de tocar video solo, el primer toque en la pantalla libera.
  document.addEventListener("pointerdown", () => {
    if (ativa() && !trava && !nativo()) aplicar();
  }, { passive: true });

  window.MotojaTelaAcesa = { ligar, desligar, ativa, motivos: () => [...motivos] };
})();
