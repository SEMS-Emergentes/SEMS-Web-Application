// Lo que el visitante eligio en la Landing Page (segmento y plan) viaja en la
// URL del registro: /register?segment=chain&plan=business. Se guarda hasta que
// termina de crear la cuenta o de iniciar sesion, para llevarlo despues al plan
// que habia elegido en lugar de dejarlo en el panel sin rastro de esa eleccion.

const CLAVE = "sems-landing-choice";

/** Segmentos de la Landing Page y su valor en el backend. */
const SEGMENTOS = { chain: "RETAIL_CHAIN", "single-site": "INDEPENDENT" };
const PLANES = ["starter", "business", "enterprise"];

/**
 * Lee la eleccion de la query de la ruta. Ignora valores que no conoce: un
 * enlace viejo o editado a mano no debe preseleccionar algo inventado.
 *
 * @returns {{segment: string | null, plan: string | null}}
 */
export function leerEleccion(query = {}) {
  const segment = SEGMENTOS[String(query.segment ?? "")] ?? null;
  const plan = String(query.plan ?? "").toLowerCase();
  return { segment, plan: PLANES.includes(plan) ? plan : null };
}

export function recordarEleccion(eleccion) {
  if (!eleccion?.segment && !eleccion?.plan) return;
  try {
    sessionStorage.setItem(CLAVE, JSON.stringify(eleccion));
  } catch {
    /* sin almacenamiento la eleccion solo vive en la URL */
  }
}

/** Devuelve la eleccion guardada y la borra: solo se usa una vez. */
export function tomarEleccion() {
  try {
    const guardada = JSON.parse(sessionStorage.getItem(CLAVE) ?? "null");
    sessionStorage.removeItem(CLAVE);
    return guardada;
  } catch {
    return null;
  }
}

/** Ruta a la que ir tras entrar: Suscripcion si eligio un plan de pago. */
export function destinoTrasEntrar(eleccion) {
  const plan = eleccion?.plan;
  return plan && plan !== "starter" ? { path: "/subscription", query: { plan } } : "/";
}
