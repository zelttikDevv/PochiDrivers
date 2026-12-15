// Motoboy atrasado: se ele aceitou a corrida e nao chegou ao cliente em 15 minutos,
// o cliente pode cancelar o motoboy (chamar outro ou cancelar a corrida).
// "Chegou" = o motoboy tocou em "Cheguei no local" ou o GPS dele ficou perto da saida.
export const LATE_CANCEL_MS = 15 * 60 * 1000;
export const ARRIVAL_RADIUS_M = 150;

function distanceMeters(aLat, aLon, bLat, bLon) {
  const values = [aLat, aLon, bLat, bLon].map(Number);
  if (!values.every(Number.isFinite) || (values[2] === 0 && values[3] === 0)) return Infinity;
  const [lat1, lon1, lat2, lon2] = values;
  const rad = (degrees) => degrees * Math.PI / 180;
  const h = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// GPS do motoboy perto do ponto de saida (descontando a impressao do GPS, ate 50 m).
export function reachedPickup(ride = {}, location = {}) {
  const slack = Math.min(50, Math.max(0, Number(location.accuracy || 0)));
  return distanceMeters(location.latitude, location.longitude, ride.origemLat, ride.origemLon) <= ARRIVAL_RADIUS_M + slack;
}

// Situacao do botao "Cancelar motoboy" para o cliente.
export function lateCancelState(ride = {}, acceptedAtMs = 0, now = Date.now()) {
  if (ride.status !== 'aceita' || !acceptedAtMs || ride.motoboyChegouEm) return { liberaEmMs: 0, pode: false };
  const liberaEmMs = acceptedAtMs + LATE_CANCEL_MS;
  return { liberaEmMs, pode: now >= liberaEmMs, pagoOnline: ride.pagamento?.status === 'approved' };
}

// Motivo para recusar o cancelamento pedido pelo cliente (null = pode).
export function lateCancelBlocker(ride = {}, acceptedAtMs = 0, now = Date.now()) {
  const fail = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
  if (ride.status !== 'aceita') return fail('corrida_nao_aceita', 'Este viaje ya no está esperando al conductor.');
  if (ride.motoboyChegouEm) return fail('motoboy_chegou', 'El conductor ya llegó al punto de salida.');
  const state = lateCancelState(ride, acceptedAtMs, now);
  if (!state.pode) return fail('ainda_no_prazo', 'El conductor aún está dentro de los 15 minutos para llegar.');
  if (state.pagoOnline) return fail('corrida_paga', 'Ya pagaste este viaje en línea. Habla con soporte para cambiar de conductor y recibir el valor de vuelta.');
  return null;
}

// Cliente nao apareceu: depois que o motoboy chega ao local de embarque, ele espera
// 10 minutos; passado isso, pode cancelar informando o motivo (o dono ve no painel).
export const WAIT_CANCEL_MS = 10 * 60 * 1000;
export const WAIT_CANCEL_REASONS = [
  'El cliente no apareció',
  'El cliente no responde en el chat',
  'Dirección errada o no encontrada',
  'El cliente canceló el viaje',
  'Otro motivo'
];

export function waitCancelState(ride = {}, arrivedAtMs = 0, now = Date.now()) {
  if (ride.status !== 'aceita' || !arrivedAtMs) return { liberaEmMs: 0, pode: false };
  const liberaEmMs = arrivedAtMs + WAIT_CANCEL_MS;
  return { liberaEmMs, pode: now >= liberaEmMs };
}

// Confere o pedido de cancelamento por espera do motoboy (null = pode).
export function waitCancelBlocker(ride = {}, arrivedAtMs = 0, motivo = '', detalhe = '', now = Date.now()) {
  const fail = (code, message, status = 409) => Object.assign(new Error(message), { code, status });
  if (ride.status !== 'aceita') return fail('corrida_nao_aceita', 'Este viaje ya no está en curso.');
  if (!arrivedAtMs) return fail('motoboy_nao_chegou', 'Toca "Llegué al lugar" cuando llegues. La espera de 10 minutos cuenta desde ahí.');
  const state = waitCancelState(ride, arrivedAtMs, now);
  if (!state.pode) {
    const hora = new Date(state.liberaEmMs).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Cancun' });
    const faltam = Math.max(1, Math.ceil((state.liberaEmMs - now) / 60000));
    return fail('ainda_esperando', `Espera al cliente hasta ${hora} (faltan ${faltam} min). Después de eso puedes cancelar.`);
  }
  if (!WAIT_CANCEL_REASONS.includes(motivo)) return fail('motivo_invalido', 'Elige el motivo de la cancelación.', 400);
  if (motivo === 'Otro motivo' && String(detalhe).trim().length < 5) return fail('detalhe_obrigatorio', 'Escribe el motivo de la cancelación.', 400);
  return null;
}
