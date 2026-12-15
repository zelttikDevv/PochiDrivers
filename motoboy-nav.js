(function () {
  'use strict';

  // Pantalla completa estilo app de conductor: oferta con mapa/ruta antes de aceptar
  // y navegación con GPS después de la aceptación. Este archivo solo cuida la interfaz;
  // aceptar, avisar al cliente, recolección y terminar siguen en motoboy.html.
  const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const ROTA_CACHE_MS = 2 * 60 * 1000;
  const REROTA_METROS = 60;
  const REROTA_MS = 45000;
  // En la línea de la ruta la franja y el tiempo andan con el GPS; solo revisa la ruta de nuevo de vez en cuando.
  const REROTA_NA_ROTA_MS = 120000;
  const FORA_DA_ROTA_M = 40;
  const VELOCIDADE_MOTO_KMH = 28;

  let leafletPromise = null;
  let root = null;
  let mapa = null;
  let camadas = [];
  let marcadorMotoboy = null;
  let watchId = null;
  let ultimaPosicao = null;
  let tela = null; // { modo: 'oferta' | 'nav', cfg }
  let timerContagem = null;
  let seguirMotoboy = true;
  let rotaNav = { chave: '', em: 0, origem: null };
  const rotasCache = new Map();
  // La alarma pertenece a la fila de llamados, no a la apertura/cierre del mapa.
  // Tocar en Aceptar solo la termina después de que el servidor confirme la aceptación.
  function iniciarAlarme() { window.MotojaCallAlerts?.refresh(); }
  function pararAlarme() {}

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function pontoValido(p) {
    return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)) &&
      Math.abs(Number(p.lat)) > 0.1 && Math.abs(Number(p.lon)) > 0.1;
  }

  function distanciaMetros(a, b) {
    if (!pontoValido(a) || !pontoValido(b)) return Infinity;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function textoKm(metros) {
    if (!Number.isFinite(metros)) return '-';
    if (metros < 1000) return `${Math.max(10, Math.round(metros / 10) * 10)} m`;
    return `${(metros / 1000).toFixed(1)} km`;
  }

  function textoMin(segundos) {
    if (!Number.isFinite(segundos)) return '-';
    const min = Math.max(1, Math.round(segundos / 60));
    return min >= 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${min} min`;
  }

  function horaChegada(segundos) {
    if (!Number.isFinite(segundos)) return '';
    return new Date(Date.now() + segundos * 1000).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  }

  function carregarLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = LEAFLET_CSS;
        document.head.appendChild(link);
      }
      const script = document.createElement('script');
      script.src = LEAFLET_JS;
      script.onload = () => resolve(window.L);
      script.onerror = () => {
        leafletPromise = null;
        reject(new Error('No pude cargar el mapa.'));
      };
      document.head.appendChild(script);
    });
    return leafletPromise;
  }

  function posicaoAtual() {
    if (ultimaPosicao && Date.now() - ultimaPosicao.em < 30000) return Promise.resolve(ultimaPosicao);
    if (!navigator.geolocation) return Promise.resolve(ultimaPosicao);
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition((pos) => {
        ultimaPosicao = { lat: pos.coords.latitude, lon: pos.coords.longitude, heading: pos.coords.heading, precisao: pos.coords.accuracy, em: Date.now() };
        resolve(ultimaPosicao);
      }, () => resolve(ultimaPosicao), { enableHighAccuracy: true, maximumAge: 15000, timeout: 12000 });
    });
  }

  async function calcularRota(backend, a, b, opcoes = {}) {
    if (!pontoValido(a) || !pontoValido(b)) return null;
    const chave = [a.lat, a.lon, b.lat, b.lon].map((n) => Number(n).toFixed(4)).join(',') + (opcoes.passos ? ':curvas' : '');
    const cached = rotasCache.get(chave);
    if (cached && Date.now() - cached.em < ROTA_CACHE_MS) return cached.rota;
    const reta = distanciaMetros(a, b);
    const estimada = {
      metros: reta * 1.3,
      segundos: (reta * 1.3) / (VELOCIDADE_MOTO_KMH / 3.6),
      geometria: [[a.lat, a.lon], [b.lat, b.lon]],
      aproximada: true
    };
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const response = await fetch(`${backend}/api/maps/route`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ points: [{ lat: a.lat, lon: a.lon }, { lat: b.lat, lon: b.lon }], ...(opcoes.passos ? { passos: true } : {}) }),
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(data.geometry) || data.geometry.length < 2) throw new Error('rota');
      const metros = Number(data.km) * 1000;
      const rota = {
        metros,
        // La ruta del servidor se calcula para auto; la moto en el tramo urbano
        // suele llegar un poco antes, así que usamos el menor de los dos.
        segundos: Math.min(Number(data.durationSeconds) || Infinity, metros / (VELOCIDADE_MOTO_KMH / 3.6) * 1.15),
        geometria: data.geometry,
        // Curvas de la ruta (servidor nuevo): franja con flecha y voz.
        passos: Array.isArray(data.passos) ? data.passos.filter(pontoValido) : [],
        aproximada: false
      };
      rotasCache.set(chave, { em: Date.now(), rota });
      return rota;
    } catch (_) {
      return estimada;
    }
  }

  // ---------- Curvas da rota: faixa com seta e voz ----------

  const SETAS = {
    direita: '<path d="M7 21v-8a5 5 0 0 1 5-5h7"/><path d="M15 4l4 4-4 4"/>',
    esquerda: '<path d="M17 21v-8a5 5 0 0 0-5-5H5"/><path d="M9 4L5 8l4 4"/>',
    'leve-direita': '<path d="M8 21v-6l9-9"/><path d="M11 5h6v6"/>',
    'leve-esquerda': '<path d="M16 21v-6L7 6"/><path d="M13 5H7v6"/>',
    frente: '<path d="M12 21V4"/><path d="M6 10l6-6 6 6"/>',
    retorno: '<path d="M16 21V10a4 4 0 0 0-8 0v7"/><path d="M4 14l4 4 4-4"/>',
    rotatoria: '<circle cx="11" cy="11" r="4"/><path d="M11 21v-6"/><path d="M14 8l5-5"/><path d="M15 3h4v4"/>'
  };

  function setaSvg(tipo) {
    return `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SETAS[tipo] || SETAS.frente}</svg>`;
  }

  // Metros a lo largo de la línea de la ruta y dónde queda cada curva en ella (calcula una vez por ruta).
  function prepararNavRota(rota) {
    if (!rota) return null;
    if (rota.nav !== undefined) return rota.nav;
    const g = Array.isArray(rota.geometria) ? rota.geometria : [];
    if (rota.aproximada || g.length < 2) {
      rota.nav = null;
      return null;
    }
    const ponto = (i) => ({ lat: g[i][0], lon: g[i][1] });
    const acum = [0];
    for (let i = 1; i < g.length; i += 1) acum.push(acum[i - 1] + distanciaMetros(ponto(i - 1), ponto(i)));
    let inicio = 0;
    const passos = (rota.passos || []).map((p) => {
      // Las curvas vienen en orden: busca siempre de ahí para adelante en la línea.
      let melhor = inicio;
      let menor = Infinity;
      for (let i = inicio; i < g.length; i += 1) {
        const d = distanciaMetros(p, ponto(i));
        if (d < menor) { menor = d; melhor = i; }
      }
      inicio = melhor;
      return { ...p, ao: acum[melhor] };
    });
    rota.nav = { acum, total: acum[acum.length - 1], passos };
    return rota.nav;
  }

  // Dónde está el conductor en la línea: metros ya andados y distancia hasta la línea.
  function progressoNaRota(nav, geometria, eu) {
    const cosLat = Math.cos((eu.lat * Math.PI) / 180);
    const xy = (p) => [(p[1] - eu.lon) * 111320 * cosLat, (p[0] - eu.lat) * 110540];
    let melhor = { fora: Infinity, ao: 0 };
    for (let i = 0; i < geometria.length - 1; i += 1) {
      const [ax, ay] = xy(geometria[i]);
      const [bx, by] = xy(geometria[i + 1]);
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const fora = Math.hypot(ax + t * dx, ay + t * dy);
      if (fora < melhor.fora) melhor = { fora, ao: nav.acum[i] + t * (nav.acum[i + 1] - nav.acum[i]) };
    }
    return melhor;
  }

  function estadoNav(rota) {
    const nav = prepararNavRota(rota);
    if (!nav || !pontoValido(ultimaPosicao) || !(nav.total > 0)) return null;
    const prog = progressoNaRota(nav, rota.geometria, ultimaPosicao);
    const fracao = Math.max(0, nav.total - prog.ao) / nav.total;
    const proxima = nav.passos.find((p) => p.ao > prog.ao + 5) || null;
    return {
      fora: prog.fora,
      gpsBom: !(Number(ultimaPosicao.precisao) > 50),
      restanteMetros: rota.metros * fracao,
      restanteSegundos: rota.segundos * fracao,
      proxima,
      ateProxima: proxima ? proxima.ao - prog.ao : Infinity
    };
  }

  function restanteRota(rota, est) {
    if (est && est.fora <= FORA_DA_ROTA_M + 20) return { metros: est.restanteMetros, segundos: est.restanteSegundos };
    return rota ? { metros: rota.metros, segundos: rota.segundos } : null;
  }

  function htmlFaixa(cfg, rota, est) {
    const alvo = cfg.alvo || {};
    const destino = `${alvo.rotulo || ''}: ${alvo.titulo || '-'}`;
    const resta = restanteRota(rota, est);
    const distancia = resta ? textoKm(resta.metros) : pontoValido(alvo) ? '...' : '-';
    const p = est?.proxima;
    if (p && p.tipo !== 'chegada' && est.fora <= FORA_DA_ROTA_M) {
      return `<div class="mjnav-arrow">${setaSvg(p.tipo)}</div>
        <div class="mjnav-faixa-txt"><b>${esc(textoKm(est.ateProxima))}</b><span class="mjnav-instr">${esc(p.texto)}</span><small>${esc(distancia)} · ${esc(destino)}</small></div>`;
    }
    const recalculando = est && est.gpsBom && est.fora > FORA_DA_ROTA_M;
    return `<div class="mjnav-arrow">${cfg.etapa === 'levar' ? '🏁' : '📍'}</div>
      <div class="mjnav-faixa-txt"><b>${esc(distancia)}</b><span>${esc(destino)}</span>${recalculando ? '<small>Fuera de la ruta · recalculando...</small>' : ''}</div>`;
  }

  function textosEta(cfg, rota, est) {
    const resta = restanteRota(rota, est);
    const distancia = resta ? textoKm(resta.metros) : pontoValido(cfg.alvo) ? '...' : '-';
    const tempo = resta ? textoMin(resta.segundos) : '';
    return {
      big: tempo || distancia,
      meta: `${distancia}${resta ? ` · llegada ${horaChegada(resta.segundos)}` : ''}${rota?.aproximada ? ' · estimado' : ''}`
    };
  }

  // Voz: "En 200 metros, gira a la derecha en la Calle X" y "Ahora, gira a la derecha...".
  const VOZ_CHAVE = 'mjnav-voz';
  const avisosFalados = new Map();
  let vozLiberada = false;

  function temVoz() {
    return typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function';
  }

  function vozLigada() {
    try { return localStorage.getItem(VOZ_CHAVE) !== 'off'; } catch (_) { return true; }
  }

  function falar(texto, forcar) {
    if (!texto || !temVoz() || (!forcar && !vozLigada())) return;
    try {
      const fala = new SpeechSynthesisUtterance(texto);
      fala.lang = 'es-MX';
      const voz = window.speechSynthesis.getVoices().find((v) => /^es[-_]MX/i.test(v.lang));
      if (voz) fala.voice = voz;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(fala);
    } catch (_) {}
  }

  // iPhone solo deja que la app hable después de un toque en la pantalla.
  function liberarVoz() {
    if (vozLiberada || !temVoz()) return;
    vozLiberada = true;
    try {
      const silencio = new SpeechSynthesisUtterance(' ');
      silencio.volume = 0;
      window.speechSynthesis.speak(silencio);
    } catch (_) {}
  }

  function metrosFalados(metros) {
    return metros < 100 ? `${Math.max(10, Math.round(metros / 10) * 10)} metros` : `${Math.round(metros / 50) * 50} metros`;
  }

  function avisarPorVoz(cfg, est) {
    const p = est?.proxima;
    if (!p || !est.gpsBom || est.fora > FORA_DA_ROTA_M) return;
    const chave = `${cfg.id}:${Number(p.lat).toFixed(5)},${Number(p.lon).toFixed(5)}`;
    const ja = avisosFalados.get(chave);
    if (avisosFalados.size > 300) avisosFalados.clear();
    const instrucao = p.texto.charAt(0).toLowerCase() + p.texto.slice(1);
    if (p.tipo === 'chegada') {
      if (est.ateProxima <= 40 && ja !== 'perto') {
        avisosFalados.set(chave, 'perto');
        falar(`Llegaste. ${cfg.alvo?.titulo || ''}`);
      }
      return;
    }
    if (est.ateProxima <= 45) {
      if (ja === 'perto') return;
      avisosFalados.set(chave, 'perto');
      falar(`Ahora, ${instrucao}`);
    } else if (est.ateProxima <= 300 && !ja) {
      avisosFalados.set(chave, 'longe');
      falar(`En ${metrosFalados(est.ateProxima)}, ${instrucao}`);
    }
  }

  // Franja, aviso y botón de voz quedan uno debajo del otro, cualquiera que sea la altura de la franja.
  function posicionarSobreMapa() {
    const banner = ui().querySelector('.mjnav-banner');
    if (!banner) return;
    let baixo = banner.offsetTop + banner.offsetHeight + 8;
    const toast = ui().querySelector('.mjnav-toast');
    if (toast) {
      toast.style.top = `${baixo}px`;
      baixo += toast.offsetHeight + 8;
    }
    const voz = ui().querySelector('[data-mjnav-voz]');
    if (voz) voz.style.top = `${baixo}px`;
  }

  // Con cada GPS: actualiza la franja y el tiempo sin redibujar la pantalla (no estorba a quien escribe).
  function atualizarFaixa(cfg) {
    const atual = tela;
    if (!root || !atual || atual.modo !== 'nav' || atual.cfg !== cfg) return;
    const rota = atual.rota || null;
    const est = rota ? estadoNav(rota) : null;
    const faixa = ui().querySelector('[data-mjnav-faixa]');
    if (faixa) faixa.innerHTML = htmlFaixa(cfg, rota, est);
    const eta = textosEta(cfg, rota, est);
    const big = ui().querySelector('.mjnav-eta-big');
    if (big) big.textContent = eta.big;
    const meta = ui().querySelector('.mjnav-meta');
    if (meta) meta.textContent = eta.meta;
    posicionarSobreMapa();
    avisarPorVoz(cfg, est);
  }

  function garantirRoot() {
    if (root) return root;
    root = document.createElement('div');
    root.className = 'mjnav hidden';
    root.innerHTML = '<div class="mjnav-map" id="mjnav-map"></div><div class="mjnav-ui"></div>';
    document.body.appendChild(root);
    return root;
  }

  async function prepararMapa(centro) {
    const L = await carregarLeaflet();
    garantirRoot();
    if (!mapa) {
      mapa = L.map(root.querySelector('.mjnav-map'), { zoomControl: false, attributionControl: true })
        .setView(centro ? [centro.lat, centro.lon] : [20.51, -86.95], 15);
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(mapa);
      mapa.on('dragstart', () => {
        seguirMotoboy = false;
        root.querySelector('[data-mjnav-centralizar]')?.classList.add('show');
      });
    }
    setTimeout(() => mapa.invalidateSize(), 60);
    return L;
  }

  function limparCamadas() {
    camadas.forEach((camada) => mapa?.removeLayer(camada));
    camadas = [];
  }

  function adicionar(camada) {
    camada.addTo(mapa);
    camadas.push(camada);
    return camada;
  }

  function iconeNumero(L, numero, estado) {
    return L.divIcon({
      className: 'mjnav-icon',
      html: `<span class="mjnav-pin num ${estado || ''}">${estado === 'feita' ? '✓' : esc(numero)}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15]
    });
  }

  function iconePino(L, tipo) {
    const html = tipo === 'coleta'
      ? '<span class="mjnav-pin coleta"></span>'
      : tipo === 'pacote'
        ? '<span class="mjnav-pin pacote">📦</span>'
        : '<span class="mjnav-pin destino"><i></i></span>';
    return L.divIcon({ className: 'mjnav-icon', html, iconSize: [30, 36], iconAnchor: [15, tipo === 'destino' ? 34 : 15] });
  }

  function atualizarMarcadorMotoboy(L, pos) {
    if (!pontoValido(pos)) return;
    const rotacao = Number.isFinite(pos.heading) ? pos.heading : 0;
    const html = `<span class="mjnav-moto" style="transform:rotate(${rotacao}deg)"></span>`;
    if (!marcadorMotoboy || !marcadorMotoboy._map) {
      marcadorMotoboy = L.marker([pos.lat, pos.lon], {
        icon: L.divIcon({ className: 'mjnav-icon', html, iconSize: [44, 44], iconAnchor: [22, 22] }),
        zIndexOffset: 1000
      }).addTo(mapa);
    } else {
      marcadorMotoboy.setLatLng([pos.lat, pos.lon]);
      const el = marcadorMotoboy.getElement()?.querySelector('.mjnav-moto');
      if (el) el.style.transform = `rotate(${rotacao}deg)`;
    }
  }

  function etiqueta(L, geometria, html, classe) {
    if (!Array.isArray(geometria) || !geometria.length) return;
    const meio = geometria[Math.floor(geometria.length / 2)];
    adicionar(L.marker(meio, {
      icon: L.divIcon({ className: 'mjnav-icon', html: `<span class="mjnav-chip ${classe || ''}">${html}</span>`, iconSize: [0, 0] }),
      interactive: false,
      zIndexOffset: 800
    }));
  }

  function linha(L, geometria, cor, tracejada) {
    if (!Array.isArray(geometria) || geometria.length < 2) return null;
    if (!tracejada) adicionar(L.polyline(geometria, { color: cor, weight: 11, opacity: 0.25, lineCap: 'round', lineJoin: 'round' }));
    return adicionar(L.polyline(geometria, {
      color: cor,
      weight: tracejada ? 4 : 6,
      opacity: 0.95,
      dashArray: tracejada ? '2 9' : null,
      lineCap: 'round',
      lineJoin: 'round'
    }));
  }

  function enquadrar(pontos, rodape) {
    const validos = pontos.filter(pontoValido).map((p) => [p.lat, p.lon]);
    if (!mapa || !validos.length) return;
    if (validos.length === 1) {
      mapa.setView(validos[0], 16);
      return;
    }
    mapa.fitBounds(validos, { paddingTopLeft: [40, 110], paddingBottomRight: [40, rodape + 30], maxZoom: 17 });
  }

  function iniciarGps(aoMover) {
    pararGps();
    if (!navigator.geolocation) return;
    watchId = navigator.geolocation.watchPosition((pos) => {
      if (!Number.isFinite(pos.coords.accuracy) || pos.coords.accuracy > 150) return;
      ultimaPosicao = { lat: pos.coords.latitude, lon: pos.coords.longitude, heading: pos.coords.heading, precisao: pos.coords.accuracy, em: Date.now() };
      aoMover(ultimaPosicao);
    }, () => {}, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
  }

  function pararGps() {
    if (watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  function pararContagem() {
    if (timerContagem) clearInterval(timerContagem);
    timerContagem = null;
  }

  function mostrar() {
    garantirRoot();
    root.classList.remove('hidden');
    document.documentElement.classList.add('mjnav-aberto');
    // Rodando por el GPS de la app la pantalla no puede apagarse (igual que Google Maps).
    window.MotojaTelaAcesa?.ligar('mapa');
  }

  function fechar() {
    pararAlarme();
    pararGps();
    pararContagem();
    tela = null;
    if (root) root.classList.add('hidden');
    document.documentElement.classList.remove('mjnav-aberto');
    window.MotojaTelaAcesa?.desligar('mapa');
  }

  function ui() {
    return root.querySelector('.mjnav-ui');
  }

  function alturaRodape() {
    return root.querySelector('.mjnav-sheet')?.offsetHeight || 320;
  }

  // ---------- Oferta (antes de aceitar) ----------

  function anelContagem(restanteMs, totalMs) {
    const circ = 2 * Math.PI * 23;
    const fracao = totalMs > 0 ? Math.max(0, Math.min(1, restanteMs / totalMs)) : 0;
    const seg = Math.ceil(restanteMs / 1000);
    const texto = seg >= 60 ? `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}` : String(seg);
    return `<svg width="58" height="58" viewBox="0 0 58 58"><circle cx="29" cy="29" r="23" class="trilho"/><circle cx="29" cy="29" r="23" class="progresso" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${(circ * (1 - fracao)).toFixed(1)}"/></svg><span>${texto}</span>`;
  }

  function htmlParadas(cfg, tempoAteColeta) {
    const total = Number(cfg.lote?.total || 0);
    const numeros = total > 1 && total <= 30
      ? `<div class="mjnav-notas">${Array.from({ length: total }, (_, i) => `<i>${i + 1}</i>`).join('')}</div>`
      : '';
    return `<div class="mjnav-stops">
      <div class="mjnav-stop"><b>${esc(cfg.coleta?.titulo || '-')}</b><span>${esc(cfg.coleta?.detalhe || '')}${tempoAteColeta ? `${cfg.coleta?.detalhe ? ' · ' : ''}<em>${esc(tempoAteColeta)}</em> de ti` : ''}</span></div>
      <div class="mjnav-stop fim"><b>${esc(cfg.destino?.titulo || '-')}</b><span>${esc(cfg.destino?.detalhe || '')}</span>${numeros}</div>
    </div>`;
  }

  // Cuenta del servicio: total cobrado, comisión de la app y cuánto recibe el conductor.
  function htmlConta(conta) {
    if (!Array.isArray(conta) || !conta.length) return '';
    return `<div class="mjnav-conta">${conta.map((linha) =>
      `<div class="${esc(linha.classe || '')}"><span>${esc(linha.rotulo)}</span><b>${esc(linha.valor)}</b></div>`).join('')}</div>`;
  }

  function renderOferta(cfg, rotaColeta) {
    const ateColeta = rotaColeta ? textoKm(rotaColeta.metros) : '...';
    const tempoColeta = rotaColeta ? textoMin(rotaColeta.segundos) : '';
    ui().innerHTML = `
      <div class="mjnav-top">
        <button type="button" class="mjnav-round" data-mjnav-recusar aria-label="Cerrar">✕</button>
        <span class="mjnav-pill"><i class="online"></i>${esc(cfg.topo || 'En línea')}</span>
      </div>
      <section class="mjnav-sheet" role="dialog" aria-label="Nueva ${esc(cfg.tipo === 'entrega' ? 'entrega' : 'viaje')}">
        <div class="mjnav-grab"></div>
        <div class="mjnav-offerhead">
          <div>
            <div class="mjnav-tag">${esc(cfg.tag)}</div>
            <div class="mjnav-price">${esc(cfg.ganhoTexto)}<small>${esc(cfg.ganhoLegenda || '')}</small></div>
          </div>
          ${cfg.expiraEmMs ? `<div class="mjnav-ring" data-mjnav-ring>${anelContagem(cfg.expiraEmMs - Date.now(), cfg.duracaoMs)}</div>` : ''}
        </div>
        ${htmlConta(cfg.conta)}
        <div class="mjnav-stats">
          <div><b>${esc(ateColeta)}</b><span>${cfg.tipo === 'entrega' ? 'hasta la recolección' : 'hasta buscar'}</span></div>
          ${cfg.meio
            ? `<div><b>${esc(cfg.meio.valor)}</b><span>${esc(cfg.meio.rotulo)}</span></div>`
            : `<div><b>${esc(cfg.kmViagemTexto || '-')}</b><span>${cfg.tipo === 'entrega' ? 'de la entrega' : 'del viaje'}</span></div>`}
          <div><b>${esc(cfg.extra?.valor || '-')}</b><span>${esc(cfg.extra?.rotulo || '')}</span></div>
        </div>
        ${htmlParadas(cfg, tempoColeta)}
        ${cfg.observacao ? `<p class="mjnav-obs">${esc(cfg.observacao)}</p>` : ''}
        <p class="mjnav-erro" data-mjnav-erro hidden></p>
        <button type="button" class="mjnav-btn" data-mjnav-aceitar>${esc(cfg.textoAceitar)}</button>
        <button type="button" class="mjnav-ghost" data-mjnav-recusar>Rechazar</button>
      </section>`;
    ui().querySelectorAll('[data-mjnav-recusar]').forEach((btn) => {
      btn.onclick = () => {
        const recusar = cfg.onRecusar;
        fechar();
        recusar?.();
      };
    });
    const aceitar = ui().querySelector('[data-mjnav-aceitar]');
    aceitar.onclick = async () => {
      const erro = ui().querySelector('[data-mjnav-erro]');
      pararAlarme();
      aceitar.disabled = true;
      aceitar.textContent = 'Aceptando...';
      erro.hidden = true;
      try {
        pararContagem();
        await cfg.onAceitar();
      } catch (error) {
        if (tela?.cfg !== cfg) return;
        erro.textContent = error?.message || `No pude aceptar este ${cfg.tipo === 'entrega' ? 'entrega' : 'viaje'}.`;
        erro.hidden = false;
        aceitar.disabled = false;
        aceitar.textContent = `Intentar aceptar ${cfg.tipo === 'entrega' ? 'entrega' : 'viaje'}`;
      }
    };
  }

  async function abrirOferta(cfg) {
    pararGps();
    pararContagem();
    tela = { modo: 'oferta', cfg };
    mostrar();
    root.dataset.modo = 'oferta';
    if (cfg.alarme) iniciarAlarme();
    else pararAlarme();
    renderOferta(cfg, null);
    if (cfg.expiraEmMs) {
      timerContagem = setInterval(() => {
        if (tela?.cfg !== cfg) return pararContagem();
        const restante = cfg.expiraEmMs - Date.now();
        if (restante <= 0) {
          const expirou = cfg.onExpirar;
          fechar();
          expirou?.();
          return;
        }
        const ring = ui().querySelector('[data-mjnav-ring]');
        if (ring) ring.innerHTML = anelContagem(restante, cfg.duracaoMs);
      }, 1000);
    }
    let L;
    try {
      [L] = await Promise.all([prepararMapa(cfg.coleta), posicaoAtual()]);
    } catch (_) {
      return;
    }
    if (tela?.cfg !== cfg) return;
    const eu = ultimaPosicao;
    const [rotaColeta, rotaViagem] = await Promise.all([
      calcularRota(cfg.backend, eu, cfg.coleta),
      calcularRota(cfg.backend, cfg.coleta, cfg.destino)
    ]);
    if (tela?.cfg !== cfg) return;
    limparCamadas();
    linha(L, rotaViagem?.geometria, '#ff7200', false);
    linha(L, rotaColeta?.geometria, '#9aa3b5', true);
    if (rotaColeta) etiqueta(L, rotaColeta.geometria, `${esc(textoKm(rotaColeta.metros))} · ${esc(textoMin(rotaColeta.segundos))}<small>${cfg.tipo === 'entrega' ? 'hasta la recolección' : 'hasta el pasajero'}</small>`, 'cinza');
    if (rotaViagem) etiqueta(L, rotaViagem.geometria, `${esc(textoKm(rotaViagem.metros))}<small>${cfg.tipo === 'entrega' ? 'entrega' : 'viaje'}</small>`);
    if (pontoValido(cfg.coleta)) adicionar(L.marker([cfg.coleta.lat, cfg.coleta.lon], { icon: iconePino(L, cfg.tipo === 'entrega' ? 'pacote' : 'coleta') }));
    if (pontoValido(cfg.destino)) adicionar(L.marker([cfg.destino.lat, cfg.destino.lon], { icon: iconePino(L, 'destino') }));
    else if (cfg.lote && pontoValido(cfg.coleta)) {
      etiqueta(L, [[cfg.coleta.lat, cfg.coleta.lon]], `${esc(cfg.lote.total)} ${Number(cfg.lote.total) > 1 ? 'entregas' : 'entrega'}<small>direcciones en las notas</small>`, 'nota');
    }
    atualizarMarcadorMotoboy(L, eu);
    renderOferta(cfg, rotaColeta);
    if (!pontoValido(eu)) {
      const erro = ui().querySelector('[data-mjnav-erro]');
      erro.textContent = 'Activa la ubicación para ver la distancia hasta la recolección.';
      erro.hidden = false;
    }
    enquadrar([eu, cfg.coleta, cfg.destino], alturaRodape());
  }

  // ---------- Navegacao (depois de aceitar) ----------

  // ---------- Lote "dirección por la nota" ----------
  // La empresa solo informó cuántas entregas son; el conductor escribe la dirección
  // de cada nota y se vuelve un número en el mapa. Queda guardado en este celular.
  const PARADAS_PREFIXO = 'mjnav-paradas:';
  const PARADAS_VALIDADE_MS = 3 * 24 * 60 * 60 * 1000;
  let paradaFormAberto = '';
  let paradaFocar = '';

  function lerParadas(id) {
    try {
      const dados = JSON.parse(localStorage.getItem(PARADAS_PREFIXO + id) || 'null');
      if (dados && Array.isArray(dados.lista)) return dados;
    } catch (_) {}
    return { lista: [], ativa: '' };
  }

  function salvarParadas(id, dados) {
    try {
      localStorage.setItem(PARADAS_PREFIXO + id, JSON.stringify({ ...dados, em: Date.now() }));
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const chave = localStorage.key(i);
        if (!chave?.startsWith(PARADAS_PREFIXO) || chave === PARADAS_PREFIXO + id) continue;
        const antigo = JSON.parse(localStorage.getItem(chave) || 'null');
        if (!antigo?.em || Date.now() - antigo.em > PARADAS_VALIDADE_MS) localStorage.removeItem(chave);
      }
    } catch (_) {}
  }

  const MOTIVOS_PROBLEMA = {
    ninguem_atende: 'Nadie atiende',
    endereco_nao_existe: 'No encontré la dirección',
    cliente_recusou: 'El cliente rechazó',
    outro: 'Otro problema'
  };
  let paradaProblema = '';
  // Lista de las notas recogida (por defecto): en la hoja queda solo la entrega del momento y el
  // mapa gana espacio. El botón "Notas" o jalar la hoja hacia arriba abre todo.
  let listaAberta = '';

  // Celular cambiado o app reinstalada: la lista vuelve del servidor.
  function restaurarDoServidor(cfg) {
    const salvas = cfg.paradas?.salvas;
    if (!Array.isArray(salvas) || !salvas.length || lerParadas(cfg.id).lista.length) return;
    salvarParadas(cfg.id, {
      ativa: '',
      lista: salvas.map((p) => ({
        id: p.id, texto: p.texto, encontrado: p.encontrado || '', lat: Number(p.lat) || 0, lon: Number(p.lon) || 0,
        entregue: p.status === 'entregue', entregueEm: Number(p.entregueEm) || 0, problema: p.status === 'nao_encontrado' ? p.problema || 'outro' : ''
      }))
    });
  }

  // Manda la lista al servidor (la tienda acompaña y la app aprende las direcciones).
  const sincronizacoes = new Map();
  function sincronizarParadas(cfg) {
    if (!cfg.backend || !cfg.prova?.driverCpf) return;
    clearTimeout(sincronizacoes.get(cfg.id));
    sincronizacoes.set(cfg.id, setTimeout(() => {
      sincronizacoes.delete(cfg.id);
      const dados = lerParadas(cfg.id);
      const paradas = dados.lista.map((p) => ({
        id: p.id, texto: p.texto, encontrado: p.encontrado, lat: p.lat, lon: p.lon, entregueEm: p.entregueEm || 0,
        status: p.entregue ? 'entregue' : p.problema ? 'nao_encontrado' : 'pendente', problema: p.problema || '', gpsEntrega: p.gpsEntrega || null
      }));
      fetch(`${cfg.backend}/api/deliveries/${encodeURIComponent(cfg.id)}/notas`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...cfg.prova, paradas })
      }).catch(() => {});
    }, 1200));
  }

  // Distancia por la calle hasta cada parada (el servidor consulta OSRM); sin respuesta, línea recta.
  const distRua = { chave: '', origem: null, em: 0, metros: new Map() };
  function distanciaAteMim(p) {
    if (!pontoValido(ultimaPosicao)) return Infinity;
    const rua = distRua.metros.get(p.id);
    return Number.isFinite(rua) ? rua : distanciaMetros(ultimaPosicao, p);
  }

  async function atualizarDistanciasRua(cfg) {
    const pendentes = lerParadas(cfg.id).lista.filter((p) => !p.entregue && !p.problema && pontoValido(p));
    if (!pontoValido(ultimaPosicao) || pendentes.length < 2) return false;
    const chave = pendentes.map((p) => p.id).join(',');
    const moveu = distRua.origem ? distanciaMetros(distRua.origem, ultimaPosicao) : Infinity;
    if (chave === distRua.chave && moveu < 150 && Date.now() - distRua.em < 90000) return false;
    const origem = { lat: ultimaPosicao.lat, lon: ultimaPosicao.lon };
    Object.assign(distRua, { chave, origem, em: Date.now() });
    try {
      const response = await fetch(`${cfg.backend}/api/maps/distances`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ origem, destinos: pendentes.map((p) => ({ lat: p.lat, lon: p.lon })) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(data.distancias)) return false;
      distRua.metros = new Map(pendentes.map((p, i) => [p.id, Number.isFinite(data.distancias[i]) ? data.distancias[i] : NaN]));
      return true;
    } catch (_) {
      return false;
    }
  }

  function paradaMaisPerta(pendentes) {
    const comMapa = pendentes.filter(pontoValido);
    if (!comMapa.length || !pontoValido(ultimaPosicao)) return comMapa[0] || pendentes[0] || null;
    return comMapa.reduce((melhor, p) => (distanciaAteMim(p) < distanciaAteMim(melhor) ? p : melhor));
  }

  // El objetivo de la navegación es la parada elegida ("Ir") o, sin elección, la más cercana por la calle.
  // Entrega con problema (cliente no encontrado) sale de la fila hasta que la tienda responda.
  function aplicarAlvoParadas(cfg) {
    if (!cfg.paradas) return;
    restaurarDoServidor(cfg);
    const dados = lerParadas(cfg.id);
    const pendentes = dados.lista.filter((p) => !p.entregue && !p.problema);
    let ativa = pendentes.find((p) => p.id === dados.ativa);
    const perto = paradaMaisPerta(pendentes);
    if (!ativa || (!dados.ativaManual && perto && perto !== ativa)) {
      ativa = perto;
      if ((ativa?.id || '') !== (dados.ativa || '')) salvarParadas(cfg.id, { ...dados, ativa: ativa?.id || '', ativaManual: false });
    }
    const comProblema = dados.lista.filter((p) => !p.entregue && p.problema).length;
    cfg.alvo = ativa
      ? { lat: ativa.lat, lon: ativa.lon, titulo: ativa.texto, busca: ativa.texto, rotulo: `Entrega ${dados.lista.indexOf(ativa) + 1}` }
      : { lat: 0, lon: 0, titulo: comProblema ? `${comProblema} con problema · habla con la tienda` : dados.lista.length ? 'todas marcadas como entregadas' : 'agrega las direcciones abajo', rotulo: 'Direcciones de las notas' };
  }

  async function buscarEndereco(cfg, texto) {
    const dica = cfg.paradas?.cidade || '';
    const params = new URLSearchParams({
      text: dica && !texto.toLowerCase().includes(dica.split(',')[0].toLowerCase()) ? `${texto}, ${dica} - QR` : texto,
      original: texto,
      limit: '4'
    });
    if (pontoValido(ultimaPosicao)) params.set('bias', `proximity:${ultimaPosicao.lon.toFixed(5)},${ultimaPosicao.lat.toFixed(5)}`);
    const response = await fetch(`${cfg.backend}/api/maps/geocode?${params}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'No pude buscar la dirección ahora.');
    const achados = (data.features || []).map((feature) => {
      const props = feature.properties || {};
      const coords = feature.geometry?.coordinates || [];
      return { lat: Number(props.lat ?? coords[1]), lon: Number(props.lon ?? coords[0]), formatado: props.formatted || texto };
    }).filter(pontoValido).slice(0, 4);
    // Sin resultado, el servidor manda las calles parecidas del registro ("Calle X - Colonia").
    const sugestoes = achados.length ? [] : (Array.isArray(data.suggestions) ? data.suggestions : []).map(String).filter(Boolean).slice(0, 3);
    return { achados, sugestoes, mensagem: data.message || '' };
  }

  // "Calle X - Colonia" + número escrito -> "Calle X, 120, Colonia" para buscar de nuevo.
  function textoDaSugestao(sugestao, digitado) {
    const [rua, bairro] = sugestao.split(' - ');
    const semRua = digitado.replace(/^[^,\d]*/, '');
    const numero = semRua.match(/\b(\d{1,5}[a-z]?)\b/i)?.[1] || '';
    return [rua, numero, bairro].filter(Boolean).join(', ');
  }

  function carregarLeitorNota() {
    if (window.MotoNota) return Promise.resolve(window.MotoNota);
    return new Promise((ok, erro) => {
      const script = document.createElement('script');
      script.src = './motoboy-nota.js?v=3';
      script.onload = () => (window.MotoNota ? ok(window.MotoNota) : erro(new Error('leitor')));
      script.onerror = () => erro(new Error('leitor'));
      document.head.appendChild(script);
    });
  }

  function estadoParadas(cfg) {
    const dados = lerParadas(cfg.id);
    const total = Number(cfg.paradas?.total || 0);
    const pendentes = dados.lista.filter((p) => !p.entregue && !p.problema);
    const comProblema = dados.lista.filter((p) => !p.entregue && p.problema);
    const perto = paradaMaisPerta(pendentes);
    const destaque = pendentes.find((p) => p.id === dados.ativa) || perto || pendentes[0] || comProblema[0] || null;
    const faltam = total - dados.lista.length;
    const entregues = dados.lista.filter((p) => p.entregue).length;
    // Faltando dirección, con el campo abierto o con problema en otra parada, la lista queda abierta.
    const forcada = faltam > 0 || paradaFormAberto === cfg.id || (!!paradaProblema && paradaProblema !== destaque?.id);
    return { dados, total, pendentes, comProblema, perto, destaque, faltam, entregues, forcada, aberta: forcada || listaAberta === cfg.id };
  }

  function linhaParada(p, estado, compacta) {
    const { dados, pendentes, perto } = estado;
    const numero = dados.lista.indexOf(p) + 1;
    const ativa = !p.entregue && !p.problema && p.id === dados.ativa;
    let info;
    if (p.entregue) {
      info = esc(`Entregado${p.entregueEm ? ` ${new Date(p.entregueEm).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : ''}`);
    } else if (p.problema) {
      info = `<em class="mjnav-problema-tag">⚠️ ${esc(MOTIVOS_PROBLEMA[p.problema] || 'Problema')} · tienda avisada</em>`;
    } else {
      const dist = pontoValido(p) ? textoKm(distanciaAteMim(p)) : 'sin mapa';
      const pelaRua = Number.isFinite(distRua.metros.get(p.id)) ? ' por la calle' : '';
      const marcas = [p === perto && pendentes.length > 1 ? 'más cerca' : '', ativa ? 'yendo ahora' : ''].filter(Boolean).join(' · ');
      info = `${esc(dist === '-' ? '' : dist)}${dist !== '-' && dist !== 'sin mapa' ? `${pelaRua}` : ''}${marcas ? `${dist === '-' ? '' : ' · '}<em>${marcas}</em>` : dist !== '-' && dist !== 'sin mapa' ? ' de ti' : ''}`;
    }
    // Recogida: sin "Ir" y sin ✕ (quedan en la lista entera), para no borrar la dirección sin querer.
    const botoes = p.entregue
      ? `<button type="button" class="mjnav-mini" data-mjnav-desfazer="${esc(p.id)}" aria-label="Deshacer entrega ${numero}">↺</button>`
      : p.problema
        ? `<button type="button" class="mjnav-mini" data-mjnav-voltar="${esc(p.id)}" aria-label="Volver la entrega ${numero} a la fila">↺ Fila</button><button type="button" class="mjnav-mini ok" data-mjnav-ok="${esc(p.id)}" aria-label="Marcar entrega ${numero} como entregada">✓</button>`
        : `${ativa || compacta ? '' : `<button type="button" class="mjnav-mini" data-mjnav-ir="${esc(p.id)}">Ir</button>`}<button type="button" class="mjnav-mini ok" data-mjnav-ok="${esc(p.id)}" aria-label="Marcar entrega ${numero} como entregada">${ativa || compacta ? '✓ Entregada' : '✓'}</button><button type="button" class="mjnav-mini aviso" data-mjnav-problema="${esc(p.id)}" aria-label="No encontré al cliente de la entrega ${numero}">⚠️</button>${compacta ? '' : `<button type="button" class="mjnav-mini x" data-mjnav-del="${esc(p.id)}" aria-label="Quitar dirección ${numero}">✕</button>`}`;
    const painel = paradaProblema === p.id && !p.entregue
      ? `<div class="mjnav-problema" data-mjnav-problema-painel="${esc(p.id)}">
          <b>¿Cuál es el problema en la entrega ${numero}?</b>
          <div class="mjnav-motivos">${Object.entries(MOTIVOS_PROBLEMA).map(([chave, texto]) => `<button type="button" class="mjnav-mini" data-mjnav-motivo="${chave}">${esc(texto)}</button>`).join('')}</div>
          <input type="text" data-mjnav-problema-obs maxlength="200" placeholder="Detalle para la tienda (opcional)">
          <div class="mjnav-motivos"><button type="button" class="mjnav-mini laranja" data-mjnav-problema-enviar disabled>Avisar a la tienda</button><button type="button" class="mjnav-mini" data-mjnav-problema-cancelar>Cancelar</button></div>
        </div>`
      : '';
    return `<div class="mjnav-parada${ativa || (compacta && !p.problema) ? ' ativa' : ''}${p.entregue ? ' feita' : ''}${p.problema ? ' problema' : ''}">
      <span class="mjnav-num">${p.entregue ? '✓' : numero}</span>
      <div class="mjnav-parada-txt"><b>${esc(p.texto)}</b><span>${info}</span></div>
      ${botoes}
    </div>${painel}`;
  }

  function htmlParadasNav(cfg) {
    if (!cfg.paradas) return '';
    const estado = estadoParadas(cfg);
    const { dados, total, pendentes, comProblema, faltam, entregues } = estado;
    if (!estado.aberta) {
      const tudoFeito = `<div class="mjnav-parada fim"><span class="mjnav-num">✓</span><div class="mjnav-parada-txt"><b>${entregues === 1 ? 'Entrega marcada' : `Las ${entregues} entregas marcadas`}</b><span>Ahora toca el botón verde para concluir.</span></div></div>`;
      return `<div class="mjnav-paradas compacta">${estado.destaque ? linhaParada(estado.destaque, estado, true) : tudoFeito}</div>`;
    }
    const resumo = faltam > 0
      ? `${dados.lista.length} de ${total} direcciones · ${faltam === 1 ? 'falta 1' : `faltan ${faltam}`}`
      : `${entregues} de ${dados.lista.length} entregadas${comProblema.length ? ` · ${comProblema.length} con problema` : ''}`;
    // Pendientes de la más cercana (por la calle) a la más lejana; después las con problema; entregadas al final.
    const ordenadas = [...pendentes]
      .sort((a, b) => (pontoValido(ultimaPosicao) ? distanciaAteMim(a) - distanciaAteMim(b) : 0) || 0)
      .concat(comProblema, dados.lista.filter((p) => p.entregue));
    const linhas = ordenadas.map((p) => linhaParada(p, estado, false)).join('');
    const formAberto = faltam > 0 || paradaFormAberto === cfg.id;
    return `<div class="mjnav-paradas">
      <div class="mjnav-paradas-head"><div><b>📝 Direcciones de las notas</b><span>${esc(resumo)}</span></div>${estado.forcada ? '' : '<button type="button" class="mjnav-mini" data-mjnav-lista aria-expanded="true">▴ Recoger</button>'}</div>
      ${linhas}
      ${formAberto
        ? `<form class="mjnav-add" data-mjnav-add-form>
            <button type="button" class="mjnav-mini mjnav-cam" data-mjnav-cam aria-label="Escanear la dirección de la nota con la cámara">📷</button>
            <input type="file" accept="image/*" data-mjnav-foto hidden>
            <input type="text" name="endereco" placeholder="Dirección de la nota ${dados.lista.length + 1}: calle, número, colonia" autocomplete="off" enterkeyhint="search" maxlength="160">
            <button type="submit" class="mjnav-mini laranja">Buscar</button>
          </form>
          <div class="mjnav-resultados" data-mjnav-resultados></div>`
        : '<button type="button" class="mjnav-act mjnav-add-btn" data-mjnav-add>+ Agregar dirección</button>'}
    </div>`;
  }

  function ligarParadas(cfg) {
    const caixa = cfg.paradas && ui().querySelector('.mjnav-paradas');
    if (!caixa) return;
    const atualizar = (focar) => {
      if (tela) tela.editando = false;
      paradaFocar = focar ? cfg.id : '';
      sincronizarParadas(cfg);
      aplicarAlvoParadas(cfg);
      renderNav(cfg, null);
      if (window.L && tela?.cfg === cfg) {
        atualizarRotaNav(window.L, cfg, true).then(() => {
          paradaFocar = '';
          if (tela?.cfg !== cfg) return;
          // Muestra en el mapa todos los números que faltan; el botón ◎ vuelve a seguir el GPS.
          const pendentes = lerParadas(cfg.id).lista.filter((p) => !p.entregue && pontoValido(p));
          if (pendentes.length > 1) {
            seguirMotoboy = false;
            root.querySelector('[data-mjnav-centralizar]')?.classList.add('show');
            enquadrar([ultimaPosicao, ...pendentes], alturaRodape());
          } else enquadrarNav(cfg);
        });
      }
    };
    const mudar = (id, fn) => {
      const dados = lerParadas(cfg.id);
      const parada = dados.lista.find((p) => p.id === id);
      if (!parada) return;
      fn(parada, dados);
      salvarParadas(cfg.id, dados);
      atualizar(false);
    };
    caixa.querySelectorAll('[data-mjnav-ir]').forEach((btn) => {
      btn.onclick = () => mudar(btn.dataset.mjnavIr, (p, dados) => { dados.ativa = p.id; dados.ativaManual = true; });
    });
    caixa.querySelectorAll('[data-mjnav-ok]').forEach((btn) => {
      btn.onclick = () => mudar(btn.dataset.mjnavOk, (p, dados) => {
        p.entregue = true;
        p.entregueEm = Date.now();
        p.problema = '';
        // Onde o motoboy estava ao entregar: ensina o app onde esse endereco fica.
        const gpsRecente = pontoValido(ultimaPosicao) && Date.now() - Number(ultimaPosicao.em || 0) < 60000;
        p.gpsEntrega = gpsRecente ? { lat: ultimaPosicao.lat, lon: ultimaPosicao.lon, precisao: Math.round(Number(ultimaPosicao.precisao) || 9999), em: Date.now() } : null;
        if (dados.ativa === p.id) dados.ativa = '';
      });
    });
    caixa.querySelectorAll('[data-mjnav-desfazer]').forEach((btn) => {
      btn.onclick = () => mudar(btn.dataset.mjnavDesfazer, (p) => {
        p.entregue = false;
        p.entregueEm = 0;
        p.gpsEntrega = null;
      });
    });
    caixa.querySelectorAll('[data-mjnav-voltar]').forEach((btn) => {
      btn.onclick = () => mudar(btn.dataset.mjnavVoltar, (p) => { p.problema = ''; });
    });
    // ⚠️ No encontré al cliente: elige el motivo, avisa a la tienda por el chat (suena en la empresa)
    // y la entrega va al final de la fila.
    caixa.querySelectorAll('[data-mjnav-problema]').forEach((btn) => {
      btn.onclick = () => {
        paradaProblema = btn.dataset.mjnavProblema;
        if (tela) tela.editando = true;
        renderNav(cfg, tela?.rota || null);
      };
    });
    const painel = caixa.querySelector('[data-mjnav-problema-painel]');
    if (painel) {
      let motivo = '';
      const enviar = painel.querySelector('[data-mjnav-problema-enviar]');
      painel.querySelectorAll('[data-mjnav-motivo]').forEach((btn) => {
        btn.onclick = () => {
          motivo = btn.dataset.mjnavMotivo;
          painel.querySelectorAll('[data-mjnav-motivo]').forEach((b) => b.classList.toggle('laranja', b === btn));
          enviar.disabled = false;
        };
      });
      painel.querySelector('[data-mjnav-problema-cancelar]').onclick = () => {
        paradaProblema = '';
        atualizar(false);
      };
      enviar.onclick = async () => {
        const id = painel.dataset.mjnavProblemaPainel;
        const obs = painel.querySelector('[data-mjnav-problema-obs]').value.trim();
        const dados = lerParadas(cfg.id);
        const parada = dados.lista.find((p) => p.id === id);
        if (!parada || !motivo) return;
        enviar.disabled = true;
        enviar.textContent = 'Avisando...';
        const numero = dados.lista.indexOf(parada) + 1;
        const texto = `⚠️ Entrega ${numero} (${parada.texto}): ${MOTIVOS_PROBLEMA[motivo]}.${obs ? ` ${obs.replace(/[.!?\s]*$/, '.')}` : ''} ¿Me puedes ayudar?`;
        try {
          const response = await fetch(`${cfg.backend}/api/deliveries/${encodeURIComponent(cfg.id)}/chat/send`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...cfg.prova, texto })
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.message || 'No pude avisar a la tienda ahora.');
        } catch (error) {
          enviar.disabled = false;
          enviar.textContent = 'Avisar a la tienda';
          alert(`${error.message || 'No pude avisar a la tienda ahora.'} Inténtalo de nuevo o llama a la tienda.`);
          return;
        }
        paradaProblema = '';
        mudar(id, (p, d) => {
          p.problema = motivo;
          if (d.ativa === p.id) { d.ativa = ''; d.ativaManual = false; }
        });
        cfg.cliente?.chat?.();
      };
    }
    caixa.querySelectorAll('[data-mjnav-del]').forEach((btn) => {
      btn.onclick = () => {
        const dados = lerParadas(cfg.id);
        const parada = dados.lista.find((p) => p.id === btn.dataset.mjnavDel);
        if (!parada || !confirm(`¿Quitar la dirección "${parada.texto}"?`)) return;
        dados.lista = dados.lista.filter((p) => p !== parada);
        if (dados.ativa === parada.id) dados.ativa = '';
        salvarParadas(cfg.id, dados);
        atualizar(false);
      };
    });
    const abrirForm = caixa.querySelector('[data-mjnav-add]');
    if (abrirForm) abrirForm.onclick = () => {
      paradaFormAberto = cfg.id;
      renderNav(cfg, tela?.rota || null);
      ui().querySelector('[data-mjnav-add-form] input[name="endereco"]')?.focus();
    };
    const form = caixa.querySelector('[data-mjnav-add-form]');
    if (!form) return;
    const input = form.querySelector('input[name="endereco"]');
    const resultados = caixa.querySelector('[data-mjnav-resultados]');
    // Después de agregar una dirección, ya deja el campo listo para la próxima nota.
    if (paradaFocar === cfg.id) input.focus();
    // Mientras escribe, el GPS y la lista no redibujan la pantalla (perdería el texto).
    input.oninput = () => {
      if (tela) tela.editando = !!input.value.trim();
    };
    const adicionar = (texto, achado) => {
      const dados = lerParadas(cfg.id);
      dados.lista.push({
        id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        texto,
        encontrado: achado?.formatado || '',
        lat: achado ? achado.lat : 0,
        lon: achado ? achado.lon : 0,
        entregue: false
      });
      salvarParadas(cfg.id, dados);
      const total = Number(cfg.paradas.total || 0);
      if (dados.lista.length >= total) paradaFormAberto = '';
      atualizar(dados.lista.length < total || paradaFormAberto === cfg.id);
    };
    const buscar = async () => {
      const texto = input.value.trim();
      if (texto.length < 4) {
        resultados.innerHTML = '<p class="mjnav-erro">Escribe la calle y el número que están en la nota.</p>';
        return;
      }
      if (tela) tela.editando = true;
      resultados.innerHTML = '<p class="mjnav-busca">Buscando en el mapa...</p>';
      let busca = { achados: [], sugestoes: [], mensagem: '' };
      let falha = '';
      try {
        busca = await buscarEndereco(cfg, texto);
      } catch (error) {
        falha = error?.message || 'No pude buscar la dirección ahora.';
      }
      if (tela?.cfg !== cfg || !resultados.isConnected) return;
      const { achados, sugestoes } = busca;
      // Calle escrita mal en la nota: muestra las calles parecidas para que el conductor elija y vaya a verificar.
      const aviso = achados.length
        ? '<p class="mjnav-busca">Toca la dirección correcta:</p>'
        : sugestoes.length
          ? '<p class="mjnav-erro">No encontré esa calle exacta. ¿Será alguna de estas?</p>'
          : `<p class="mjnav-erro">${esc(falha || busca.mensagem || 'No encontré esa dirección en el mapa. Revisa calle y número.')}</p>`;
      resultados.innerHTML = `${aviso}
        ${achados.map((achado, index) => `<button type="button" class="mjnav-achado" data-mjnav-achado="${index}">📍 ${esc(achado.formatado)}<small>${esc(textoKm(distanciaAteMim(achado)))}${pontoValido(ultimaPosicao) ? ' de ti' : ''}</small></button>`).join('')}
        ${sugestoes.map((sugestao, index) => `<button type="button" class="mjnav-achado sugestao" data-mjnav-sugestao="${index}">🔎 ${esc(sugestao)}<small>toca para buscar esta calle</small></button>`).join('')}
        <button type="button" class="mjnav-achado sem" data-mjnav-sem-mapa>Agregar solo el texto, sin mapa</button>`;
      resultados.querySelectorAll('[data-mjnav-achado]').forEach((btn) => {
        btn.onclick = () => adicionar(texto, achados[Number(btn.dataset.mjnavAchado)]);
      });
      resultados.querySelectorAll('[data-mjnav-sugestao]').forEach((btn) => {
        btn.onclick = () => {
          input.value = textoDaSugestao(sugestoes[Number(btn.dataset.mjnavSugestao)], texto);
          buscar();
        };
      });
      resultados.querySelector('[data-mjnav-sem-mapa]').onclick = () => adicionar(texto, null);
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      buscar();
    };

    // 📷: abre la cámara dentro de la pantalla (la app Android pierde la foto si va a la app de cámara).
    // El conductor apunta a la dirección (nota, pantalla de la PC, papel) y la app lee sola y llena.
    // "Galería" elige una foto ya tomada.
    const foto = form.querySelector('[data-mjnav-foto]');
    const abrirGaleria = () => {
      if (tela) tela.editando = true;
      foto.value = '';
      foto.click();
    };
    form.querySelector('[data-mjnav-cam]').onclick = async () => {
      if (tela) tela.editando = true;
      let abriu = false;
      try {
        const leitor = await carregarLeitorNota();
        abriu = await leitor.abrirCamera({
          aoEndereco: (texto) => usarEnderecoLido(texto),
          aoFoto: (blob) => lerFotoDaNota(cfg, blob),
          aoGaleria: abrirGaleria,
          aoFechar: () => { if (tela) tela.editando = !!ui().querySelector('[data-mjnav-add-form] input[name="endereco"]')?.value.trim(); }
        });
      } catch (_) {}
      if (!abriu) abrirGaleria();
    };
    foto.oncancel = () => {
      if (tela) tela.editando = !!input.value.trim();
      const lista = ui().querySelector('[data-mjnav-resultados]');
      if (lista) lista.innerHTML = '<p class="mjnav-erro">La foto no llegó a la app. Toma la foto con la cámara del celular y después elige por la galería, o escribe la dirección.</p>';
    };
    foto.onchange = () => {
      const arquivo = foto.files?.[0];
      if (!arquivo) {
        foto.oncancel();
        return;
      }
      lerFotoDaNota(cfg, arquivo);
    };
  }

  // Pone la dirección leída en el campo que está en pantalla ahora y ya busca en el mapa
  // (la pantalla puede haberse redibujado mientras la cámara estaba abierta).
  function usarEnderecoLido(texto) {
    const form = ui().querySelector('[data-mjnav-add-form]');
    const input = form?.querySelector('input[name="endereco"]');
    if (!form || !input) return;
    input.value = texto;
    if (tela) tela.editando = true;
    form.requestSubmit();
  }

  async function lerFotoDaNota(cfg, arquivo) {
    const lista = () => ui().querySelector('[data-mjnav-resultados]');
    const progresso = (texto) => { const el = lista(); if (el) el.innerHTML = `<p class="mjnav-busca">${texto}</p>`; };
    if (tela) tela.editando = true;
    progresso('📷 Leyendo la nota en el celular...');
    let leitura = { enderecos: [], fonte: '', aviso: '' };
    try {
      const leitor = await carregarLeitorNota();
      leitura = await leitor.lerEndereco(arquivo, {
        aoProgresso: (p) => progresso(`📷 Leyendo la nota en el celular... ${Math.round(p * 100)}%`)
      });
    } catch (_) {
      leitura.aviso = 'No pude abrir el lector ahora. Revisa el internet o escribe la dirección.';
    }
    if (tela?.cfg?.id !== cfg.id || !lista()) return;
    if (leitura.enderecos.length === 1) return usarEnderecoLido(leitura.enderecos[0]);
    if (leitura.enderecos.length > 1) {
      lista().innerHTML = `<p class="mjnav-busca">Encontré más de una dirección en la nota. ¿Cuál es la de la entrega?</p>
        ${leitura.enderecos.map((e, index) => `<button type="button" class="mjnav-achado" data-mjnav-lido="${index}">🧾 ${esc(e)}</button>`).join('')}`;
      lista().querySelectorAll('[data-mjnav-lido]').forEach((btn) => {
        btn.onclick = () => usarEnderecoLido(leitura.enderecos[Number(btn.dataset.mjnavLido)]);
      });
      return;
    }
    const input = ui().querySelector('[data-mjnav-add-form] input[name="endereco"]');
    if (tela) tela.editando = !!input?.value.trim();
    lista().innerHTML = `<p class="mjnav-erro">${esc(leitura.aviso || 'No pude leer la dirección en la foto. Inténtalo de nuevo más cerca y con luz, o escribe.')}</p>`;
    input?.focus();
  }

  function linksNavegacao(alvo) {
    if (!pontoValido(alvo)) {
      // Dirección de la nota que el mapa no encontró: abre la búsqueda por el texto.
      if (!alvo?.busca) return { waze: '', maps: '' };
      const q = encodeURIComponent(alvo.busca);
      return { waze: `https://waze.com/ul?q=${q}&navigate=yes`, maps: `https://www.google.com/maps/search/?api=1&query=${q}` };
    }
    return {
      waze: `https://waze.com/ul?ll=${alvo.lat},${alvo.lon}&navigate=yes`,
      maps: `https://www.google.com/maps/dir/?api=1&destination=${alvo.lat},${alvo.lon}&travelmode=driving`
    };
  }

  function renderNav(cfg, rota) {
    const alvo = cfg.alvo || {};
    const links = linksNavegacao(alvo);
    const est = rota ? estadoNav(rota) : null;
    const eta = textosEta(cfg, rota, est);
    const cliente = cfg.cliente || {};
    const fone = String(cliente.telefone || '').replace(/\D/g, '');
    const avatar = cliente.foto
      ? `<img class="mjnav-avatar" src="${esc(cliente.foto)}" alt="">`
      : `<span class="mjnav-avatar">${esc(String(cliente.nome || 'C').trim().charAt(0).toUpperCase() || 'C')}</span>`;
    // Lote por la nota: con la lista recogida, "Notas" divide la línea con Waze y Maps.
    const lote = cfg.paradas ? estadoParadas(cfg) : null;
    const podeRecolher = !!(lote && lote.dados.lista.length && !lote.forcada);
    const botaoNotas = podeRecolher && !lote.aberta;
    ui().innerHTML = `
      <div class="mjnav-banner ${cfg.etapa === 'levar' ? 'levar' : ''}">
        <div class="mjnav-faixa" data-mjnav-faixa aria-live="polite">${htmlFaixa(cfg, rota, est)}</div>
        <button type="button" class="mjnav-round" data-mjnav-fechar aria-label="Minimizar mapa">⌄</button>
      </div>
      ${cfg.aviso ? `<div class="mjnav-toast ${cfg.aviso.tipo === 'alerta' ? 'alerta' : ''}">${esc(cfg.aviso.texto)}</div>` : ''}
      <button type="button" class="mjnav-round mjnav-recenter" data-mjnav-centralizar aria-label="Centrar en mi GPS">◎</button>
      ${temVoz() ? `<button type="button" class="mjnav-round mjnav-voz${vozLigada() ? '' : ' desligada'}" data-mjnav-voz aria-pressed="${vozLigada()}" aria-label="${vozLigada() ? 'Apagar la voz de las curvas' : 'Encender la voz de las curvas'}">${vozLigada() ? '🔊' : '🔇'}</button>` : ''}
      <section class="mjnav-sheet${lote && !lote.aberta ? ' compacta' : ''}">
        ${podeRecolher ? `<div class="mjnav-grab-zona" data-mjnav-lista role="button" tabindex="0" aria-expanded="${lote.aberta}" aria-label="${lote.aberta ? 'Recoger la lista de direcciones' : 'Abrir la lista de direcciones'}"><div class="mjnav-grab"></div></div>` : '<div class="mjnav-grab"></div>'}
        <div class="mjnav-eta">
          <div><div class="mjnav-eta-big">${esc(eta.big)}</div><div class="mjnav-meta">${esc(eta.meta)}</div></div>
          <div class="mjnav-tag verde">● ${esc(cfg.etapaTexto || '')}</div>
        </div>
        <div class="mjnav-client">
          ${avatar}
          <div><b>${esc(cliente.nome || '-')}</b><span>${esc(cliente.linha || '')}</span></div>
          <div class="mjnav-client-icons">
            ${typeof cliente.chat === 'function' ? `<button type="button" class="mjnav-round" data-mjnav-chat aria-label="${cfg.paradas ? 'Chat con la tienda' : 'Chat con el cliente'}" style="position:relative">💬${cliente.chatNaoLido ? '<span class="mjchat-badge" style="position:absolute;top:2px;right:2px;margin:0"></span>' : ''}</button>${fone ? `<a class="mjnav-round" href="tel:${esc(fone)}" aria-label="Llamar por teléfono">☎️</a>` : ''}${typeof cliente.ligar === 'function' ? `<button type="button" class="mjnav-round" data-mjnav-ligar aria-label="Llamar por la app" style="background:#1fbf5b;color:#fff">📞</button>` : ''}` : `${fone ? `<a class="mjnav-round" href="https://api.whatsapp.com/send?phone=52${esc(fone)}" target="_blank" rel="noopener" aria-label="WhatsApp">💬</a><a class="mjnav-round" href="tel:${esc(fone)}" aria-label="Llamar">📞</a>` : ''}${typeof cliente.ligarLoja === 'function' ? `<button type="button" class="mjnav-round" data-mjnav-ligar-loja aria-label="Llamar a la tienda por la app" style="background:#1fbf5b;color:#fff;width:auto;padding:0 12px;font-weight:800;font-size:.85rem;white-space:nowrap">📞 Tienda</button>` : ''}`}
          </div>
        </div>
        ${htmlParadasNav(cfg)}
        <div class="mjnav-actions${botaoNotas && links.waze ? ' tres' : ''}">
          ${(cfg.secundarias || []).map((acao, index) => `<button type="button" class="mjnav-act ${acao.destaque ? 'hl' : ''}" data-mjnav-sec="${index}" ${acao.desativado ? 'disabled' : ''}>${esc(acao.texto)}</button>`).join('')}
          ${botaoNotas ? `<button type="button" class="mjnav-act mjnav-notas" data-mjnav-lista aria-expanded="false">📝 Notas <small>${lote.entregues}/${lote.dados.lista.length}</small> ▾</button>` : ''}
          ${links.waze ? `<a class="mjnav-act" href="${esc(links.waze)}" target="_blank" rel="noopener">🗺️ Waze</a><a class="mjnav-act" href="${esc(links.maps)}" target="_blank" rel="noopener">🧭 ${botaoNotas ? 'Maps' : 'Google Maps'}</a>` : ''}
        </div>
        <p class="mjnav-erro" data-mjnav-erro hidden></p>
        ${cfg.principal ? `<button type="button" class="mjnav-btn ${cfg.principal.cor === 'verde' ? 'verde' : ''}" data-mjnav-principal ${cfg.principal.desativado ? 'disabled' : ''}>${esc(cfg.principal.texto)}</button>` : ''}
      </section>`;
    ui().querySelector('[data-mjnav-fechar]').onclick = () => {
      const aoFechar = cfg.onFechar;
      fechar();
      aoFechar?.();
    };
    const centralizar = ui().querySelector('[data-mjnav-centralizar]');
    // El ◎ queda justo arriba de la hoja, que cambia de altura con la lista abierta o recogida.
    centralizar.style.bottom = `${alturaRodape() + 14}px`;
    posicionarSobreMapa();
    const botaoVoz = ui().querySelector('[data-mjnav-voz]');
    if (botaoVoz) botaoVoz.onclick = () => {
      const ligar = !vozLigada();
      try { localStorage.setItem(VOZ_CHAVE, ligar ? 'on' : 'off'); } catch (_) {}
      if (ligar) {
        liberarVoz();
        falar('Voz de las curvas encendida.', true);
      } else if (temVoz()) window.speechSynthesis.cancel();
      renderNav(cfg, tela?.rota || null);
    };
    const alternarLista = (abrir) => {
      if ((listaAberta === cfg.id) === abrir) return;
      listaAberta = abrir ? cfg.id : '';
      renderNav(cfg, tela?.rota || null);
      if (seguirMotoboy) enquadrarNav(cfg);
    };
    ui().querySelectorAll('[data-mjnav-lista]').forEach((el) => {
      el.onclick = () => alternarLista(listaAberta !== cfg.id);
      // El asa es un div: Enter y espacio hacen lo mismo que el toque (los botones ya lo hacen solos).
      if (el.tagName !== 'BUTTON') el.onkeydown = (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        alternarLista(listaAberta !== cfg.id);
      };
    });
    // Jalar el asa de la hoja: hacia arriba abre la lista, hacia abajo la recoge.
    const zona = ui().querySelector('.mjnav-grab-zona');
    if (zona) {
      let inicioY = null;
      zona.ontouchstart = (event) => { inicioY = event.touches[0].clientY; };
      zona.ontouchend = (event) => {
        if (inicioY === null) return;
        const dy = event.changedTouches[0].clientY - inicioY;
        inicioY = null;
        if (Math.abs(dy) < 25) return;
        event.preventDefault();
        alternarLista(dy < 0);
      };
    }
    centralizar.onclick = (event) => {
      seguirMotoboy = true;
      event.currentTarget.classList.remove('show');
      enquadrarNav(cfg);
    };
    const executar = async (btn, acao) => {
      if (!acao?.acao) return;
      const erro = ui().querySelector('[data-mjnav-erro]');
      const original = btn.textContent;
      btn.disabled = true;
      if (acao.textoCarregando) btn.textContent = acao.textoCarregando;
      erro.hidden = true;
      if (tela) tela.ocupado = true;
      try {
        await acao.acao();
      } catch (error) {
        if (tela?.cfg !== cfg) return;
        erro.textContent = error?.message || 'No pude concluir ahora.';
        erro.hidden = false;
        btn.disabled = false;
        btn.textContent = original;
      } finally {
        if (tela?.cfg === cfg) tela.ocupado = false;
      }
    };
    ui().querySelectorAll('[data-mjnav-sec]').forEach((btn) => {
      btn.onclick = () => executar(btn, cfg.secundarias[Number(btn.dataset.mjnavSec)]);
    });
    const chatBotao = ui().querySelector('[data-mjnav-chat]');
    if (chatBotao) chatBotao.onclick = () => {
      chatBotao.querySelector('.mjchat-badge')?.remove();
      cliente.chat();
    };
    const ligarBotao = ui().querySelector('[data-mjnav-ligar]');
    if (ligarBotao) ligarBotao.onclick = () => cliente.ligar();
    const ligarLojaBotao = ui().querySelector('[data-mjnav-ligar-loja]');
    if (ligarLojaBotao) ligarLojaBotao.onclick = () => cliente.ligarLoja();
    const principal = ui().querySelector('[data-mjnav-principal]');
    if (principal) principal.onclick = () => executar(principal, cfg.principal);
    ligarParadas(cfg);
  }

  function enquadrarNav(cfg) {
    if (!mapa) return;
    if (pontoValido(ultimaPosicao) && pontoValido(cfg.alvo) && distanciaMetros(ultimaPosicao, cfg.alvo) > 250 && !seguirMotoboy) {
      enquadrar([ultimaPosicao, cfg.alvo], alturaRodape());
      return;
    }
    if (pontoValido(ultimaPosicao)) {
      const alvoZoom = Math.max(mapa.getZoom(), 16);
      const ponto = mapa.project([ultimaPosicao.lat, ultimaPosicao.lon], alvoZoom);
      // Mantiene al conductor arriba de la hoja inferior, como en las apps de conductor.
      const deslocado = mapa.unproject(ponto.add([0, alturaRodape() / 2 - 40]), alvoZoom);
      mapa.setView(deslocado, alvoZoom, { animate: true });
      return;
    }
    enquadrar([cfg.alvo], alturaRodape());
  }

  async function atualizarRotaNav(L, cfg, forcar) {
    // Lote: con la distancia por la calle, la "más cercana" puede cambiar (si el conductor no eligió otra).
    if (cfg.paradas && !tela?.editando && await atualizarDistanciasRua(cfg)) {
      const antes = `${cfg.alvo?.lat},${cfg.alvo?.lon}`;
      aplicarAlvoParadas(cfg);
      if (`${cfg.alvo?.lat},${cfg.alvo?.lon}` !== antes) forcar = true;
    }
    const eu = ultimaPosicao;
    const chave = `${cfg.id}:${cfg.etapa}:${Number(cfg.alvo?.lat || 0).toFixed(5)},${Number(cfg.alvo?.lon || 0).toFixed(5)}`;
    const moveu = distanciaMetros(rotaNav.origem, eu);
    const desde = Date.now() - rotaNav.em;
    if (!forcar && rotaNav.chave === chave) {
      const est = tela?.rota ? estadoNav(tela.rota) : null;
      if (est && est.gpsBom && est.fora <= FORA_DA_ROTA_M) {
        // En la línea: la franja y el tiempo andan solos con el GPS (menos consultas al servidor).
        if (desde < REROTA_NA_ROTA_MS) return;
      } else if (est && est.gpsBom) {
        // Salió de la ruta: la rehace luego, sin esperar andar 60 m.
        if (desde < 6000 || (moveu < 20 && desde < REROTA_MS)) return;
      } else if (moveu < REROTA_METROS && desde < REROTA_MS) return;
    }
    rotaNav = { chave, em: Date.now(), origem: eu };
    const rota = pontoValido(eu) ? await calcularRota(cfg.backend, eu, cfg.alvo, { passos: true }) : null;
    // La lista puede haber reabierto la misma etapa mientras la ruta cargaba; el
    // resultado sigue siendo válido para la pantalla actual.
    const atual = tela;
    if (!atual || atual.modo !== 'nav' || atual.cfg.id !== cfg.id || atual.cfg.etapa !== cfg.etapa) return;
    limparCamadas();
    linha(L, rota?.geometria, '#35c979', false);
    if (cfg.paradas) {
      const dados = lerParadas(cfg.id);
      dados.lista.forEach((p, index) => {
        if (!pontoValido(p)) return;
        const estado = p.entregue ? 'feita' : p.id === dados.ativa ? 'ativa' : '';
        adicionar(L.marker([p.lat, p.lon], { icon: iconeNumero(L, index + 1, estado), zIndexOffset: estado === 'ativa' ? 600 : 0 }));
      });
    } else if (pontoValido(cfg.alvo)) {
      adicionar(L.marker([cfg.alvo.lat, cfg.alvo.lon], { icon: iconePino(L, cfg.etapa === 'levar' ? 'destino' : cfg.tipo === 'entrega' ? 'pacote' : 'coleta') }));
    }
    atual.rota = rota;
    // No redibuja los botones en medio de una acción (ej.: "Avisando al cliente...")
    // ni mientras el conductor escribe una dirección de nota.
    if (!atual.ocupado && !atual.editando) renderNav(atual.cfg, rota);
    atualizarFaixa(atual.cfg);
  }

  async function abrirNavegacao(cfg) {
    pararAlarme();
    pararContagem();
    aplicarAlvoParadas(cfg);
    const mesmaEtapa = tela?.modo === 'nav' && tela.cfg.id === cfg.id && tela.cfg.etapa === cfg.etapa &&
      Number(tela.cfg.alvo?.lat || 0) === Number(cfg.alvo?.lat || 0) && Number(tela.cfg.alvo?.lon || 0) === Number(cfg.alvo?.lon || 0);
    const rotaAnterior = mesmaEtapa ? tela.rota : null;
    tela = { modo: 'nav', cfg, rota: rotaAnterior };
    mostrar();
    root.addEventListener('pointerdown', liberarVoz, { once: true });
    root.dataset.modo = 'nav';
    if (!mesmaEtapa) seguirMotoboy = true;
    renderNav(cfg, rotaAnterior);
    let L;
    try {
      [L] = await Promise.all([prepararMapa(cfg.alvo), posicaoAtual()]);
    } catch (_) {
      return;
    }
    if (tela?.cfg !== cfg) return;
    atualizarMarcadorMotoboy(L, ultimaPosicao);
    await atualizarRotaNav(L, cfg, !mesmaEtapa);
    if (tela?.cfg !== cfg) return;
    enquadrarNav(cfg);
    iniciarGps((pos) => {
      if (tela?.cfg !== cfg) return;
      atualizarMarcadorMotoboy(L, pos);
      if (seguirMotoboy) enquadrarNav(cfg);
      atualizarFaixa(cfg);
      atualizarRotaNav(L, cfg, false);
    });
  }

  window.MotoNav = {
    abrirOferta,
    abrirNavegacao,
    fechar,
    aberto: () => !!tela,
    ocupado: () => !!(tela?.ocupado || tela?.editando),
    modo: () => tela?.modo || '',
    idAtual: () => tela?.cfg?.id || '',
    tipo: () => tela?.cfg?.tipo || '',
    alarmeTocando: () => alarmeTimer !== null,
    carregarLeaflet
  };
})();
