(function () {
  'use strict';

  const BACKEND = 'https://motoboy-conchal.onrender.com';
  const STORAGE_KEY = 'motoJaMotoboyDados';
  const watches = new Map();
  const jobs = new Map();
  const rideWatches = new Map();
  const rideJobs = new Map();
  let loading = false;
  let mineDeliveriesLoaded = false;
  let mineRidesLoaded = false;
  let decorationScheduled = false;
  const gpsSubscribers = new Set();
  let gpsWatchId = null;
  let lastGpsAt = 0;
  let gpsDenied = false;

  // App de iPhone: el GPS sigue con la pantalla apagada o con Waze/Google Maps abierto (plugin
  // nativo, barra azul arriba del iPhone). Se enciende y apaga junto con el viaje/entrega, como aquí.
  // En Android y en el navegador sigue el GPS del navegador de siempre.
  let nativeWatchId = null;
  let gpsRun = 0;
  function nativeGps() {
    const cap = window.Capacitor;
    return cap?.isNativePlatform?.() && cap.getPlatform?.() === 'ios' && cap.Plugins?.BackgroundGeolocation
      ? cap.Plugins.BackgroundGeolocation
      : null;
  }
  function stopGpsWatch() {
    gpsRun += 1;
    if (gpsWatchId !== null && gpsWatchId !== 'nativo') navigator.geolocation.clearWatch(gpsWatchId);
    if (nativeWatchId) nativeGps()?.removeWatcher({ id: nativeWatchId }).catch(() => {});
    gpsWatchId = null;
    nativeWatchId = null;
  }
  function startNativeGps(bg) {
    const run = gpsRun;
    gpsWatchId = 'nativo';
    bg.addWatcher({
      backgroundTitle: 'PochiDrivers: viaje en curso',
      backgroundMessage: 'Enviando tu posición para que el cliente te acompañe.',
      requestPermissions: true,
      stale: false,
      distanceFilter: 15
    }, (location, error) => {
      if (run !== gpsRun) return;
      if (error) {
        gpsDenied = error.code === 'NOT_AUTHORIZED';
        gpsSubscribers.forEach((subscriber) => subscriber.error({ code: gpsDenied ? 1 : 2 }));
        return;
      }
      if (!location) return;
      lastGpsAt = Date.now();
      if (!Number.isFinite(location.accuracy) || location.accuracy > 100) {
        gpsSubscribers.forEach((subscriber) => subscriber.error({ code: 2 }));
        return;
      }
      const position = {
        coords: { latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy, altitude: location.altitude ?? null, speed: location.speed ?? null, heading: location.bearing ?? null },
        timestamp: Number(location.time) || Date.now()
      };
      gpsSubscribers.forEach((subscriber) => subscriber.next(position));
    }).then((id) => {
      if (run === gpsRun && gpsWatchId === 'nativo') nativeWatchId = id;
      else bg.removeWatcher({ id }).catch(() => {});
    }).catch(() => {
      if (run === gpsRun) gpsSubscribers.forEach((subscriber) => subscriber.error({ code: 2 }));
    });
  }

  function restartGps() {
    stopGpsWatch();
    // Con viaje/entrega en curso mandando GPS al cliente, la pantalla queda encendida.
    if (gpsSubscribers.size && !gpsDenied) window.MotojaTelaAcesa?.ligar('gps');
    else window.MotojaTelaAcesa?.desligar('gps');
    if (!gpsSubscribers.size || gpsDenied) return;
    const bg = nativeGps();
    if (bg) { lastGpsAt = Date.now(); startNativeGps(bg); return; }
    if (!navigator.geolocation) return;
    lastGpsAt = Date.now();
    gpsWatchId = navigator.geolocation.watchPosition((position) => {
      lastGpsAt = Date.now();
      const age = Date.now() - position.timestamp;
      if (age > 30000 || age < -10000 || !Number.isFinite(position.coords.accuracy) || position.coords.accuracy > 100) {
        gpsSubscribers.forEach((subscriber) => subscriber.error({ code: 2 }));
        return;
      }
      gpsSubscribers.forEach((subscriber) => subscriber.next(position));
    }, (error) => {
      gpsDenied = error.code === 1;
      gpsSubscribers.forEach((subscriber) => subscriber.error(error));
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }

  function subscribeGps(next, error) {
    const subscriber = { next, error };
    gpsSubscribers.add(subscriber);
    if (gpsWatchId === null) restartGps();
    return subscriber;
  }

  function unsubscribeGps(subscriber) {
    gpsSubscribers.delete(subscriber);
    if (!gpsSubscribers.size && gpsWatchId !== null) stopGpsWatch();
  }

  function setButtonState(button, disabled, text) {
    if (!button) return;
    if (button.disabled !== disabled) button.disabled = disabled;
    if (button.textContent !== text) button.textContent = text;
  }

  function savedDriver() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch (_) {
      return {};
    }
  }

  function proof() {
    const driver = savedDriver();
    return {
      driverCpf: String(driver.cpf || '').replace(/\D/g, ''),
      driverCnh: String(driver.cnh || '').replace(/\D/g, ''),
      driverTelefone: String(driver.telefone || '').replace(/\D/g, ''),
      driverToken: String(driver.driverToken || ''),
      driverName: String(driver.nome || '').trim()
    };
  }

  async function post(path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`${BACKEND}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'No pude actualizar la entrega.');
      return data;
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('El servidor tardó en responder. Inténtalo de nuevo.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function distanceMeters(a, b) {
    if (!a || !b) return Infinity;
    const rad = Math.PI / 180;
    const dLat = (b.latitude - a.latitude) * rad;
    const dLon = (b.longitude - a.longitude) * rad;
    const lat1 = a.latitude * rad;
    const lat2 = b.latitude * rad;
    const value = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  // App Android 1.0.10+: con Waze abierto, la pantalla apagada o la app cerrada, Android detiene el GPS
  // del sitio. La app nativa asume el envío de la posición fuera de la pantalla (dentro de la app sigue el sitio).
  let nativeGpsKey = '';
  let nativeGpsAt = 0;
  function syncNativeGps() {
    const bridge = window.NexusNative;
    if (!bridge || typeof bridge.startGps !== 'function') return;
    const lista = [
      ...[...watches.keys()].map((id) => ({ tipo: 'entrega', id })),
      ...[...rideWatches.keys()].map((id) => ({ tipo: 'corrida', id }))
    ];
    const key = JSON.stringify(lista);
    if (key === nativeGpsKey && Date.now() - nativeGpsAt < 60 * 60 * 1000) return;
    try {
      if (!lista.length) {
        bridge.stopGps();
      } else {
        const { driverCpf, driverToken } = proof();
        if (!bridge.startGps(JSON.stringify({ backend: BACKEND, driverCpf, driverToken, jobs: lista }))) return;
      }
      nativeGpsKey = key;
      nativeGpsAt = Date.now();
    } catch (_) {}
  }

  function stopTracking(deliveryId) {
    const current = watches.get(deliveryId);
    if (!current) return;
    unsubscribeGps(current.watchId);
    watches.delete(deliveryId);
    syncNativeGps();
  }

  function startTracking(deliveryId) {
    if (watches.has(deliveryId) || !navigator.geolocation) return;
    const state = { watchId: 0, lastSentAt: 0, lastLocation: null, sending: false };
    state.watchId = subscribeGps(async (position) => {
      const currentJob = jobs.get(deliveryId);
      // GPS desde la aceptación: la empresa ve al conductor yendo a recoger y después a entregar.
      if (!currentJob || !['aceita', 'retirada'].includes(currentJob.status) || currentJob.conclusaoStatus) {
        stopTracking(deliveryId);
        return;
      }
      const location = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        heading: position.coords.heading,
        speed: position.coords.speed,
        timestamp: position.timestamp || Date.now()
      };
      const elapsed = Date.now() - state.lastSentAt;
      if (!navigator.onLine || state.sending || Date.now() - (state.lastAttemptAt || 0) < 8000 ||
          (elapsed < 20000 && distanceMeters(state.lastLocation, location) < 12)) return;
      state.lastAttemptAt = Date.now();
      state.sending = true;
      try {
        await post(`/api/deliveries/${encodeURIComponent(deliveryId)}/location`, { ...proof(), ...location });
        state.lastSentAt = Date.now();
        state.lastLocation = location;
        setTrackingMessage(deliveryId, 'GPS activo: la empresa está acompañando esta entrega.', false);
      } catch (error) {
        if (/rastreamento_nao_ativo|finalizada|cancelada/i.test(error.message)) {
          jobs.delete(deliveryId);
          stopTracking(deliveryId);
        }
        setTrackingMessage(deliveryId, error.message || 'Falló el envío del GPS.', true);
      } finally {
        state.sending = false;
      }
    }, (error) => {
      const message = error.code === 1
        ? 'GPS bloqueado. Libera la ubicación de la app para continuar la entrega.'
        : 'No pude obtener el GPS. Revisa la ubicación y el internet.';
      setTrackingMessage(deliveryId, message, true);
    });
    watches.set(deliveryId, state);
    syncNativeGps();
  }

  function stopRideTracking(rideId) {
    const current = rideWatches.get(rideId);
    if (!current) return;
    unsubscribeGps(current.watchId);
    rideWatches.delete(rideId);
    syncNativeGps();
  }

  function startRideTracking(rideId) {
    if (rideWatches.has(rideId) || !navigator.geolocation) return;
    const state = { watchId: 0, lastSentAt: 0, lastLocation: null, sending: false };
    state.watchId = subscribeGps(async (position) => {
      const ride = rideJobs.get(rideId);
      if (!ride || ride.status !== 'aceita' || !ride.clienteAvisadoEm) {
        stopRideTracking(rideId);
        return;
      }
      const location = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        heading: position.coords.heading,
        speed: position.coords.speed,
        timestamp: position.timestamp || Date.now()
      };
      const elapsed = Date.now() - state.lastSentAt;
      if (!navigator.onLine || state.sending || Date.now() - (state.lastAttemptAt || 0) < 8000 ||
          (elapsed < 20000 && distanceMeters(state.lastLocation, location) < 12)) return;
      state.lastAttemptAt = Date.now();
      state.sending = true;
      try {
        await post(`/api/rides/${encodeURIComponent(rideId)}/location`, { ...proof(), ...location });
        state.lastSentAt = Date.now();
        state.lastLocation = location;
        setTrackingMessage(rideId, 'GPS activo: el cliente acompaña tu llegada. Mantén la app abierta.', false);
      } catch (error) {
        if (/rastreamento_nao_ativo|finalizada|cancelada/i.test(error.message)) {
          rideJobs.delete(rideId);
          stopRideTracking(rideId);
        }
        setTrackingMessage(rideId, error.message || 'Falló el envío del GPS.', true);
      } finally {
        state.sending = false;
      }
    }, (error) => {
      const message = error.code === 1
        ? 'GPS bloqueado. Libera la ubicación para que el cliente acompañe tu llegada.'
        : 'No pude obtener el GPS. Revisa la ubicación y el internet.';
      setTrackingMessage(rideId, message, true);
    });
    rideWatches.set(rideId, state);
    syncNativeGps();
  }

  function cardFor(deliveryId) {
    return [...document.querySelectorAll('[data-finalizar]')]
      .find((button) => button.dataset.finalizar === deliveryId)
      ?.closest('article');
  }

  function setTrackingMessage(deliveryId, message, isError) {
    const card = cardFor(deliveryId);
    if (!card) return;
    let box = card.querySelector('[data-tracking-message]');
    if (!box) {
      box = document.createElement('p');
      box.dataset.trackingMessage = '1';
      const actions = card.querySelector('.actions');
      actions?.before(box);
    }
    const className = isError ? 'status danger' : 'status';
    if (box.className !== className) box.className = className;
    if (box.style.display !== 'block') box.style.display = 'block';
    if (box.textContent !== message) box.textContent = message;
  }

  function decorateCards() {
    jobs.forEach((job, id) => { if (['aceita', 'retirada'].includes(job.status) && !job.conclusaoStatus) startTracking(id); else stopTracking(id); });
    document.querySelectorAll('[data-finalizar]').forEach((finishButton) => {
      const deliveryId = finishButton.dataset.finalizar;
      const job = jobs.get(deliveryId);
      if (!job || job.tipo !== 'entrega_empresarial') return;
      const exclusive = job.tipoEntrega === 'MotoJa Exclusivo' || job.tipo === 'servico_exclusivo';
      const card = finishButton.closest('article');
      const actions = card?.querySelector('.actions');
      if (!actions) return;

      let pickupButton = actions.querySelector('[data-confirmar-retirada]');
      if (!exclusive && !pickupButton) {
        pickupButton = document.createElement('button');
        pickupButton.type = 'button';
        pickupButton.className = 'done';
        pickupButton.dataset.confirmarRetirada = deliveryId;
        actions.insertBefore(pickupButton, finishButton);
        pickupButton.addEventListener('click', async () => {
          pickupButton.disabled = true;
          pickupButton.textContent = 'Confirmando...';
          try {
            await post(`/api/deliveries/${encodeURIComponent(deliveryId)}/pickup`, proof());
            job.status = 'retirada';
            startTracking(deliveryId);
            decorateCards();
          } catch (error) {
            alert(error.message || 'No pude confirmar la recolección.');
            pickupButton.disabled = false;
            pickupButton.textContent = 'Confirmé la recolección';
          }
        });
      }

      if (exclusive) return;
      if (job.conclusaoStatus) {
        setButtonState(pickupButton, true, 'Recolección registrada');
        setButtonState(finishButton, true, job.conclusaoStatus === 'contestada' ? 'En revisión por el dueño' : 'Esperando confirmación de la empresa');
        stopTracking(deliveryId);
        setTrackingMessage(deliveryId, job.conclusaoStatus === 'contestada' ? 'Problema registrado. El dueño va a revisar el servicio. Puedes aceptar otros viajes.' : 'Conclusión solicitada. La ganancia se registrará después de la confirmación de la empresa o la decisión del dueño. Puedes aceptar otros viajes.', false);
      } else if (job.status === 'aceita') {
        setButtonState(pickupButton, false, 'Confirmé la recolección');
        if (!finishButton.disabled) finishButton.disabled = true;
        startTracking(deliveryId);
        setTrackingMessage(deliveryId, job.confirmacaoEmpresaVersao === 1 ? 'GPS activo: la tienda te ve llegando. Pídele a la tienda que confirme la recolección en la app de la empresa y luego toca aquí.' : 'GPS activo: la tienda te ve llegando. Al recoger el pedido, confirma aquí para liberar la entrega.', false);
      } else if (job.status === 'retirada') {
        setButtonState(pickupButton, true, 'Pedido recogido - GPS activo');
        if (finishButton.disabled) finishButton.disabled = false;
        startTracking(deliveryId);
        const fresh = navigator.onLine && Date.now() - (watches.get(deliveryId)?.lastSentAt || 0) < 30000;
        setTrackingMessage(deliveryId, fresh ? 'GPS actualizado. Mantén la app abierta durante el trayecto.' : 'Esperando señal GPS e internet para actualizar a la empresa.', !fresh);
      } else {
        if (!pickupButton.disabled) pickupButton.disabled = true;
        stopTracking(deliveryId);
      }
    });
  }

  function decorateRideCards() {
    rideJobs.forEach((ride, id) => {
      if (ride.status === 'aceita' && ride.clienteAvisadoEm) startRideTracking(id);
    });
    document.querySelectorAll('[data-finalizar]').forEach((finishButton) => {
      const rideId = finishButton.dataset.finalizar;
      const ride = rideJobs.get(rideId);
      if (!ride || ride.tipo === 'entrega_empresarial') return;
      if (ride.status === 'aceita' && ride.clienteAvisadoEm) {
        startRideTracking(rideId);
        const fresh = navigator.onLine && Date.now() - (rideWatches.get(rideId)?.lastSentAt || 0) < 30000;
        setTrackingMessage(rideId, fresh ? 'GPS actualizado. El cliente acompaña tu llegada.' : 'Esperando señal GPS e internet para actualizar al cliente.', !fresh);
      } else {
        stopRideTracking(rideId);
      }
    });
  }

  async function refreshJobs() {
    if (loading) return;
    const credentials = proof();
    if (credentials.driverCpf.length !== 11 || credentials.driverCnh.length !== 11 || credentials.driverTelefone.length < 10) return;
    if (mineDeliveriesLoaded && mineRidesLoaded) return;
    loading = true;
    try {
      if (!mineDeliveriesLoaded) {
        const data = await post(`/api/drivers/${credentials.driverCpf}/jobs`, {
          ...credentials,
          kind: 'deliveries',
          scope: 'mine'
        });
        jobs.clear();
        (data.jobs || []).forEach((job) => jobs.set(job.id, job));
        mineDeliveriesLoaded = true;
        window.dispatchEvent(new CustomEvent('motoja:mine-deliveries', { detail: { jobs: data.jobs || [] } }));
        for (const deliveryId of watches.keys()) {
          if (!['aceita', 'retirada'].includes(jobs.get(deliveryId)?.status) || jobs.get(deliveryId)?.conclusaoStatus) stopTracking(deliveryId);
        }
        decorateCards();
      }
      if (!mineRidesLoaded) {
        const rides = await post(`/api/drivers/${credentials.driverCpf}/jobs`, {
          ...credentials,
          kind: 'rides',
          scope: 'mine'
        });
        rideJobs.clear();
        (rides.jobs || []).forEach((job) => rideJobs.set(job.id, job));
        mineRidesLoaded = true;
        for (const rideId of rideWatches.keys()) {
          const ride = rideJobs.get(rideId);
          if (!ride || ride.status !== 'aceita' || !ride.clienteAvisadoEm) stopRideTracking(rideId);
        }
        decorateRideCards();
      }
    } catch (_) {
      // El panel principal ya muestra errores de conexión; aquí mantenemos el GPS actual sin interrumpir.
    } finally {
      loading = false;
    }
  }

  function scheduleDecoration() {
    if (decorationScheduled) return;
    decorationScheduled = true;
    requestAnimationFrame(() => {
      decorationScheduled = false;
      decorateCards();
      decorateRideCards();
    });
  }

  const observer = new MutationObserver(scheduleDecoration);
  window.addEventListener('DOMContentLoaded', () => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js?v=170', { updateViaCache: 'none' }).then((registration) => registration.update()).catch(() => {});
    }
    const list = document.getElementById('lista');
    // El panel cambia las tarjetas directamente dentro de #lista. Observar todo el
    // subárbol haría que las decoraciones de GPS dispararan el propio observer.
    if (list) observer.observe(list, { childList: true });
    // El panel principal entrega los trabajos por el evento de abajo. La consulta de
    // recuperación queda retrasada para no competir con la primera carga.
    const recoverWhenIdle = () => {
      if (window.__motojaJobsLoading || loading) {
        setTimeout(recoverWhenIdle, 3000);
        return;
      }
      refreshJobs();
    };
    setTimeout(recoverWhenIdle, 12000);
    window.addEventListener('motoja:jobs-rendered', (event) => {
      if (event.detail?.scope !== 'mine' || !Array.isArray(event.detail?.jobs)) return;
      const incoming = event.detail.jobs;
      if (event.detail.kind === 'deliveries') {
        mineDeliveriesLoaded = true;
        jobs.clear();
        incoming.forEach((job) => jobs.set(job.id, job));
        for (const deliveryId of watches.keys()) {
          if (!['aceita', 'retirada'].includes(jobs.get(deliveryId)?.status) || jobs.get(deliveryId)?.conclusaoStatus) stopTracking(deliveryId);
        }
        decorateCards();
        return;
      }
      if (event.detail.kind === 'rides') {
        mineRidesLoaded = true;
        rideJobs.clear();
        incoming.forEach((job) => rideJobs.set(job.id, job));
        for (const rideId of rideWatches.keys()) {
          const ride = rideJobs.get(rideId);
          if (!ride || ride.status !== 'aceita' || !ride.clienteAvisadoEm) stopRideTracking(rideId);
        }
        decorateRideCards();
      }
    });
    window.addEventListener('motoja:delivery-gps-start', (event) => {
      const deliveryId = String(event.detail?.deliveryId || '');
      if (!deliveryId) return;
      const job = jobs.get(deliveryId) || { id: deliveryId, tipo: 'entrega_empresarial' };
      job.status = job.status === 'retirada' ? 'retirada' : 'aceita';
      jobs.set(deliveryId, job);
      startTracking(deliveryId);
    });
    window.addEventListener('motoja:ride-gps-start', (event) => {
      const rideId = String(event.detail?.rideId || '');
      if (!rideId) return;
      const ride = rideJobs.get(rideId) || { id: rideId, status: 'aceita' };
      ride.clienteAvisadoEm = ride.clienteAvisadoEm || { seconds: Math.floor(Date.now() / 1000) };
      rideJobs.set(rideId, ride);
      startRideTracking(rideId);
    });
    setInterval(() => {
      if (document.visibilityState === 'visible' && (watches.size > 0 || rideWatches.size > 0)) {
        mineDeliveriesLoaded = false;
        mineRidesLoaded = false;
        refreshJobs();
      }
    }, 5 * 60 * 1000);
    const recoverGps = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      gpsDenied = false;
      restartGps();
      mineDeliveriesLoaded = false;
      mineRidesLoaded = false;
      refreshJobs();
    };
    window.addEventListener('online', recoverGps);
    document.addEventListener('visibilitychange', recoverGps);
    setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine && !gpsDenied && Date.now() - lastGpsAt > 45000) restartGps();
      if (document.visibilityState === 'visible') syncNativeGps();
    }, 15000);
    // Conductor parado (semáforo, esperando al cliente): el GPS del celular casi no manda posición nueva.
    // Pide una posición cada 15 s para que el cliente/tienda vean "en vivo" (y "Parado"), no "congelado".
    let pedindoPosicao = false;
    setInterval(() => {
      if (pedindoPosicao || document.visibilityState !== 'visible' || !navigator.onLine || gpsDenied || !gpsSubscribers.size) return;
      if (Date.now() - lastGpsAt < 15000 || !navigator.geolocation) return;
      pedindoPosicao = true;
      navigator.geolocation.getCurrentPosition((position) => {
        pedindoPosicao = false;
        lastGpsAt = Date.now();
        const age = Date.now() - position.timestamp;
        if (age > 30000 || age < -10000 || !Number.isFinite(position.coords.accuracy) || position.coords.accuracy > 100) return;
        gpsSubscribers.forEach((subscriber) => subscriber.next(position));
      }, () => { pedindoPosicao = false; }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 });
    }, 5000);
  });
})();
