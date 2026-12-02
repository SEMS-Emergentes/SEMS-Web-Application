import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { refreshStore, tokenStore } from "@/lib/api";
import * as authService from "@/services/auth.service";
import { getMyMembership } from "@/services/organizations.service";

const USER_KEY = "sems-user";

function readStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    // Dato corrupto en localStorage: preferimos empezar sin sesion antes que
    // reventar el arranque de la aplicacion.
    return null;
  }
}

/**
 * Sesion del usuario.
 *
 * Sustituye al AuthContext de React. Pinia da el mismo estado compartido sin
 * necesidad de envolver la aplicacion en un proveedor, y cualquier componente
 * lo consume con `useAuthStore()`.
 */
export const useAuthStore = defineStore("auth", () => {
  const user = ref(readStoredUser());
  const loading = ref(false);

  const isAuthenticated = computed(() => Boolean(tokenStore.get()));

  // Papel en la organizacion. Null mientras no se ha consultado o si la cuenta
  // aun no tiene organizacion: en ese caso es quien va a crearla, y actua como
  // titular.
  const membership = ref(null);
  const membershipLoaded = ref(false);

  /**
   * Id con el que se consultan los datos: el del titular de la organizacion.
   * Para el titular coincide con el propio; para un miembro invitado no, y sin
   * esto entraba a un panel vacio.
   */
  const dataUserId = computed(() => membership.value?.ownerUserId ?? user.value?.id ?? null);
  const role = computed(() => membership.value?.role ?? "ORG_ADMIN");
  const isOwner = computed(() => dataUserId.value === user.value?.id);
  const canManage = computed(() => role.value === "ORG_ADMIN" || role.value === "SUPERVISOR");
  const canAdminister = computed(() => role.value === "ORG_ADMIN");

  async function loadMembership() {
    if (!user.value) return;
    try {
      membership.value = await getMyMembership(user.value.id);
      membershipLoaded.value = true;
    } catch {
      // Sin red o sin permiso se sigue como titular; las vistas mostraran su
      // propio error si los datos tampoco cargan.
      membershipLoaded.value = false;
    }
  }

  function persist({ token, refreshToken }, u) {
    tokenStore.set(token);
    refreshStore.set(refreshToken);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    user.value = u;
  }

  /**
   * Si hay token pero no usuario en memoria, recupera el perfil.
   * Se llama una vez al arrancar la aplicacion.
   */
  async function restore() {
    if (!tokenStore.get() || user.value) return;
    try {
      const u = await authService.getMe();
      user.value = u;
      localStorage.setItem(USER_KEY, JSON.stringify(u));
    } catch {
      // Token invalido o expirado: se queda sin sesion y el guard de rutas
      // lo mandara al login.
    }
  }

  async function login(email, password) {
    loading.value = true;
    try {
      const res = await authService.login(email, password);
      persist(res, res.user);
    } finally {
      loading.value = false;
    }
  }

  async function loginWithGoogle(idToken) {
    loading.value = true;
    try {
      const res = await authService.loginWithGoogle(idToken);
      persist(res, res.user);
    } finally {
      loading.value = false;
    }
  }

  async function register(fullName, email, password, segment) {
    loading.value = true;
    try {
      const res = await authService.register(fullName, email, password, segment);
      persist(res, res.user);
    } finally {
      loading.value = false;
    }
  }

  /**
   * Guarda el perfil (nombre y segmento) en el backend y refresca la copia
   * local con lo que responde.
   *
   * Antes solo escribia en localStorage, de modo que el cambio se perdia al
   * entrar desde otro equipo o al limpiar el navegador.
   */
  async function updateProfile(patch) {
    if (!user.value) return;
    loading.value = true;
    try {
      const actualizado = await authService.updateProfile({
        fullName: patch.fullName ?? user.value.fullName,
        segment: patch.segment ?? user.value.segment,
      });
      localStorage.setItem(USER_KEY, JSON.stringify(actualizado));
      user.value = actualizado;
    } finally {
      loading.value = false;
    }
  }

  async function logout() {
    // Primero el servidor, que necesita el token de refresco que se borra justo
    // despues; da igual si falla, el cierre local no se negocia.
    await authService.logout();
    tokenStore.clear();
    refreshStore.clear();
    localStorage.removeItem(USER_KEY);
    user.value = null;
    membership.value = null;
    membershipLoaded.value = false;
    // Redireccion dura a proposito: garantiza volver al login sin depender del
    // router y ademas limpia todo el estado en memoria (incluida la cache de
    // vue-query, que si no conservaria datos del usuario anterior).
    window.location.replace("/login");
  }

  return {
    user,
    loading,
    membership,
    membershipLoaded,
    dataUserId,
    role,
    isOwner,
    canManage,
    canAdminister,
    loadMembership,
    isAuthenticated,
    restore,
    login,
    loginWithGoogle,
    register,
    updateProfile,
    logout,
  };
});
