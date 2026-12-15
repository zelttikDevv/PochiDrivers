// Perfil del conductor: avisos de viaje (grupo de Telegram de la ciudad, prueba y guía de batería)
// y "Mi calificación" (promedio y comentarios de los clientes, sin nombre, como en la 99).
// Uso: MotojaDriverExtras.start({ backend, getProof })
(function () {
  "use strict";
  let options = null;
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // Estrellas llenas en proporción a la nota (4.67 muestra casi 5 llenas).
  const estrelas = (nota) => `<span class="mjx-estrelas" style="--p:${Math.max(0, Math.min(100, (Number(nota) || 0) * 20))}%">★★★★★</span>`;

  function injectStyle() {
    if ($("motoja-extras-style")) return;
    const style = document.createElement("style");
    style.id = "motoja-extras-style";
    style.textContent = `
      .mjx-card{display:grid;gap:10px;padding:16px;border-radius:16px;background:var(--driver-surface,#111319);border:1px solid var(--driver-line,rgba(255,255,255,.09))}
      .mjx-card h3{margin:0;font-size:1.02rem}
      .mjx-estrelas{display:inline-block;letter-spacing:2px;background:linear-gradient(90deg,#ffb400 var(--p),#3a4252 var(--p));-webkit-background-clip:text;background-clip:text;color:transparent}
      .mjx-media{display:flex;align-items:center;gap:14px}
      .mjx-media strong{font-size:2.4rem;line-height:1;color:#ffd166}
      .mjx-media .mjx-estrelas{font-size:1.2rem}
      .mjx-media small,.mjx-card .mjx-sub{display:block;color:#9aa3b2;font-size:.8rem}
      .mjx-barras{display:grid;gap:4px}
      .mjx-barra{display:grid;grid-template-columns:22px 1fr 34px;align-items:center;gap:8px;font-size:.78rem;color:#c8cdd6}
      .mjx-barra i{display:block;height:7px;border-radius:9px;background:#232a38;overflow:hidden}
      .mjx-barra i b{display:block;height:100%;background:#ffb400;border-radius:9px}
      .mjx-elogios{display:flex;flex-wrap:wrap;gap:6px}
      .mjx-elogios span{padding:5px 10px;border-radius:999px;background:#1a2030;border:1px solid #394150;font-size:.78rem}
      .mjx-lista{display:grid;gap:8px;max-height:340px;overflow-y:auto}
      .mjx-item{padding:10px 12px;border-radius:12px;background:#0c0f16;border:1px solid #232a38;font-size:.86rem}
      .mjx-item header{display:flex;justify-content:space-between;margin-bottom:4px}
      .mjx-item header small{color:#9aa3b2}
      .mjx-item p{margin:4px 0 0;color:#e6e9ef;white-space:pre-wrap;overflow-wrap:anywhere}
      .mjx-item em{font-style:normal;color:#9aa3b2;font-size:.76rem}
      .mjx-status{display:flex;gap:8px;flex-wrap:wrap}
      .mjx-status span{padding:5px 10px;border-radius:999px;font-size:.78rem;background:#232a38}
      .mjx-status .ok{background:rgba(53,201,121,.16);color:#7ee2a8}
      .mjx-status .no{background:rgba(255,114,0,.14);color:#ffb27a}
      .mjx-card details{background:#0c0f16;border-radius:12px;padding:10px 12px;border:1px solid #232a38}
      .mjx-card summary{cursor:pointer;font-weight:700}
      .mjx-grupo{display:block;text-align:center;padding:12px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.12);background:#1a2030;color:#fff;font-weight:800;text-decoration:none}
      .mjx-grupo.sua{border-color:#2aabee;background:rgba(42,171,238,.14)}
      .mjx-card ol{margin:8px 0 0;padding-left:20px;display:grid;gap:6px;color:#c8cdd6;font-size:.86rem;line-height:1.35}`;
    document.head.appendChild(style);
  }

  async function post(path) {
    const response = await fetch(`${options.backend}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(options.getProof()),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "No pude comunicarme con el servidor ahora.");
    return data;
  }

  function cpf() {
    return String(options.getProof()?.driverCpf || "").replace(/\D/g, "");
  }

  // ---------- Mi calificación ----------
  async function loadRatings() {
    const box = $("minhaAvaliacao");
    if (!box || !cpf()) return;
    try {
      const d = await post(`/api/drivers/${cpf()}/ratings`);
      if (!d.total) {
        box.innerHTML = `<h3>⭐ Mi calificación</h3><p class="mjx-sub">Aún no has recibido calificaciones. Después de cada viaje el cliente puede dar de 1 a 5 estrellas y dejar un comentario.</p>`;
        return;
      }
      const max = Math.max(1, ...Object.values(d.distribuicao || {}));
      const contagem = {};
      for (const r of d.recentes || []) if (r.nota === 5) for (const t of r.tags || []) contagem[t] = (contagem[t] || 0) + 1;
      const elogios = Object.entries(contagem).sort((a, b) => b[1] - a[1]).slice(0, 5);
      box.innerHTML = `<h3>⭐ Mi calificación</h3>
        <div class="mjx-media"><strong>${d.media.toFixed(2)}</strong><div><span>${estrelas(d.media)}</span><small>${d.total} calificaci${d.total === 1 ? "ón" : "ones"} de clientes</small></div></div>
        <div class="mjx-barras">${[5, 4, 3, 2, 1].map((n) => `<div class="mjx-barra">${n}★<i><b style="width:${Math.round((Number(d.distribuicao[n] || 0) / max) * 100)}%"></b></i><span>${d.distribuicao[n] || 0}</span></div>`).join("")}</div>
        ${elogios.length ? `<div><p class="mjx-sub">Elogios más recibidos</p><div class="mjx-elogios">${elogios.map(([t, n]) => `<span>${esc(t)} · ${n}</span>`).join("")}</div></div>` : ""}
        <p class="mjx-sub">Últimas calificaciones (los clientes quedan anónimos)</p>
        <div class="mjx-lista">${(d.recentes || []).map((r) => `<div class="mjx-item"><header>${estrelas(r.nota)}<small>${esc(r.dia)}</small></header>${r.tags?.length ? `<em>${r.tags.map(esc).join(" · ")}</em>` : ""}${r.comentario ? `<p>“${esc(r.comentario)}”</p>` : ""}</div>`).join("")}</div>`;
    } catch (error) {
      box.innerHTML = `<h3>⭐ Mi calificación</h3><p class="mjx-sub">${esc(error.message)}</p>`;
    }
  }

  // ---------- Avisos de viaje ----------
  function guiaBateria() {
    return `<details><summary>🔋 ¿El celular no suena con la pantalla bloqueada? Mira cómo arreglarlo</summary><ol>
      <li><b>Telegram:</b> Configuración de Android → Apps → Telegram → Batería → <b>Sin restricciones</b>.</li>
      <li><b>Navegador/app PochiDrivers:</b> haz lo mismo con Chrome (o la app PochiDrivers instalada): Batería → <b>Sin restricciones</b>.</li>
      <li><b>Notificaciones:</b> Apps → Telegram → Notificaciones → déjalas encendidas, con <b>sonido</b> y <b>pop-up</b>.</li>
      <li><b>Xiaomi/Redmi/Poco:</b> Seguridad → Permisos → <b>Inicio automático</b> → enciende Telegram y Chrome.</li>
      <li><b>Samsung:</b> Batería → Límites de uso en segundo plano → saca Telegram y Chrome de “Apps en suspensión”.</li>
      <li><b>Motorola/otros:</b> busca “Optimización de batería” → Todas las apps → Telegram → <b>No optimizar</b>.</li>
      <li>No cierres Telegram desde la pantalla de apps recientes. Después, toca en <b>Probar aviso</b> con la pantalla bloqueada.</li>
    </ol></details>`;
  }

  // Por el enlace (app de la pantalla inicial) la notificación con la app cerrada usa el sonido de Android.
  // El conductor puede cambiar ese sonido por la voz de PochiDrivers en la configuración del celular.
  function guiaSomVoz() {
    return `<details><summary>🔊 Escuchar “PochiDrivers, vamos a rodar” con la app cerrada</summary>
      <p class="mjx-sub">Con la app abierta la voz ya suena sola. Con el celular bloqueado, la notificación usa el sonido de Android — se puede cambiar por la voz de PochiDrivers:</p>
      <audio controls preload="none" src="./audio/motoja-bora-rodar.mp3" style="width:100%;margin-top:8px"></audio>
      <a class="secondary mjx-grupo" href="./audio/motoja-bora-rodar.mp3" download="pochidrivers-vamos-a-rodar.mp3" style="margin-top:8px">⬇️ Descargar el sonido</a>
      <ol>
        <li>Toca en <b>Descargar el sonido</b> (va a la carpeta <b>Descargas</b>).</li>
        <li>Abre <b>Configuración</b> de Android → <b>Apps</b> → <b>PochiDrivers Conductor</b> (el ícono de la pantalla inicial; si no aparece, abre <b>Chrome</b>) → <b>Notificaciones</b>.</li>
        <li>Toca en la categoría de las notificaciones (ej.: <b>General</b> o <b>nexusmotoja.com.br</b>) → <b>Sonido</b>.</li>
        <li>Elige <b>Agregar</b> / <b>+</b> / <b>Del almacenamiento</b> (Samsung) o <b>Elegir archivo</b> (Xiaomi) y selecciona <b>motoja-bora-rodar</b>.</li>
        <li>Deja la importancia en <b>Urgente</b> / <b>Pop-up</b> y el celular en <b>modo sonido</b>. Después toca en <b>Probar aviso ahora</b> con la pantalla bloqueada.</li>
      </ol></details>`;
  }

  // Pantalla encendida mientras está Disponible esperando un viaje (por el enlace la voz
  // solo suena con la app abierta en pantalla). Gasta batería: mejor en el cargador de la moto.
  const CHAVE_ESPERANDO = "motojaTelaAcesaEsperando";
  // Encendido por defecto: Disponible con la app abierta = pantalla encendida (solo se apaga si el conductor lo desmarca).
  function querTelaEsperando() {
    try { return localStorage.getItem(CHAVE_ESPERANDO) !== "0"; } catch (_) { return true; }
  }
  function aplicarTelaEsperando() {
    const disponivel = window.MotojaDriverAvailability?.canAlert?.() === true;
    if (querTelaEsperando() && disponivel) window.MotojaTelaAcesa?.ligar("esperando");
    else window.MotojaTelaAcesa?.desligar("esperando");
  }
  window.addEventListener("motoja:availability-changed", aplicarTelaEsperando);
  function opcaoTelaEsperando() {
    return `<label style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:12px;background:#0c0f16;border:1px solid #232a38;cursor:pointer">
      <input type="checkbox" data-mjx-tela ${querTelaEsperando() ? "checked" : ""} style="width:22px;height:22px;margin:2px 0 0;accent-color:#ff6b00">
      <span><b>📱 Pantalla encendida mientras estés Disponible</b><small class="mjx-sub">Encendido: con la app abierta y tú Disponible, la pantalla no se apaga y la voz “PochiDrivers, vamos a rodar” suena al momento. Gasta más batería: si quieres ahorrar, desmárcalo.</small></span>
    </label>`;
  }

  // Grupos de los conductores en Telegram: cada viaje y entrega de la ciudad llega a ellos.
  // Solo Cozumel. TODO: enlace real del grupo de Telegram de Cozumel (se reutiliza
  // por ahora el enlace del grupo de Conchal; cambiarlo cuando el dueño lo cree).
  const GRUPOS_TELEGRAM = [
    ["cozumel", "Cozumel", "https://t.me/+M49aycYVf_kyZjUx"],
  ];

  // App de la Play Store: muestra si la alerta continua ("PochiDrivers, vamos a rodar" hasta que alguien acepte,
  // aunque la app esté cerrada) está lista en este celular, y el botón para liberar la batería.
  function nativo() {
    try { return window.NexusNative || null; } catch (_) { return null; }
  }
  function statusAlertaContinuo() {
    const app = nativo();
    if (!app) return `<p class="mjx-sub">📲 Para que el aviso suene <b>sin parar, aunque la app esté cerrada</b> (como una llamada), instala la app <b>PochiDrivers Conductor</b> en la Play Store.</p>`;
    let continuo = false, bateria = true;
    try { continuo = Number(app.callAlertVersion?.()) === 1; } catch (_) {}
    try { bateria = typeof app.batteryUnrestricted === "function" ? app.batteryUnrestricted() === true : true; } catch (_) {}
    const linhas = [`<span class="${continuo ? "ok" : "no"}">${continuo ? "✅ Alerta continua encendida en este celular" : "⚠️ Actualiza la app en la Play Store para la alerta continua"}</span>`];
    if (typeof app.batteryUnrestricted === "function") linhas.push(`<span class="${bateria ? "ok" : "no"}">${bateria ? "✅ Batería sin restricciones" : "⚠️ Batería restringiendo la app"}</span>`);
    const botao = !bateria && typeof app.openBatterySettings === "function"
      ? `<button type="button" class="secondary" data-mjx-bateria>🔋 Liberar batería (toca en Batería → Sin restricciones)</button>` : "";
    return `<div class="mjx-status">${linhas.join("")}</div>${botao}`;
  }

  async function loadAlerts() {
    const box = $("avisosMotoboy");
    if (!box || !cpf()) return;
    let status = null;
    try { status = await post(`/api/drivers/${cpf()}/notification-status`); } catch (_) {}
    const devices = Number(status?.push?.devices || 0);
    const cidade = options.cidade?.() || "";
    box.innerHTML = `<h3>🔔 Avisos de viaje</h3>
      <p class="mjx-sub">Cada viaje y entrega de tu ciudad llega al <b>grupo de los conductores en Telegram</b>. Entra al grupo de tu ciudad y deja sus notificaciones encendidas: Telegram avisa aunque el celular esté bloqueado.</p>
      <div class="mjx-status">
        <span class="${devices ? "ok" : "no"}">${devices ? `✅ Notificación en ${devices} dispositivo${devices > 1 ? "s" : ""}` : "⚠️ Notificación del dispositivo apagada"}</span>
      </div>
      ${statusAlertaContinuo()}
      ${GRUPOS_TELEGRAM.map(([id, nome, link]) => link
        ? `<a class="secondary mjx-grupo${id === cidade ? " sua" : ""}" href="${link}" target="_blank" rel="noopener">✈️ Grupo de ${nome}${id === cidade ? " (tu ciudad)" : ""}</a>`
        : `<span class="secondary mjx-grupo" aria-disabled="true" style="opacity:.55">✈️ Grupo de ${nome} (próximamente)</span>`).join("")}
      ${opcaoTelaEsperando()}
      <button type="button" class="secondary" data-mjx-teste>Probar aviso ahora</button>
      <p class="mjx-sub" data-mjx-msg></p>
      ${guiaSomVoz()}
      ${guiaBateria()}`;
  }

  function message(text) {
    const el = document.querySelector("[data-mjx-msg]");
    if (el) el.textContent = text;
  }

  async function test(button) {
    button.disabled = true;
    button.textContent = "Enviando prueba...";
    try {
      const d = await post(`/api/drivers/${cpf()}/notification-test`);
      const partes = [];
      partes.push(d.push.sent ? `✅ Notificación enviada a ${d.push.sent} dispositivo(s).` : "⚠️ Ningún dispositivo recibió la notificación. Toca en Activar notificaciones en este dispositivo.");
      message(`${partes.join(" ")} Si no sonó con la pantalla bloqueada, sigue la guía de la batería abajo.`);
    } catch (error) {
      message(error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Probar aviso ahora";
    }
  }

  function start(opts) {
    options = opts;
    injectStyle();
    const perfil = $("perfilMotoboy");
    if (perfil && !$("minhaAvaliacao")) {
      perfil.insertAdjacentHTML("afterend", `<div id="minhaAvaliacao" class="mjx-card"></div><div id="avisosMotoboy" class="mjx-card"></div>`);
      $("avisosMotoboy").addEventListener("click", (event) => {
        const teste = event.target.closest("[data-mjx-teste]");
        if (teste) test(teste);
        if (event.target.closest("[data-mjx-bateria]")) {
          try { nativo()?.openBatterySettings?.(); } catch (_) {}
        }
      });
      $("avisosMotoboy").addEventListener("change", (event) => {
        const caixa = event.target.closest("[data-mjx-tela]");
        if (!caixa) return;
        try { localStorage.setItem(CHAVE_ESPERANDO, caixa.checked ? "1" : "0"); } catch (_) {}
        aplicarTelaEsperando();
      });
    }
    loadRatings();
    loadAlerts();
    aplicarTelaEsperando();
  }

  // Al abrir la pestaña Perfil, actualiza el promedio y el estado de los avisos.
  function refresh() {
    if (!options) return;
    loadRatings();
    loadAlerts();
  }

  // Volvió de la configuración de la batería: actualiza el estado.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && options && $("avisosMotoboy")) loadAlerts();
  });

  window.MotojaDriverExtras = { start, refresh };
})();
