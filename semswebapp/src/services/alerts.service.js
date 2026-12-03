import { api, DEMO_MODE, delay } from "@/lib/api";
import { demoAlerts, demoThresholds, demoPreferences, demoInactivityRules } from "@/lib/demoExtra";
import { listDevices } from "./devices.service";

// Modulo de alertas del backend.
const BASE = "/api/v1";

// --- Normalizacion: el backend usa snake_case y minusculas ---
function str(...vals) {
  for (const v of vals) if (typeof v === "string" && v) return v;
  return "";
}
// Las alertas de demanda llegan como CRITICAL/WARNING/INFO y el resto como
// HIGH/MEDIUM/LOW. Antes todo lo que no era de la segunda escala caia en
// MEDIUM, y un exceso de potencia se veia igual que un aviso preventivo.
const SEVERIDAD_EQUIVALENTE = { CRITICAL: "HIGH", WARNING: "MEDIUM", INFO: "LOW" };

export function normSeverity(s) {
  const u = String(s ?? "").toUpperCase();
  if (u === "HIGH" || u === "MEDIUM" || u === "LOW") return u;
  return SEVERIDAD_EQUIVALENTE[u] ?? "MEDIUM";
}
function normStatus(s) {
  switch (String(s ?? "").toLowerCase()) {
    case "resolved":
    case "closed":
    case "dismissed":
      return "RESOLVED";
    case "acknowledged":
      return "ACKNOWLEDGED";
    default:
      return "ACTIVE"; // open / pending / active
  }
}
function normType(t) {
  const s = String(t ?? "").toLowerCase();
  if (s.includes("anomaly")) return "ANOMALY";
  if (s.includes("inactiv")) return "INACTIVITY";
  // El aviso de potencia del local llegaba como "Umbral": se confundia con el
  // limite de consumo de un equipo, que es otra regla.
  if (s.includes("demand")) return "DEMAND";
  return "THRESHOLD";
}

const channelLabel = {
  EMAIL: "Correo electrónico",
};

/** @returns {Promise<import("../types/alerts").Alert[]>} */
export async function getAlerts(userId, cargado = {}) {
  if (DEMO_MODE) {
    await delay();
    return demoAlerts;
  }
  // Los equipos solo sirven para poner nombre donde el backend manda un
  // identificador; si quien llama ya los tiene, se los pasa.
  const [{ data }, devices] = await Promise.all([
    api.get(`${BASE}/users/${userId}/alerts`),
    cargado.devices ?? listDevices(userId).catch(() => []),
  ]);
  const nameById = new Map(devices.map((d) => [d.deviceId, d.deviceName]));
  return (data ?? []).map((a) => {
    const id = str(a.device_id);
    return {
      id: str(a.alert_id),
      type: normType(a.alert_type),
      title: str(a.title, a.message, "Alerta"),
      deviceName: nameById.get(id) || (id ? `Dispositivo ${id.slice(0, 6)}` : ""),
      message: str(a.message),
      severity: normSeverity(a.severity),
      status: normStatus(a.status),
      createdAt: str(a.triggered_at).slice(0, 16).replace("T", " "),
    };
  });
}

/**
 * Cuenta de alertas sin resolver (para el KPI del dashboard).
 *
 * Si falla devuelve 0 en vez de propagar: un contador es lo ultimo que deberia
 * tumbar el panel entero.
 *
 * @returns {Promise<number>}
 */
export async function getUnreadAlertCount(userId) {
  if (DEMO_MODE) return demoAlerts.filter((a) => a.status !== "RESOLVED").length;
  try {
    const { data } = await api.get(`${BASE}/users/${userId}/alerts`);
    return (data ?? []).filter((a) => normStatus(a.status) !== "RESOLVED").length;
  } catch {
    return 0;
  }
}

export async function updateAlertStatus(id, status) {
  if (DEMO_MODE) {
    await delay(200);
    return;
  }
  // El backend espera el estado en minusculas; al resolver enviamos resolved_at.
  const backendStatus = status === "RESOLVED" ? "resolved" : status === "ACKNOWLEDGED" ? "acknowledged" : "open";
  const body = { status: backendStatus };
  if (status === "RESOLVED") body.resolved_at = new Date().toISOString();
  await api.patch(`${BASE}/alerts/${id}/status`, body);
}

