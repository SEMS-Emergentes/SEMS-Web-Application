import { api, DEMO_MODE, delay } from "@/lib/api";
import {
  demoRawReadings,
  demoConsumption,
  demoMeters,
  demoZoneConsumption,
  demoSiteComparison,
  demoLatestReading,
} from "@/lib/demo";
import { listDevices } from "./devices.service";

// Modulo de energia del backend. Sus recursos responden en snake_case.
const BASE = "/api/v1";

/**
 * Lecturas crudas del usuario, tal como las devuelve el backend.
 *
 * Esta exportada porque varias vistas necesitan lo mismo por distintos
 * caminos: el grafico diario, el desglose por equipo y el resumen. Pidiendola
 * una vez y pasandola a cada calculo, el panel hace una peticion donde antes
 * hacia cuatro identicas.
 */
/**
 * Dias de lecturas que se piden: el mayor periodo que muestra alguna pantalla,
 * los resumenes mensuales de Monitoreo.
 */
export const READINGS_DAYS = 90;

export async function getReadingsRaw(userId, days = READINGS_DAYS) {
  // Sin esta rama, las tres pantallas que parten de las lecturas crudas
  // (Resumen, Monitoreo y Reportes) llamaban al backend tambien en modo demo y
  // se quedaban en su estado de error: el modo demo existe justamente para
  // poder ensenarlas sin backend.
  if (DEMO_MODE) { await delay(); return demoRawReadings(days); }
  // Por rango de fechas y no "las ultimas N": con un tope de 200 lecturas, un
  // medidor que reporta cada 15 minutos llena el cupo en dos dias, y el grafico
  // de 14 dias, la comparacion con el periodo anterior, la proyeccion y los
  // reportes se calculaban sobre esos dos dias sin avisar. El periodo anterior
  // salia en cero y la pantalla decia que el consumo "se mantuvo igual".
  const hasta = new Date();
  const desde = new Date(hasta.getTime() - days * 86_400_000);
  const { data } = await api.get(`${BASE}/energy-readings/range`, {
    params: { userId, from: desde.toISOString(), to: hasta.toISOString() },
  });
  return data ?? [];
}

/**
 * Lecturas agregadas por dia dentro de la ventana pedida.
 * @returns {Promise<import("../types").EnergyReading[]>}
 */
export async function getReadings(userId, days = 14, cargado = {}) {
  // El agregado sale de las mismas lecturas crudas que ve el resto de la
  // aplicacion, y no de una serie aparte: con dos fuentes distintas, el
  // grafico y el desglose por equipo de una misma pantalla no cuadraban.
  const readings = cargado.readings ?? (await getReadingsRaw(userId));
  return aggregateByDay(readings, days);
}

/**
 * Agrupa lecturas crudas por dia dentro de la ventana pedida.
 *
 * Es una funcion pura: no pide nada. Asi el mismo conjunto de lecturas sirve
 * para varias ventanas (14 dias en el grafico, 30 en el resumen) sin volver a
 * consultar el backend.
 *
 * @returns {import("../types").EnergyReading[]}
 */
export function aggregateByDay(readings, days = 14) {
  const cutoff = Date.now() - days * 86_400_000;
  const byDay = new Map();
  for (const r of readings) {
    const t = new Date(r.timestamp).getTime();
    if (isNaN(t) || t < cutoff) continue;
    const day = r.timestamp.slice(0, 10);
    const acc = byDay.get(day) ?? { kwh: 0, cost: 0 };
    acc.kwh += r.energy_kwh ?? 0;
    // El coste viene ya calculado con la tarifa del local y la franja en que
    // se midio. Antes se multiplicaba aqui por un precio plano, que para un
    // suministro comercial no existe: la energia de hora punta vale mas.
    acc.cost += r.estimated_cost ?? 0;
    byDay.set(day, acc);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({ date, kwh: +v.kwh.toFixed(2), cost: +v.cost.toFixed(2) }));
}

/**
 * Consumo por dispositivo del periodo.
 * @returns {Promise<import("../types").DeviceConsumption[]>}
 */
