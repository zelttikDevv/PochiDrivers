// Pantallas del menú del cliente: Conductores, Mis viajes y Ayuda.
// Uso: MotojaClienteMenu.configurar({ backend, token, pedirLogin, pedirDeNovo, tabelas, authHeaders })
//      MotojaClienteMenu.abrir("motoristas" | "corridas" | "ajuda")
(function () {
  "use strict";
  let cfg = {};
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pesos = (v) => Number(v || 0).toLocaleString("es-MX", { style: "currency", currency: "MXN" });
  const estrelas = (n) => `<span class="mjm-stars" style="--p:${Math.max(0, Math.min(100, Number(n || 0) * 20))}%">★★★★★</span>`;
  const msDe = (v) => (typeof v === "number" ? v : v?._seconds ? v._seconds * 1000 : v?.seconds ? v.seconds * 1000 : Date.parse(v || "") || 0);
  const dataHora = (ms) => (ms ? new Date(ms).toLocaleString("es-MX", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

  function injectStyle() {
    if (document.getElementById("mjm-style")) return;
    const style = document.createElement("style");
    style.id = "mjm-style";
    style.textContent = `
      .mjm-back{position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.6);display:flex;justify-content:center;align-items:flex-end}
      .mjm{width:min(560px,100%);height:min(92vh,900px);display:flex;flex-direction:column;background:#0f1118;color:#f3f5f8;border-radius:20px 20px 0 0;border:1px solid rgba(255,154,0,.3);overflow:hidden;font-family:inherit}
      .mjm>header{display:flex;align-items:center;gap:10px;padding:16px;border-bottom:1px solid rgba(255,255,255,.08);background:#141824}
      .mjm>header h2{flex:1;margin:0;font-size:1.15rem;font-weight:900}
      .mjm>header button{width:38px;height:38px;border-radius:12px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);color:#fff;font-size:1.2rem;cursor:pointer;box-shadow:none;padding:0}
      .mjm-body{flex:1;overflow-y:auto;padding:16px;display:grid;gap:12px;align-content:start}
      .mjm-intro{margin:0;color:#aeb4c3;font-size:.85rem;line-height:1.4}
      .mjm-vazio{padding:22px 14px;text-align:center;color:#aeb4c3;border:1px dashed rgba(255,255,255,.15);border-radius:14px;line-height:1.4}
      .mjm-stars{display:inline-block;letter-spacing:1px;background:linear-gradient(90deg,#ffb400 var(--p),#3a4252 var(--p));-webkit-background-clip:text;background-clip:text;color:transparent}
      .mjm-btn{padding:12px 14px;border-radius:12px;border:0;font:inherit;font-weight:900;cursor:pointer;box-shadow:none}
      .mjm-btn.verde{background:#25d366;color:#08210f}.mjm-btn.laranja{background:#ff8a00;color:#111}.mjm-btn.cinza{background:#232a38;color:#e6e9ef}
      .mjm-drivers{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
      .mjm-driver{position:relative;padding:14px 10px;border-radius:16px;background:linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,.03));border:1px solid rgba(255,255,255,.1);text-align:center;display:grid;gap:4px;justify-items:center}
      .mjm-driver img,.mjm-driver .sem-foto{width:74px;height:74px;border-radius:50%;object-fit:cover;border:3px solid #ff9a00;background:#1a1f2c;display:grid;place-items:center;font-weight:900;color:#ff9a00;font-size:1.3rem}
      .mjm-driver strong{font-size:1rem}.mjm-driver small{color:#aeb4c3;font-size:.76rem}
      .mjm-driver .online{position:absolute;top:10px;right:10px;padding:3px 8px;border-radius:999px;background:rgba(37,211,102,.16);color:#7ee2a8;font-size:.66rem;font-weight:800}
      .mjm-driver .novo{color:#ffd39a;font-size:.74rem;font-weight:800}
      .mjm-resumo{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
      .mjm-resumo div{padding:12px;border-radius:14px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08)}
      .mjm-resumo span{display:block;color:#9aa3b2;font-size:.72rem}.mjm-resumo strong{display:block;font-size:1.3rem;color:#ffd166;margin-top:2px}
      .mjm-ride{padding:14px;border-radius:16px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);display:grid;gap:8px}
      .mjm-ride-top{display:flex;justify-content:space-between;align-items:center;gap:8px}
      .mjm-ride-top strong{font-size:1.05rem}.mjm-ride-top small{display:block;color:#9aa3b2;font-weight:600;font-size:.74rem}
      .mjm-chip{padding:4px 10px;border-radius:999px;font-size:.72rem;font-weight:800;white-space:nowrap}
      .mjm-chip.ok{background:rgba(37,211,102,.15);color:#7ee2a8}.mjm-chip.no{background:rgba(255,82,82,.14);color:#ff8a80}.mjm-chip.wait{background:rgba(255,154,0,.15);color:#ffd39a}.mjm-chip.off{background:#232a38;color:#aeb4c3}
      .mjm-rota{font-size:.84rem;color:#d6dae2;line-height:1.4}.mjm-rota b{color:#ff9a00}
      .mjm-motoboy{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:.82rem;color:#aeb4c3}
      .mjm-acoes{display:flex;gap:8px}.mjm-acoes .mjm-btn{flex:1;padding:10px;font-size:.86rem}
      .mjm-faq details{border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);padding:0 14px}
      .mjm-faq summary{cursor:pointer;padding:14px 0;font-weight:800;list-style:none;display:flex;justify-content:space-between;gap:10px}
      .mjm-faq summary::after{content:"+";color:#ff9a00;font-size:1.2rem;line-height:1}.mjm-faq details[open] summary::after{content:"−"}
      .mjm-faq p,.mjm-faq ul{margin:0 0 14px;color:#cbd2dc;font-size:.88rem;line-height:1.45}.mjm-faq ul{padding-left:18px}
      .mjm-faq{display:grid;gap:8px}`;
    document.head.appendChild(style);
  }

  function sheet(titulo) {
    fechar();
    injectStyle();
    const back = document.createElement("div");
    back.className = "mjm-back";
    back.innerHTML = `<div class="mjm" role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><header><h2>${esc(titulo)}</h2><button type="button" data-mjm-fechar aria-label="Cerrar">×</button></header><div class="mjm-body"><div class="mjm-vazio">Carregando...</div></div></div>`;
    back.addEventListener("click", (e) => { if (e.target === back || e.target.closest("[data-mjm-fechar]")) fechar(); });
    document.body.appendChild(back);
    return back.querySelector(".mjm-body");
  }

  function fechar() {
    document.querySelector(".mjm-back")?.remove();
  }

  async function api(path, auth) {
    const headers = auth ? { authorization: `Bearer ${cfg.token?.() || ""}` } : {};
    const r = await fetch(`${cfg.backend}${path}`, { headers, cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && auth) throw Object.assign(new Error("login"), { login: true });
    if (!r.ok) throw new Error(d.message || "No pude cargar ahora. Inténtalo de nuevo.");
    return d;
  }

  // Pantallas que necesitan registro: sin cuenta, abre el inicio de sesión / registro.
  function exigeConta(motivo, tela) {
    if (cfg.token?.()) return true;
    fechar();
    cfg.pedirLogin?.(motivo, tela);
    return false;
  }

  // ---------- Conductores ----------
  async function motoristas() {
    if (!exigeConta("Para ver los conductores disponibles, inicia sesión o crea tu cuenta.", "motoristas")) return;
    const body = sheet("Conductores disponibles");
    try {
      const d = await api("/api/drivers/public", true);
      const lista = d.motoboys || [];
      body.innerHTML = `<p class="mjm-intro">Estos conductores están <strong style="color:#7ee2a8">disponibles ahora</strong>. Todos están registrados con licencia y documento de la moto, aprobados por nuestro equipo y calificados por los clientes en cada viaje.</p>
        ${lista.length ? `<div class="mjm-drivers">${lista.map((m) => `<div class="mjm-driver"><span class="online">● Disponível</span>${m.foto ? `<img src="${esc(cfg.backend + m.foto)}" alt="" loading="lazy" onerror="this.outerHTML='<span class=&quot;sem-foto&quot;>PD</span>'">` : '<span class="sem-foto">PD</span>'}<strong>${esc(m.nome)}</strong>${m.moto ? `<small>🏍️ ${esc(m.moto)}</small>` : ""}${m.avaliacoes ? `<small>${estrelas(m.media)} ${m.media.toFixed(1)} · ${m.avaliacoes} calificaci${m.avaliacoes > 1 ? "ones" : "ón"}</small>` : '<span class="novo">Nuevo en PochiDrivers</span>'}</div>`).join("")}</div>` : '<div class="mjm-vazio">Ningún conductor disponible en este momento.<br>En cuanto alguien esté disponible, aparece aquí. También puedes pedir el viaje: suena para todos.</div>'}`;
    } catch (e) {
      if (e.login) { fechar(); return cfg.pedirLogin?.("Tu sesión expiró. Inicia sesión de nuevo para ver los conductores.", "motoristas"); }
      body.innerHTML = `<div class="mjm-vazio">${esc(e.message)}</div>`;
    }
  }

  // ---------- Mis viajes ----------
  const STATUS = {
    finalizada: ["Finalizada", "ok"], cancelada: ["Cancelada", "no"], expirada: ["Sin conductor", "off"],
    pendente: ["Buscando conductor", "wait"], aceita: ["En camino", "wait"], finalizada_por_inatividade: ["Terminada", "off"],
  };

  async function corridas() {
    if (!exigeConta("Para ver tus viajes, inicia sesión o crea tu cuenta. Así tu historial queda guardado aunque cambies de celular.", "corridas")) return;
    const body = sheet("Mis viajes");
    try {
      const d = await api("/api/customers/me/rides", true);
      const rides = d.rides || [];
      const feitas = rides.filter((r) => r.status === "finalizada");
      if (!rides.length) {
        body.innerHTML = `<div class="mjm-vazio">Aún no has hecho ningún viaje con PochiDrivers.<br><br><button type="button" class="mjm-btn laranja" data-mjm-pedir>Pedir mi primer viaje</button></div>`;
        body.querySelector("[data-mjm-pedir]").onclick = () => { fechar(); cfg.pedirDeNovo?.({}); };
        return;
      }
      body.innerHTML = `<div class="mjm-resumo"><div><span>Viajes hechos</span><strong>${feitas.length}</strong></div><div><span>Total gastado</span><strong>${pesos(feitas.reduce((t, r) => t + Number(r.valor || 0), 0))}</strong></div></div>
        ${rides.slice(0, 60).map((r, i) => {
          const [rotulo, cor] = STATUS[r.status] || [r.status || "-", "off"];
          const entrega = r.modalidade === "entrega_avulsa";
          return `<article class="mjm-ride">
            <div class="mjm-ride-top"><div><strong>${pesos(r.valor)}</strong><small>${entrega ? "📦 Entrega" : "🏍️ Viaje"} · ${esc(dataHora(msDe(r.criadaEm)))}${r.km ? ` · ${Number(r.km).toFixed(1)} km` : ""}</small></div><span class="mjm-chip ${cor}">${esc(rotulo)}</span></div>
            <div class="mjm-rota"><b>●</b> ${esc(r.origem || "-")}<br><b>●</b> ${esc(r.destino || r.destinoEncontrado || "-")}</div>
            ${r.motoboy ? `<div class="mjm-motoboy"><span>Conductor: <strong style="color:#fff">${esc(r.motoboy)}</strong></span>${r.avaliacaoNota ? `<span title="Tu calificación">${estrelas(r.avaliacaoNota)}</span>` : ""}</div>` : ""}
            <div class="mjm-acoes">${r.podeAvaliar && r.motoboy ? `<button type="button" class="mjm-btn laranja" data-mjm-avaliar="${i}">⭐ Calificar</button>` : ""}<button type="button" class="mjm-btn cinza" data-mjm-denovo="${i}">↻ Pedir de nuevo</button></div>
          </article>`;
        }).join("")}`;
      body.onclick = (e) => {
        const denovo = e.target.closest("[data-mjm-denovo]");
        if (denovo) { fechar(); cfg.pedirDeNovo?.(rides[Number(denovo.dataset.mjmDenovo)]); return; }
        const avaliar = e.target.closest("[data-mjm-avaliar]");
        if (avaliar) {
          const r = rides[Number(avaliar.dataset.mjmAvaliar)];
          window.MotojaRideRating?.open({ rideId: r.id, backend: cfg.backend, motoboy: r.motoboy, foto: r.motoboyFoto, auth: cfg.authHeaders, onDone: () => corridas() });
        }
      };
    } catch (e) {
      if (e.login) { fechar(); return cfg.pedirLogin?.("Tu sesión expiró. Inicia sesión de nuevo para ver tus viajes.", "corridas"); }
      body.innerHTML = `<div class="mjm-vazio">${esc(e.message)}</div>`;
    }
  }

  // ---------- Ayuda ----------
  function tabelaHtml(t) {
    if (!t) return "";
    return `<li><b>${esc(t.horario)}</b>: ${t.faixas.map((f) => `${esc(f.label.replace(/ - modo \w+/, ""))} ${pesos(f.valor)}`).join(" · ")} · arriba de 8 km ${pesos(t.kmExtra)}/km</li>`;
  }

  function ajuda() {
    const body = sheet("Ayuda");
    const t = cfg.tabelas || {};
    const faq = [
      ["¿Cómo pido un viaje?", `<p>Toca en <b>Pedir viaje</b>, usa tu ubicación (o escribe dónde estás), escribe el destino y toca en <b>Calcular precio</b>. Al confirmar, la llamada suena para los conductores disponibles y el primero que acepte va hasta ti.</p>`],
      ["¿Cuánto cuesta?", `<p>El precio es fijo por la distancia, sin sorpresas:</p><ul>${tabelaHtml(t.dia)}${tabelaHtml(t.noite)}${tabelaHtml(t.madrugada)}</ul>`],
      ["¿Cómo pago?", `<p>Después de que el conductor acepte, puedes pagar <b>por la app (Mercado Pago o tarjeta)</b> en el botón que aparece, o directo al conductor en <b>efectivo o por Mercado Pago</b>. Nunca pagues antes de que un conductor acepte.</p>`],
      ["¿Puedo cancelar?", `<ul><li><b>Antes de que un conductor acepte:</b> cancela cuando quieras, sin costo.</li><li><b>Después de que aceptó:</b> si pasa de <b>15 minutos</b> sin llegar, aparece el botón <b>Cancelar conductor</b> para llamar a otro o cancelar el viaje.</li></ul>`],
      ["¿Cómo sé quién es el conductor?", `<p>En cuanto acepta, aparecen su <b>nombre y foto</b>, y lo sigues en el <b>mapa en vivo</b> mientras llega. Conversan por el <b>chat de la app</b>, sin pasar tu número.</p>`],
      ["¿Es seguro?", `<ul><li>Todos los conductores envían su licencia y el documento de la moto y son aprobados por nuestro equipo.</li><li>Cada viaje puede ser calificado, y los conductores con quejas son seguidos.</li><li>En el chat, los números de teléfono y los enlaces quedan ocultos.</li></ul>`],
      ["¿Cómo funciona la entrega?", `<p>Toca en <b>Enviar entrega</b> para mandar llave, documento, celular y otros objetos pequeños por el mismo precio del viaje. Recibes un <b>código</b> y se lo pasas a quien va a recibir: el conductor solo termina con ese código.</p>`],
      ["¿Qué ciudades atienden?", `<p>Cozumel, Q.Roo.</p>`],
      ["Olvidé mi contraseña", `<p>En la pantalla de iniciar sesión, toca en <b>Olvidé mi contraseña</b>. Recibes un código en tu teléfono para crear una contraseña nueva.</p>`],
    ];
    body.innerHTML = `<div class="mjm-faq">${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary>${a}</details>`).join("")}</div>
      <div class="mjm-vazio" style="border-style:solid">¿No encontraste lo que buscabas?<br>Contacta a PochiDrivers.</div>`;
  }

  function abrir(tela) {
    ({ motoristas, corridas, ajuda })[tela]?.();
  }

  window.MotojaClienteMenu = {
    configurar: (options) => { cfg = { ...cfg, ...options }; },
    abrir,
    fechar,
  };
})();