/** @returns {Promise<import("../types/alerts").Threshold[]>} */
export async function getThresholds(userId, cargado = {}) {
  if (DEMO_MODE) {
    await delay();
    return demoThresholds;
  }
  const [{ data }, devices] = await Promise.all([
    api.get(`${BASE}/users/${userId}/thresholds`),
    cargado.devices ?? listDevices(userId).catch(() => []),
  ]);
  const nameById = new Map(devices.map((d) => [d.deviceId, d.deviceName]));
  return (data ?? []).map((t) => {
    const id = str(t.device_id);
    return {
      id: str(t.threshold_id),
      // El nombre que la persona le puso ("Congeladora alta") es lo que busca
      // en la lista; antes solo se veia el del equipo y dos umbrales del mismo
      // equipo eran indistinguibles.
      name: str(t.threshold_name),
      deviceName: nameById.get(id) || (id ? `Dispositivo ${id.slice(0, 6)}` : ""),
      maxKwhPerDay: t.threshold_value ?? 0,
      enabled: Boolean(t.active),
    };
  });
}

/**
 * Crea un umbral de consumo para un dispositivo del usuario.
 * @param {{userId: string, deviceId: string, thresholdName: string, thresholdValue: number, metric?: string, operator?: string}} payload
 */
export async function createThreshold(payload) {
  if (DEMO_MODE) {
    await delay(300);
    return;
  }
  await api.post(`${BASE}/thresholds`, {
    user_id: payload.userId,
    device_id: payload.deviceId,
    threshold_name: payload.thresholdName,
    threshold_value: payload.thresholdValue,
    metric: payload.metric ?? "consumption_kwh",
    operator: payload.operator ?? ">",
    active: true,
  });
}

/** @returns {Promise<import("../types/alerts").NotificationPreference[]>} */
export async function getNotificationPreferences(userId) {
  if (DEMO_MODE) {
    await delay(250);
    return demoPreferences;
  }
  const { data } = await api.get(`${BASE}/users/${userId}/notification-preferences`);
  return (data ?? []).map((p) => {
    const channel = String(p.channel ?? "email").toUpperCase();
    return {
      channel,
      label: channelLabel[channel] ?? channel,
      enabled: Boolean(p.enabled),
    };
  });
}

export async function updateNotificationPreference(userId, channel, enabled) {
  if (DEMO_MODE) {
    await delay(150);
    return;
  }
  await api.post(`${BASE}/notification-preferences`, {
    user_id: userId,
    channel: channel.toLowerCase(),
    enabled,
    min_severity: "medium",
  });
}

/**
 * Reglas creadas durante una sesion de demostracion.
 *
 * <p>Viven en memoria y se pierden al recargar, que es justo lo que se quiere:
 * sin esto, crear una regla en modo demo no cambiaba nada en pantalla y el
 * formulario parecia roto.
 */
const reglasCreadasEnDemo = [];

/**
 * Reglas de inactividad del usuario (equipos que dejaron de reportar).
 *
 * @returns {Promise<{ruleId: string, deviceId: string, ruleName: string,
 *                    maxInactiveMinutes: number, active: boolean}[]>}
 */
export async function listInactivityRules(userId) {
  if (DEMO_MODE) {
    await delay(250);
    return [...demoInactivityRules, ...reglasCreadasEnDemo];
  }
  const { data } = await api.get(`${BASE}/users/${userId}/inactivity-rules`);
  return (data ?? []).map((r) => ({
    ruleId: r.inactivity_rule_id,
    deviceId: r.device_id ?? null,
    ruleName: r.rule_name,
    maxInactiveMinutes: r.max_inactive_minutes,
    active: Boolean(r.active),
  }));
}

/**
 * Crea una regla de inactividad para un equipo.
 *
 * <p>El backend la revisa cada pocos minutos y avisa cuando el equipo lleva
 * mas de ese tiempo sin reportar; mientras siga caido no repite el aviso.
 */
export async function createInactivityRule({ userId, deviceId, ruleName, maxInactiveMinutes }) {
  if (DEMO_MODE) {
    await delay(300);
    const regla = {
      ruleId: crypto.randomUUID(),
      deviceId,
      ruleName,
      maxInactiveMinutes,
      active: true,
    };
    reglasCreadasEnDemo.push(regla);
    return regla;
  }
  const { data } = await api.post(`${BASE}/inactivity-rules`, {
    user_id: userId,
    device_id: deviceId,
    rule_name: ruleName,
    max_inactive_minutes: maxInactiveMinutes,
    active: true,
  });
  return {
    ruleId: data.inactivity_rule_id,
    deviceId: data.device_id ?? null,
    ruleName: data.rule_name,
    maxInactiveMinutes: data.max_inactive_minutes,
    active: Boolean(data.active),
  };
}