export async function getDeviceConsumption(userId, cargado = {}) {
  if (DEMO_MODE) { await delay(); return demoConsumption; }

  // Dispositivos vigentes del usuario: sirven para poner nombre y para
  // descartar los que ya fueron eliminados (no deben seguir apareciendo).
  // Si quien llama ya los tiene, los pasa y no se vuelven a pedir.
  const devices = cargado.devices ?? (await listDevices(userId).catch(() => []));
  const nameById = new Map(devices.map((d) => [d.deviceId, d.deviceName]));
  const exists = (id) => devices.length === 0 || nameById.has(id);

  // 1) Agregados oficiales del backend (si hay). Si el endpoint falla
  //    (p. ej. 500), lo ignoramos y caemos a la estimacion por lecturas.
  let agg = [];
  try {
    const { data } = await api.get(
      `${BASE}/device-consumptions/user/${userId}`,
      { params: { limit: 50 } }
    );
    agg = data ?? [];
  } catch {
    agg = [];
  }
  // El backend agrega tambien el consumo que no es de ningun equipo, sin
  // device_id. En una cuenta sin equipos salia como una fila sin nombre en
  // "Por dispositivo"; ese consumo es del local y no entra en el desglose.
  agg = agg.filter((c) => c.device_id && exists(c.device_id));
  if (agg.length > 0) {
    const total = agg.reduce((s, c) => s + (c.total_kwh ?? 0), 0) || 1;
    return agg.map((c) => ({
      deviceId: c.device_id,
      deviceName: nameById.get(c.device_id) ?? c.device_name,
      kwh: +(c.total_kwh ?? 0).toFixed(2),
      cost: +(c.cost_estimate_soles ?? 0).toFixed(2),
      pct: Math.round(((c.total_kwh ?? 0) / total) * 100),
    }));
  }

  // 2) Estimacion: agrupa las lecturas por dispositivo.
  const readings = cargado.readings ?? (await getReadingsRaw(userId));
  const kwhByDevice = new Map();
  const costByDevice = new Map();
  for (const r of readings) {
    // Una lectura de medidor sin equipo es consumo del local y no entra en el
    // desglose por equipo. Antes entraba con identificador nulo y reventaba el
    // mapeo, de modo que quien mide por medidor —el caso de un local con zonas—
    // veia un error rojo en vez de una lista vacia.
    if (!r.device_id) continue;
    if (!exists(r.device_id)) continue; // lecturas de dispositivos eliminados
    kwhByDevice.set(r.device_id, (kwhByDevice.get(r.device_id) ?? 0) + (r.energy_kwh ?? 0));
    costByDevice.set(r.device_id, (costByDevice.get(r.device_id) ?? 0) + (r.estimated_cost ?? 0));
  }
  const total = [...kwhByDevice.values()].reduce((s, k) => s + k, 0) || 1;
  return [...kwhByDevice.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([deviceId, kwh]) => ({
      deviceId,
      deviceName: nameById.get(deviceId) ?? `Dispositivo ${deviceId.slice(0, 6)}`,
      kwh: +kwh.toFixed(3),
      cost: +(costByDevice.get(deviceId) ?? 0).toFixed(2),
      pct: Math.round((kwh / total) * 100),
    }));
}

/** @returns {import("../types").ZoneShare} */
function mapZoneShare(z) {
  return {
    zoneId: z.zone_id ?? null,
    zoneName: z.zone_name ?? null,
    zoneType: z.zone_type ?? null,
    meterCount: z.meter_count ?? 0,
    kwh: z.kwh ?? 0,
    sharePercent: z.share_percent ?? 0,
    estimatedEnergyCost: z.estimated_energy_cost ?? null,
  };
}

/**
 * Consumo de un local repartido entre sus zonas (US26).
 *
 * El backend reparte las lecturas segun la zona del medidor y separa la energia
 * de punta de la de fuera de punta para ponerle precio; aqui solo se traduce la
 * forma del recurso.
 *
 * @returns {Promise<import("../types").ZoneConsumption>}
 */
export async function getZoneConsumption(siteId, days = 30) {
  if (DEMO_MODE) {
    await delay();
    return demoZoneConsumption;
  }
  const { data } = await api.get(`${BASE}/sites/${siteId}/zone-consumption`, { params: { days } });
  return {
    siteId: data.site_id,
    siteName: data.site_name,
    days: data.days,
    totalKwh: data.total_kwh ?? 0,
    currency: data.currency ?? "PEN",
    zones: (data.zones ?? []).map(mapZoneShare),
    unassigned: mapZoneShare(data.unassigned ?? {}),
  };
}

