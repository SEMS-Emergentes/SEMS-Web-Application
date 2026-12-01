// Direcciones publicas del producto fuera de esta aplicacion.
//
// La Landing Page y la app movil son la puerta de entrada y la otra cara de la
// web; antes la web no enlazaba a ninguna de las dos y quien llegaba aqui no
// tenia como volver a la pagina del producto ni bajar la app.

/** Landing Page publicada en GitHub Pages. */
export const LANDING_URL =
  import.meta.env.VITE_LANDING_URL || "https://sems-emergentes.github.io/SEMS-Landing-Page/";

/** Terminos y condiciones, que viven en la Landing Page. */
export const TERMS_URL = new URL("terms.html", LANDING_URL).href;

/**
 * APK de la ultima version de la app movil. El flujo de CI de la app la
 * publica en cada push a develop con la etiqueta fija apk-latest, asi que el
 * enlace no cambia entre versiones.
 */
export const APK_URL =
  "https://github.com/SEMS-Emergentes/SEMS-Mobile-App/releases/download/apk-latest/sems.apk";
