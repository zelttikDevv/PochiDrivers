(function () {
  'use strict';

  // Lee la dirección de entrega de la foto de una nota.
  // 1) En el propio celular (Tesseract.js): la foto no sale del aparato.
  // 2) Si el celular no encuentra dirección, pedía al servidor (Gemini, solo mientras había
  //    límite gratis). Sin límite, devuelve vacío y el conductor escribe.
  const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const OCIOSO_MS = 2 * 60 * 1000;
  let carregando = null;
  let worker = null;
  let ociosoTimer = null;

  function carregarTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!carregando) {
      carregando = new Promise((ok, erro) => {
        const script = document.createElement('script');
        script.src = TESSERACT_URL;
        script.async = true;
        script.onload = () => (window.Tesseract ? ok(window.Tesseract) : erro(new Error('leitor_indisponivel')));
        script.onerror = () => { carregando = null; erro(new Error('leitor_indisponivel')); };
        document.head.appendChild(script);
      });
    }
    return carregando;
  }

  // El mismo lector sirve para todas las notas del lote; se cierra después de 2 min sin uso.
  async function leitor(aoProgresso) {
    clearTimeout(ociosoTimer);
    if (!worker) {
      const Tesseract = await carregarTesseract();
      worker = Tesseract.createWorker('spa', 1, {
        logger: (m) => {
          if (m.status === 'recognizing text') aoProgresso?.(0.3 + 0.7 * (m.progress || 0));
          else if (/loading|initializ/.test(m.status || '')) aoProgresso?.(0.3 * (m.progress || 0));
        }
      }).catch((error) => { worker = null; throw error; });
    }
    return worker;
  }

  function soltarLeitor() {
    clearTimeout(ociosoTimer);
    ociosoTimer = setTimeout(async () => {
      const atual = worker;
      worker = null;
      try { (await atual)?.terminate(); } catch (_) {}
    }, OCIOSO_MS);
  }

  function carregarImagem(arquivo) {
    return new Promise((ok, erro) => {
      const url = URL.createObjectURL(arquivo);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); ok(img); };
      img.onerror = () => { URL.revokeObjectURL(url); erro(new Error('foto_invalida')); };
      img.src = url;
    });
  }

  // Reduce la foto y la pasa a tonos de gris con más contraste (papel térmico borrado).
  function prepararCanvas(img, maior, contraste) {
    const largura = img.naturalWidth || img.width;
    const altura = img.naturalHeight || img.height;
    const escala = Math.min(1, maior / Math.max(largura, altura));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(largura * escala));
    canvas.height = Math.max(1, Math.round(altura * escala));
    const ctx = canvas.getContext('2d', { willReadFrequently: contraste });
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (contraste) {
      const dados = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const px = dados.data;
      for (let i = 0; i < px.length; i += 4) {
        const cinza = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        const v = Math.max(0, Math.min(255, (cinza - 128) * 1.6 + 128));
        px[i] = px[i + 1] = px[i + 2] = v;
      }
      ctx.putImageData(dados, 0, 0);
    }
    return canvas;
  }

  // El lector recibe JPEG: canvas o PNG a veces le llegan en blanco (fondo de color,
  // pantalla de la PC) y la lectura vuelve vacía.
  function paraJpeg(canvas) {
    return new Promise((ok) => canvas.toBlob((blob) => ok(blob || canvas.toDataURL('image/jpeg', 0.92)), 'image/jpeg', 0.92));
  }

  const TIPO = /\b(?:rua|r\.|av\.?|avenida|travessa|tv\.|trav\.?|estrada|est\.|rodovia|rod\.|alameda|al\.|pra[cç]a|viela|calle|c\.|cerrada|privada|andador|blvd\.?|boulevard|circuito|paseo|callej[oó]n)\s+\S/i;
  const ROTULO = /^(?:endere[cç]o(?:\s+(?:de|da|para)\s+entrega)?|end\.?|entregar\s+(?:em|na|no)|local(?:\s+de\s+entrega)?|destino|direcci[oó]n|domicilio)\s*[:\-–]?\s*/i;
  const BAIRRO = /^(?:bairro|b\.|colonia|col\.)\s*[:\-–]?\s*/i;
  const COMECO_BAIRRO = /^(?:jd\.?|jardim|vila|vl\.?|parque|pq\.?|residencial|res\.|centro|conjunto|cj\.?|chac[aá]ra|distrito|loteamento|condom[ií]nio|colonia|fraccionamiento|frac\.?|unidad|manzana|mz\.)\b/i;
  const RUIDO = /\b(?:cep|cp|tel(?:efone)?|fone|cel(?:ular)?|whats(?:app)?|cpf|cnpj|cliente|pedido|total|troco|pagamento)\b.*$/i;

  function limparLinha(linha) {
    return String(linha || '').replace(/[|_~^`´¨"“”]+/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/[,;\s]*\b\d{1,2}[:.]\d{2}\b[\s.,]*$/, '').trim();
  }

  // "R," "R:" y "Av" sin punto: el lector suele errar la puntuación del tipo de calle.
  const TOKEN_RUA = /(?:^|[\s,;—–-])((?:rua|r|av|avenida|al|alameda|tv|trav|travessa|est|estr|estrada|rod|rodovia|pra[cç]a|calle|c|cerrada|privada|andador|blvd|boulevard|circuito|paseo|callej[oó]n)[\s.,:]+(?=[A-Za-zÀ-ú]))/i;

  // Cámara mirando a una dirección suelta (pantalla de la PC, papel): elige la UNA línea que más
  // parece "calle + número" e ignora el resto (fondo de la pantalla, horario, basura de la lectura).
  function melhorLinhaSolta(linhas) {
    let melhor = null;
    for (const bruta of linhas) {
      let linha = limparLinha(bruta);
      if (/r\$|\d+[.,]\d{2}\b/i.test(linha)) continue;
      const tipo = linha.match(TOKEN_RUA);
      if (tipo) linha = linha.slice(tipo.index + tipo[0].indexOf(tipo[1]));
      linha = linha.replace(RUIDO, '').trim();
      const numero = linha.match(/\b\d{1,5}[a-z]?\b/i);
      if (!numero) continue;
      const antes = linha.slice(0, numero.index).trim();
      const palavras = antes.split(/\s+/).filter(Boolean);
      const boas = palavras.filter((p) => /^[a-zà-ú][a-zà-ú.,]{1,}$/i.test(p)).length;
      if (!boas || !/[a-zà-ú]{3,}/i.test(antes)) continue;
      // Después del número solo queda lo que parece colonia (palabras); se detiene en el primer símbolo extraño.
      const depois = linha.slice(numero.index + numero[0].length).match(/^[\s,\-–]*([A-Za-zÀ-ú][A-Za-zÀ-ú\s.]{2,40})?/)?.[1] || '';
      const lixo = (antes.match(/[^a-zà-ú0-9\s,.\-º°]/gi) || []).length;
      const pontos = (tipo ? 3 : 0) + Math.min(boas, 4) - lixo * 1.5 - (palavras.length - boas);
      const texto = `${antes} ${numero[0]}${depois.trim() ? `, ${depois.trim()}` : ''}`.replace(/\s+/g, ' ').replace(/\s+,/g, ',').slice(0, 120);
      if (!melhor || pontos > melhor.pontos) melhor = { pontos, texto };
    }
    // "R, Dr. Altino" -> "R. Dr. Altino"
    return melhor && melhor.pontos >= 2 ? melhor.texto.replace(/^r[,:]\s*/i, 'R. ') : '';
  }

  // Saca del texto leído las líneas que parecen dirección de entrega (calle, número y colonia).
  // suelto: el texto vino solo del marco de la cámara; sin "Calle"/"Av" acepta "Nombre 123".
  function enderecosDoTexto(texto, { solto = false } = {}) {
    const linhas = String(texto || '').split(/\r?\n/).map(limparLinha).filter(Boolean);
    const bairroSolto = linhas.map((l) => (BAIRRO.test(l) ? l.replace(BAIRRO, '').replace(RUIDO, '').trim() : '')).find((b) => b.length >= 3) || '';
    const achados = [];
    linhas.forEach((linha, i) => {
      const comRotulo = ROTULO.test(linha);
      let resto = linha.replace(ROTULO, '');
      const tipo = resto.match(TIPO);
      if (!tipo && !(comRotulo && /[a-z]{3}/i.test(resto))) return;
      if (tipo) resto = resto.slice(tipo.index);
      resto = resto.replace(RUIDO, '').replace(/[\s,;.\-–]+$/, '').trim();
      if (resto.length < 5) return;
      let seguinte = linhas[i + 1] || '';
      // Número o colonia que la nota imprimió en la línea de abajo.
      if (!/\d/.test(resto) && /^(?:n[º°o.]*\s*)?\d{1,5}[a-z]?\b/i.test(seguinte)) {
        resto += `, ${seguinte.match(/\d{1,5}[a-z]?/i)[0]}`;
        seguinte = linhas[i + 2] || '';
      } else if (!/\d/.test(resto) && /\d/.test(seguinte) && !TIPO.test(seguinte) && !BAIRRO.test(seguinte) && !RUIDO.test(seguinte)) {
        // Nombre de la calle que continúa en la línea de abajo ("C. Eduardo Rogerio" / "Barbosa, 84").
        resto = `${resto} ${seguinte}`.replace(/[\s,;.\-–]+$/, '');
        seguinte = linhas[i + 2] || '';
      }
      const bairroAbaixo = BAIRRO.test(seguinte) ? seguinte.replace(BAIRRO, '') : COMECO_BAIRRO.test(seguinte) ? seguinte : '';
      const bairro = limparLinha(bairroAbaixo.replace(RUIDO, '')) || (!/,.*[a-z]{3}.*$/i.test(resto.replace(/^[^,]*,\s*\d+/, '')) ? bairroSolto : '');
      if (bairro && !resto.toLowerCase().includes(bairro.toLowerCase())) resto += `, ${bairro}`;
      achados.push(resto.slice(0, 140));
    });
    if (solto) {
      // En la cámara vale solo la mejor línea; el "hallazgo" con calle y número tiene preferencia.
      const comNumero = achados.find((a) => /\d/.test(a) && a.length <= 90);
      const linha = comNumero || melhorLinhaSolta(linhas);
      return linha ? [linha] : [];
    }
    return [...new Set(achados)].slice(0, 3);
  }

  async function lerNoCelular(img, aoProgresso) {
    const w = await leitor(aoProgresso);
    try {
      await w.setParameters({ tessedit_pageseg_mode: '3' }).catch(() => {});
      const { data } = await w.recognize(await paraJpeg(prepararCanvas(img, 1800, true)));
      return enderecosDoTexto(data?.text || '');
    } finally {
      soltarLeitor();
    }
  }

  // Resultado: { enderecos: [...], fonte: 'celular' | '', aviso }
  // Solo lectura en el propio celular (Tesseract.js): la lectura de reserva del servidor fue eliminada.
  async function lerEndereco(arquivo, opcoes = {}) {
    const img = await carregarImagem(arquivo);
    try {
      const enderecos = await lerNoCelular(img, opcoes.aoProgresso);
      if (enderecos.length) return { enderecos, fonte: 'celular', aviso: '' };
      return { enderecos: [], fonte: '', aviso: '' };
    } catch (_) {
      return { enderecos: [], fonte: '', aviso: 'No pude abrir el lector ahora. Revisa el internet o escribe la dirección.' };
    }
  }

  // ---------- Cámara dentro de la propia pantalla ----------
  // La app Android (WebView) pierde la foto cuando abre la app de cámara del celular: Android
  // puede cerrar PochiDrivers mientras la cámara está abierta. Aquí la cámara abre dentro de la pantalla,
  // con un marco para la dirección; solo la parte del marco va a la lectura.
  function estiloScanner() {
    if (document.getElementById('mjnota-estilo')) return;
    const style = document.createElement('style');
    style.id = 'mjnota-estilo';
    style.textContent = `
      .mjnota-cam{position:fixed;inset:0;z-index:100001;background:#000;display:flex;flex-direction:column;color:#fff;font-family:system-ui,sans-serif}
      .mjnota-cam video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
      .mjnota-moldura{position:absolute;left:5%;width:90%;top:28%;height:30%;border:3px solid #ff9a00;border-radius:14px;box-shadow:0 0 0 100vmax rgba(0,0,0,.45)}
      .mjnota-dica{position:absolute;left:0;right:0;top:calc(28% - 46px);text-align:center;font-weight:800;font-size:15px;text-shadow:0 1px 4px #000}
      .mjnota-erro{position:absolute;left:16px;right:16px;top:40%;text-align:center;background:#2a1408;border:1px solid #ff9a00;border-radius:12px;padding:14px}
      .mjnota-barra{position:absolute;left:0;right:0;bottom:0;padding:18px 18px calc(22px + env(safe-area-inset-bottom));display:flex;align-items:center;justify-content:space-between;gap:10px;background:linear-gradient(transparent,rgba(0,0,0,.75))}
      .mjnota-barra button{border:0;border-radius:12px;padding:12px 14px;font:inherit;font-weight:800;font-size:14px;background:#23262f;color:#fff;min-width:84px}
      .mjnota-barra .mjnota-ler{width:78px;height:78px;min-width:0;border-radius:50%;background:#ff9a00;color:#111;font-size:15px;border:5px solid #fff}
      .mjnota-barra .mjnota-ler:disabled{opacity:.5}
      .mjnota-moldura.ok{border-color:#35c979}
      .mjnota-achado{position:absolute;left:5%;right:5%;top:calc(58% + 14px);display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:12px;background:rgba(10,40,22,.92);border:1px solid #35c979;font-weight:700;font-size:15px}
      .mjnota-achado[hidden]{display:none}
      .mjnota-achado span{flex:1;overflow-wrap:anywhere}
      .mjnota-achado button{border:0;border-radius:10px;padding:9px 12px;background:#35c979;color:#06210f;font-weight:800;font:inherit}`;
    document.head.appendChild(style);
  }

  const comparavel = (texto) => String(texto || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

  // Abre la cámara en pantalla y lee sola lo que está en el marco (nota, pantalla de la PC, papel).
  // Misma dirección leída dos veces seguidas: vibra, muestra y llena (aoEndereco).
  // "Leer" manda el recorte para la lectura completa via aoFoto.
  // Devuelve false si el aparato/app no libera la cámara (ahí usa la galería).
  async function abrirCamera({ aoEndereco, aoFoto, aoGaleria, aoFechar }) {
    if (!navigator.mediaDevices?.getUserMedia) return false;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
    } catch (_) {
      return false;
    }
    estiloScanner();
    const tela = document.createElement('div');
    tela.className = 'mjnota-cam';
    tela.setAttribute('role', 'dialog');
    tela.setAttribute('aria-label', 'Escanear la dirección');
    tela.innerHTML = `<video playsinline muted autoplay></video>
      <div class="mjnota-dica" aria-live="polite">Apunta a la dirección</div>
      <div class="mjnota-moldura"></div>
      <div class="mjnota-achado" hidden><span></span><button type="button" data-usar>Usar esta</button></div>
      <div class="mjnota-barra">
        <button type="button" data-galeria>🖼️ Galería</button>
        <button type="button" class="mjnota-ler" data-ler aria-label="Leer ahora">Leer</button>
        <button type="button" data-fechar>✕ Cerrar</button>
      </div>`;
    document.body.appendChild(tela);
    const video = tela.querySelector('video');
    const dica = tela.querySelector('.mjnota-dica');
    const achadoBox = tela.querySelector('.mjnota-achado');
    const moldura = tela.querySelector('.mjnota-moldura');
    video.srcObject = stream;
    video.play().catch(() => {});
    const [faixa] = stream.getVideoTracks();
    // Linterna, cuando el celular la tiene (entrega de noche).
    try {
      if (faixa?.getCapabilities?.().torch) {
        const luz = document.createElement('button');
        luz.type = 'button';
        luz.textContent = '🔦';
        luz.style.minWidth = '56px';
        let ligada = false;
        luz.onclick = () => { ligada = !ligada; faixa.applyConstraints({ advanced: [{ torch: ligada }] }).catch(() => {}); };
        tela.querySelector('.mjnota-barra').insertBefore(luz, tela.querySelector('[data-fechar]'));
      }
    } catch (_) {}

    let ativo = true;
    let timer = null;
    const historico = [];
    let achadoAtual = '';
    const fechar = () => {
      if (!ativo) return;
      ativo = false;
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      tela.remove();
      soltarLeitor();
    };
    const concluir = (texto) => {
      fechar();
      aoEndereco?.(texto);
    };

    // Recorta el marco (con holgura) del cuadro real de la cámara (video en object-fit: cover).
    function recortar() {
      const iw = video.videoWidth;
      const ih = video.videoHeight;
      if (!iw || !ih) return null;
      const caixa = video.getBoundingClientRect();
      const quadro = moldura.getBoundingClientRect();
      const escala = Math.max(caixa.width / iw, caixa.height / ih);
      const sobraX = (iw * escala - caixa.width) / 2;
      const sobraY = (ih * escala - caixa.height) / 2;
      const folgaX = quadro.width * 0.06;
      const folgaY = quadro.height * 0.25;
      const sx = Math.max(0, (quadro.left - caixa.left - folgaX + sobraX) / escala);
      const sy = Math.max(0, (quadro.top - caixa.top - folgaY + sobraY) / escala);
      const sw = Math.min(iw - sx, (quadro.width + 2 * folgaX) / escala);
      const sh = Math.min(ih - sy, (quadro.height + 2 * folgaY) / escala);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sw));
      canvas.height = Math.max(1, Math.round(sh));
      canvas.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      return canvas;
    }

    async function ciclo() {
      if (!ativo) return;
      const quadro = recortar();
      if (quadro) {
        try {
          const w = await leitor((p) => { if (ativo && !achadoAtual) dica.textContent = `Preparando el lector... ${Math.round(p * 100)}%`; });
          if (!ativo) return;
          if (!achadoAtual) dica.textContent = 'Leyendo... apunta a la dirección';
          await w.setParameters({ tessedit_pageseg_mode: '6' }).catch(() => {});
          const { data } = await w.recognize(await paraJpeg(prepararCanvas(quadro, 1600, false)));
          if (!ativo) return;
          const [endereco] = enderecosDoTexto(data?.text || '', { solto: true });
          if (endereco) {
            achadoAtual = endereco;
            achadoBox.hidden = false;
            achadoBox.querySelector('span').textContent = `✅ ${endereco}`;
            moldura.classList.add('ok');
            dica.textContent = '¡Dirección encontrada! Quédate quieto...';
            historico.push(comparavel(endereco));
            if (historico.length > 4) historico.shift();
            const iguais = historico.filter((h) => h === comparavel(endereco)).length;
            // Solo confirma solo con número (sin número suele ser dirección cortada); "Usar esta" acepta.
            if (iguais >= 2 && /\d/.test(endereco)) {
              try { navigator.vibrate?.(120); } catch (_) {}
              return concluir(endereco);
            }
          } else if (!achadoAtual) {
            dica.textContent = 'Buscando la dirección... acércate más y con luz';
          }
        } catch (_) {
          if (ativo) dica.textContent = 'No pude abrir el lector. Usa "Leer" o la Galería.';
        }
      }
      if (ativo) timer = setTimeout(ciclo, 350);
    }

    tela.querySelector('[data-usar]').onclick = () => achadoAtual && concluir(achadoAtual);
    tela.querySelector('[data-fechar]').onclick = () => { fechar(); aoFechar?.(); };
    tela.querySelector('[data-galeria]').onclick = () => { fechar(); aoGaleria?.(); };
    tela.querySelector('[data-ler]').onclick = () => {
      const quadro = recortar();
      if (!quadro) return;
      fechar();
      quadro.toBlob((blob) => blob && aoFoto?.(blob), 'image/jpeg', 0.92);
    };
    const comecar = () => { if (ativo && !timer) timer = setTimeout(ciclo, 300); };
    video.addEventListener('playing', comecar, { once: true });
    setTimeout(comecar, 1500);
    return true;
  }

  window.MotoNota = { lerEndereco, enderecosDoTexto, abrirCamera };
})();