/**
 * Consumo de cada local de la organizacion, para compararlos (US39).
 *
 * Trae tambien el consumo por kW contratado: entre locales de distinto tamano
 * el total no dice nada, y es esa cifra la que senala cual gasta de mas.
 *
 * @returns {Promise<import("../types").SiteComparison>}
 */
export async function getSiteComparison(organizationId, days = 30) {
  if (DEMO_MODE) {
    await delay();
    return demoSiteComparison;
  }
  const { data } = await api.get(`${BASE}/organizations/${organizationId}/site-consumption`, {
    params: { days },
  });
  return {
    organizationId: data.organization_id,
    days: data.days,
    totalKwh: data.total_kwh ?? 0,
    currency: data.currency ?? "PEN",
    sites: (data.sites ?? []).map((s) => ({
      siteId: s.site_id,
      siteCode: s.site_code,
      siteName: s.site_name,
      contractedPowerKw: s.contracted_power_kw ?? null,
      tariffCategory: s.tariff_category ?? null,
      meterCount: s.meter_count ?? 0,
      kwh: s.kwh ?? 0,
      sharePercent: s.share_percent ?? 0,
      estimatedEnergyCost: s.estimated_energy_cost ?? null,
      kwhPerContractedKw: s.kwh_per_contracted_kw ?? null,
      peakDemandKw: s.peak_demand_kw ?? 0,
    })),
  };
}

/** @returns {import("../types").MeterReading} */
function mapReading(r) {
  return {
    readingId: r.id,
    meterId: r.meter_id,
    deviceId: r.device_id ?? null,
    powerWatts: r.power_watts ?? 0,
    voltage: r.voltage ?? 0,
    current: r.current ?? 0,
    frequency: r.frequency ?? 0,
    energyKwh: r.energy_kwh ?? 0,
    // Viaja ya valorizado con la tarifa del local y la franja en que se midio.
    estimatedCost: r.estimated_cost == null ? null : Number(r.estimated_cost),
    timestamp: r.timestamp,
    readingType: r.reading_type ?? null,
    phase: r.phase ?? null,
  };
}

/**
 * Ultima lectura registrada por un medidor (US24).
 *
 * Devuelve null cuando no hay lectura que mostrar. El backend responde el mismo
 * 404 para un medidor sin lecturas y para uno que no existe, asi que esa
 * diferencia no se puede sacar de aqui: quien llama la resuelve mirando si el
 * medidor esta entre los dados de alta. Cualquier otro fallo se propaga, porque
 * un 500 o una caida de red no son "no hay lecturas" y no deben leerse igual.
 *
 * @returns {Promise<import("../types").MeterReading | null>}
 */
export async function getLatestMeterReading(meterId) {
  if (DEMO_MODE) {
    await delay(250);
    return demoLatestReading();
  }
  try {
    const { data } = await api.get(`${BASE}/energy-readings/meter/${meterId}/latest`);
    return mapReading(data);
  } catch (e) {
    if (e?.response?.status === 404) return null;
    throw e;
  }
}

/**
 * Registra una lectura de consumo a mano.
 *
 * Es la unica entrada de consumo que tiene el producto: el backend no recibe
 * nada por su cuenta de los medidores, asi que sin alguien que envie la
 * lectura el grafico, el desglose por equipo y las alertas de demanda se
 * quedan sin datos con los que trabajar.
 *
 * El backend valora la lectura con la tarifa del local y la franja horaria en
 * que se midio, de modo que aqui no se calcula ningun precio.
 *
 * @returns {Promise<import("../types").EnergyReading>}
 */
