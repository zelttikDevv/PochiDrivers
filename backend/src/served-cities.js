// Ciudad atendida por PochiDrivers (mototaxi, entregas y conductores).
// Una sola ciudad: Cozumel.
export const SERVED_CITIES = ['cozumel'];

export const SERVED_CITY_NAMES = {
  cozumel: 'Cozumel'
};

// "Cozumel"
export const SERVED_CITIES_TEXT = SERVED_CITIES.map(key => SERVED_CITY_NAMES[key])
  .reduce((text, name, index, all) => (index === 0 ? name : `${text}${index === all.length - 1 ? ' e ' : ', '}${name}`), '');

// { cozumel: false }: conductor fuera de la ciudad atendida.
export const noServedCities = () => Object.fromEntries(SERVED_CITIES.map(key => [key, false]));

// { cozumel: true }: la ciudad donde esta el GPS del conductor.
export const onlyServedCity = city => Object.fromEntries(SERVED_CITIES.map(key => [key, key === city]));
