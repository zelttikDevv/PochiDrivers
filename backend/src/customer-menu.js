import { SERVED_CITIES } from './served-cities.js';
import crypto from 'node:crypto';

// Funcoes do menu do cliente: lista publica de motoboys.
const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

// Identificador publico do motoboy (nunca o CPF).
export function publicDriverId(cpf) {
  return hash(`motoboy-publico:${cpf}`).slice(0, 20);
}

// Nome curto: primeiro nome + inicial do sobrenome ("Rafael S.").
export function shortName(nome = '') {
  const parts = String(nome).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Motoboy';
  const cap = (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  return last ? `${cap(parts[0])} ${last.charAt(0).toUpperCase()}.` : cap(parts[0]);
}

// O que o cliente ve de cada motoboy: sem telefone, CPF, CNH ou placa.
export function publicDriverCard(cpf, data = {}, presence = {}) {
  const total = Math.max(0, Number(data.notaQtd || 0));
  const media = total ? Math.round((Number(data.notaSoma || 0) / total) * 10) / 10 : 0;
  const cidades = data.cidadesAtivas || {};
  return {
    id: publicDriverId(cpf),
    nome: shortName(data.nome),
    moto: String(data.motoModelo || '').slice(0, 40),
    temFoto: !!data.fotoMotoboy,
    media,
    avaliacoes: total,
    online: presence.available === true,
    cidades: SERVED_CITIES.filter((city) => city === 'conchal' ? cidades.conchal !== false : cidades[city] === true)
  };
}

// Ordem da lista: online primeiro, depois melhor media e mais avaliacoes.
export function sortPublicDrivers(cards = []) {
  return [...cards].sort((a, b) => Number(b.online) - Number(a.online) || b.media - a.media || b.avaliacoes - a.avaliacoes || a.nome.localeCompare(b.nome, 'pt-BR'));
}