export async function createReading(userId, input) {
  const {
    meterId,
    deviceId = null,
    energyKwh,
    powerWatts = 0,
    voltage = 0,
    current = 0,
    // 60 Hz es la frecuencia de la red peruana. El backend exige una
    // fisicamente posible (45-65 Hz) y rechaza la lectura si no lo es, asi que
    // enviar cero hacia imposible registrar nada a mano.
    frequency = 60,
    timestamp = null,
    readingType = "MANUAL",
    phase = null,
  } = input;
  const momento = timestamp || new Date().toISOString();
  if (DEMO_MODE) {
    await delay(300);
    return {
      readingId: crypto.randomUUID(),
      meterId,
      deviceId,
      powerWatts,
      voltage,
      current,
      frequency,
      energyKwh,
      estimatedCost: null,
      timestamp: momento,
      readingType,
      phase,
    };
  }
  const { data } = await api.post(`${BASE}/energy-readings`, {
    user_id: userId,
    meter_id: meterId,
    // El equipo es opcional y lo declara quien envia la lectura: el medidor
    // cuelga del local o de una zona, nunca de un equipo, asi que esta es la
    // unica forma de atribuir consumo a uno.
    device_id: deviceId || null,
    power_watts: powerWatts,
    voltage,
    current,
    frequency,
    energy_kwh: energyKwh,
    timestamp: momento,
    reading_type: readingType,
    phase,
  });
  return mapReading(data);
}

/**
 * Emite (o rota) la credencial con la que el medidor envia sus lecturas solo.
 *
 * <p>El backend devuelve la clave en claro una unica vez: de ella guarda solo
 * el hash. Quien la pierda tiene que emitir otra, y emitir otra invalida la
 * anterior, que es como se retira la de un aparato que se cree comprometido.
 *
 * @returns {Promise<{meterId: string, apiKey: string, issuedAt: string}>}
 */
export async function issueMeterCredential(meterId) {
  if (DEMO_MODE) {
    await delay(400);
    return {
      meterId,
      apiKey: "sems_mk_" + crypto.randomUUID().replace(/-/g, "") + "DEMO",
      issuedAt: new Date().toISOString(),
    };
  }
  const { data } = await api.post(`${BASE}/energy-meters/${meterId}/credential`, {});
  return {
    meterId: data.meter_id,
    apiKey: data.api_key,
    issuedAt: data.issued_at,
  };
}

/** @returns {import("../types").EnergyMeter} */
function mapMeter(m) {
  return {
    meterId: m.id,
    // La serie es lo que distingue un medidor de otro: el modelo se repite en
    // todos los aparatos iguales y la lista mostraba "EOS" dos veces.
    name: m.meter_serial || m.model,
    serial: m.meter_serial,
    siteId: m.site_id ?? null,
    zoneId: m.zone_id ?? null,
    active: m.status === "active",
    // Ultimo contacto del medidor con el servidor. Sustituye a una "lectura
    // acumulada" que se rellenaba siempre con 0: el backend no informa ningun
    // acumulado, y la tarjeta decia 0 kWh a medidores con meses de datos.
    lastSeenAt: m.last_seen_at ?? null,
    // Nulo mientras el medidor no tenga clave de ingesta. Los backends que
    // todavia no informan el campo lo dejan asi, y la interfaz se limita a no
    // mostrar la fecha.
    credentialIssuedAt: m.credential_issued_at ?? null,
  };
}

/** @returns {Promise<import("../types").EnergyMeter[]>} */
export async function getMeters(userId) {
  if (DEMO_MODE) {
    await delay(250);
    return demoMeters;
  }
  const { data } = await api.get(`${BASE}/energy-meters/user/${userId}`);
  return (data ?? []).map(mapMeter);
}

/**
 * Vincula (registra y asocia) un medidor EOS al establecimiento.
 * El backend exige marca y ubicacion ademas del numero de serie.
 *
 * @returns {Promise<import("../types").EnergyMeter>}
 */
export async function linkMeter(userId, serial, opts = {}) {
  const { model = "EOS", siteId, zoneId } = opts;
  if (DEMO_MODE) {
    await delay(300);
    return {
      meterId: crypto.randomUUID(),
      name: model || serial,
      serial,
      siteId: siteId ?? null,
      zoneId: zoneId ?? null,
      active: true,
      lastSeenAt: null,
    };
  }
  const { data } = await api.post(`${BASE}/energy-meters`, {
    user_id: userId,
    site_id: siteId,
    zone_id: zoneId || null,
    meter_serial: serial,
    model,
    brand: "EOS",
    status: "active",
  });
  return mapMeter(data);
}

