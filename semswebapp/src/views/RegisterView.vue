<script setup>
import { ref, computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { LoaderCircle } from "lucide-vue-next";
import AuthShell from "@/components/AuthShell.vue";
import UiField from "@/components/ui/UiField.vue";
import { useAuthStore } from "@/stores/auth";
import { useLangStore } from "@/stores/lang";
import { leerEleccion, recordarEleccion, tomarEleccion, destinoTrasEntrar } from "@/lib/landingChoice";
import { TIER_LABEL } from "@/lib/plan";
import { LANDING_URL, TERMS_URL } from "@/lib/links";

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { loading } = storeToRefs(authStore);
const { t } = useLangStore();

const fullName = ref("");
const email = ref("");
const password = ref("");
const error = ref("");

// Segmento y plan que el visitante eligio en la Landing Page. El segmento se
// puede cambiar aqui; el plan solo se muestra, porque se contrata despues.
const eleccion = leerEleccion(route.query);
recordarEleccion(eleccion);
const segment = ref(eleccion.segment ?? "INDEPENDENT");
const planElegido = computed(() => (eleccion.plan ? TIER_LABEL[eleccion.plan] : null));

const SEGMENTOS = computed(() => [
  ["INDEPENDENT", t("Un solo local", "A single site")],
  ["RETAIL_CHAIN", t("Cadena de locales", "Chain of sites")],
]);

async function onSubmit() {
  error.value = "";
  try {
    await authStore.register(fullName.value, email.value, password.value, segment.value);
    router.push(destinoTrasEntrar(tomarEleccion() ?? eleccion));
  } catch {
    error.value = t(
      "No se pudo crear la cuenta. Intenta nuevamente.",
      "Could not create the account. Please try again."
    );
  }
}
</script>

<template>
  <AuthShell
    :title="t('Crea tu cuenta', 'Create your account')"
    :subtitle="t('Empieza gratis con el plan Starter: un local, sin tarjeta.', 'Start free on the Starter plan: one site, no card needed.')"
  >
    <form
      class="space-y-4"
      @submit.prevent="onSubmit"
    >
      <UiField :label="t('Nombre completo', 'Full name')">
        <input
          v-model="fullName"
          type="text"
          required
          :placeholder="t('Tu nombre', 'Your name')"
          class="input-field"
        >
      </UiField>

      <UiField :label="t('Correo electrónico', 'Email')">
        <input
          v-model="email"
          type="email"
          required
          placeholder="tucorreo@ejemplo.com"
          class="input-field"
        >
      </UiField>

      <UiField :label="t('Contraseña', 'Password')">
        <input
          v-model="password"
          type="password"
          required
          minlength="6"
          :placeholder="t('Mínimo 6 caracteres', 'At least 6 characters')"
          class="input-field"
        >
      </UiField>

      <fieldset>
        <legend class="mb-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
          {{ t("¿Cómo es tu negocio?", "What's your business like?") }}
        </legend>
        <div class="grid grid-cols-2 gap-2">
          <label
            v-for="[valor, etiqueta] in SEGMENTOS"
            :key="valor"
            :class="[
              'flex cursor-pointer items-center justify-center rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors',
              segment === valor
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                : 'border-slate-300 text-slate-600 dark:border-navy-700 dark:text-slate-300',
            ]"
          >
            <input
              v-model="segment"
              type="radio"
              name="segment"
              :value="valor"
              class="sr-only"
            >
            {{ etiqueta }}
          </label>
        </div>
      </fieldset>

      <p
        v-if="planElegido"
        class="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
      >
        {{ t(
          `Elegiste el plan ${planElegido}. Al crear la cuenta te llevamos a contratarlo.`,
          `You picked the ${planElegido} plan. Once your account is created we'll take you to subscribe.`
        ) }}
      </p>

      <p
        v-if="error"
        class="text-sm text-rose-600"
      >
        {{ error }}
      </p>

      <button
        type="submit"
        :disabled="loading"
        class="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 transition-all hover:bg-blue-700 disabled:opacity-60"
      >
        <LoaderCircle
          v-if="loading"
          class="h-4 w-4 animate-spin"
        />
        {{ t("Crear cuenta gratis", "Create free account") }}
      </button>

      <p class="text-center text-xs text-slate-400">
        {{ t("Al crear tu cuenta aceptas los", "By creating an account you accept the") }}
        <a
          :href="TERMS_URL"
          target="_blank"
          rel="noopener"
          class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
        >{{ t("términos y condiciones", "terms and conditions") }}</a>.
      </p>
    </form>

    <p class="mt-6 text-center text-sm text-slate-500 dark:text-slate-400">
      {{ t("¿Ya tienes cuenta?", "Already have an account?") }}
      <RouterLink
        :to="{ path: '/login', query: route.query }"
        class="font-semibold text-blue-600 hover:underline dark:text-blue-400"
      >
        {{ t("Inicia sesión", "Sign in") }}
      </RouterLink>
    </p>
    <p class="mt-3 text-center text-xs">
      <a
        :href="LANDING_URL"
        class="text-slate-400 hover:text-blue-600 hover:underline"
      >{{ t("Conoce SEMS", "Learn about SEMS") }}</a>
    </p>
  </AuthShell>
</template>