/**
 * Medidores instalados en un local (US20).
 *
 * Es la cobertura de medicion del local: cuantos puntos se estan midiendo y
 * cuales quedan sin medir.
 *
 * @returns {Promise<import("../types").EnergyMeter[]>}
 */
export async function listMetersBySite(siteId) {
  if (DEMO_MODE) {
    await delay(250);
    return demoMeters.filter((m) => !m.siteId || m.siteId === siteId);
  }
  const { data } = await api.get(`${BASE}/energy-meters/site/${siteId}`);
  return (data ?? []).map(mapMeter);
}

/**
 * Medidores de una zona concreta del local (US21).
 * @returns {Promise<import("../types").EnergyMeter[]>}
 */
export async function listMetersByZone(zoneId) {
  if (DEMO_MODE) {
    await delay(250);
    return demoMeters.filter((m) => m.zoneId === zoneId);
  }
  const { data } = await api.get(`${BASE}/energy-meters/zone/${zoneId}`);
  return (data ?? []).map(mapMeter);
}

/**
 * Traslada un medidor a otra zona del mismo local (US22).
 *
 * Pasar null lo deja sin zona, que es valido: sigue siendo del local. A otro
 * local no se puede mover, porque seria otro suministro y otro recibo.
 *
 * @returns {Promise<import("../types").EnergyMeter>}
 */
export async function reassignMeterZone(meterId, zoneId) {
  if (DEMO_MODE) {
    await delay(200);
    return { meterId, zoneId: zoneId || null };
  }
  const { data } = await api.patch(`${BASE}/energy-meters/${meterId}/zone`, {
    zone_id: zoneId || null,
  });
  return mapMeter(data);
}

/**
 * Tarifa comercial vigente para una categoria del pliego (US27).
 *
 * Es la diferencia con una tarifa domestica: no hay un unico precio por kWh,
 * sino precio en punta, precio fuera de punta y un cargo por potencia que no
 * depende de cuanta energia se gasto sino del pico mas alto del mes.
 *
 * @param {string} category BT5B, BT3, BT4, MT2 o MT3
 */
export async function getCommercialTariff(category) {
  if (DEMO_MODE) {
    await delay(200);
    return {
      provider: "Plus Energia",
      tariffCategory: category,
      currency: "PEN",
      energyPeakPerKwh: 0.281,
      energyOffPeakPerKwh: 0.2395,
      powerPerKwMonth: 58.4,
      excessPowerPerKwMonth: 87.6,
      fixedCharge: 12.8,
      igv: 0.18,
      peakHours: "18:00-23:00",
      peakEveryDay: true,
      inPeakNow: new Date().getHours() >= 18 && new Date().getHours() < 23,
    };
  }
  const { data } = await api.get(`${BASE}/energy/tariffs/${category}`);
  return {
    provider: data.provider,
    tariffCategory: data.tariff_category,
    currency: data.currency,
    energyPeakPerKwh: data.energy_peak_per_kwh ?? 0,
    energyOffPeakPerKwh: data.energy_off_peak_per_kwh ?? 0,
    powerPerKwMonth: data.power_per_kw_month ?? 0,
    excessPowerPerKwMonth: data.excess_power_per_kw_month ?? 0,
    fixedCharge: data.fixed_charge ?? 0,
    igv: data.igv ?? 0,
    peakHours: data.peak_hours,
    // Que dias cuentan como punta depende del suministro: la exclusion de
    // domingos no es automatica, la concede la distribuidora a quien la pide.
    peakEveryDay: data.peak_every_day !== false,
    inPeakNow: Boolean(data.in_peak_now),
  };
}

/**
 * Estima el recibo del mes y desglosa cuanto pesa el cargo por potencia (US36).
 *
 * El desglose es lo util: ver que una parte del recibo no se paga por consumir
 * sino por el pico es lo que justifica vigilar la demanda.
 */
export async function estimateBill({ tariffCategory, kwhPeak, kwhOffPeak, maxDemandKw,
  contractedPowerKw }) {
  const payload = {
    tariff_category: tariffCategory,
    kwh_peak: kwhPeak,
    kwh_off_peak: kwhOffPeak,
    max_demand_kw: maxDemandKw,
    contracted_power_kw: contractedPowerKw,
  };
  if (DEMO_MODE) {
    await delay(300);
    const energia = kwhPeak * 0.281 + kwhOffPeak * 0.2395;
    const dentro = Math.min(maxDemandKw, contractedPowerKw);
    const exceso = Math.max(maxDemandKw - contractedPowerKw, 0);
    const potencia = dentro * 58.4 + exceso * 87.6;
    const subtotal = energia + potencia + 12.8;
    return {
      currency: "PEN",
      energyCost: +energia.toFixed(2),
      powerCost: +potencia.toFixed(2),
      fixedCharge: 12.8,
      subtotal: +subtotal.toFixed(2),
      igv: +(subtotal * 0.18).toFixed(2),
      total: +(subtotal * 1.18).toFixed(2),
      excessKw: +exceso.toFixed(2),
      hasExcess: exceso > 0,
      powerSharePct: +((potencia / subtotal) * 100).toFixed(1),
    };
  }
  const { data } = await api.post(`${BASE}/energy/bill-estimate`, payload);
  // El peso de la potencia lo calcula el backend: es su respuesta a US36 y no
  // tiene sentido recalcularla aqui con otro redondeo.
  return {
    currency: data.currency,
    energyCost: data.energy_cost ?? 0,
    powerCost: data.power_cost ?? 0,
    fixedCharge: data.fixed_charge ?? 0,
    subtotal: data.subtotal ?? 0,
    igv: data.igv ?? 0,
    total: data.total ?? 0,
    excessKw: data.excess_power_kw ?? 0,
    hasExcess: Boolean(data.has_power_excess),
    powerSharePct: data.power_share_pct ?? null,
  };
}

/**
 * Desvincula el medidor de la cuenta. No borra nada: el historico de lecturas
 * se conserva y el medidor puede volver a vincularse registrando el mismo
 * numero de serie. Deja de aparecer en la lista del usuario.
 */
export async function unlinkMeter(meterId) {
  if (DEMO_MODE) {
    await delay(200);
    return;
  }
  await api.delete(`${BASE}/energy-meters/${meterId}`);
}

// --- Resumenes por periodo (RF-MON-06): semana y mes ---

/**
 * @typedef {object} PeriodSummary
 * @property {string} key    clave interna (2026-S27 / 2026-07)
 * @property {string} label  etiqueta legible
 * @property {number} kwh
 * @property {number} cost
 */

/**
 * @typedef {object} ConsumptionSummary
 * @property {PeriodSummary[]} weekly
 * @property {PeriodSummary[]} monthly
 */

// Semana ISO (ano-semana) a partir de una fecha.
function isoWeekKey(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (date.getUTCDay() + 6) % 7; // lunes=0
  date.setUTCDate(date.getUTCDate() - dayNum + 3); // jueves de esa semana
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((date.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${date.getUTCFullYear()}-S${String(week).padStart(2, "0")}`;
}

/**
 * Agrupa las lecturas diarias en resumenes por semana y por mes.
 * @returns {Promise<ConsumptionSummary>}
 */
export async function getConsumptionSummary(userId, days = 90, cargado = {}) {
  const readings = await getReadings(userId, days, cargado); // [{date, kwh, cost}] por dia
  const weekMap = new Map();
  const monthMap = new Map();

  for (const r of readings) {
    const d = new Date(r.date + "T00:00:00");
    if (isNaN(d.getTime())) continue;

    const wk = isoWeekKey(d);
    const w = weekMap.get(wk) ?? { key: wk, label: wk.replace("-S", " · Sem "), kwh: 0, cost: 0 };
    w.kwh += r.kwh; w.cost += r.cost;
    weekMap.set(wk, w);

    const mo = r.date.slice(0, 7); // YYYY-MM
    const m = monthMap.get(mo) ?? { key: mo, label: mo, kwh: 0, cost: 0 };
    m.kwh += r.kwh; m.cost += r.cost;
    monthMap.set(mo, m);
  }

  const round = (arr) =>
    arr.map((p) => ({ ...p, kwh: +p.kwh.toFixed(2), cost: +p.cost.toFixed(2) }));

  return {
    weekly: round([...weekMap.values()]).slice(-8),   // ultimas 8 semanas
    monthly: round([...monthMap.values()]).slice(-6), // ultimos 6 meses
  };
}
