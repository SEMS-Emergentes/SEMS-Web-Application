<script setup>
import { ref, computed } from "vue";
import { useQuery, useMutation, useQueryClient } from "@tanstack/vue-query";
import { storeToRefs } from "pinia";
import { Plus } from "lucide-vue-next";
import UiCard from "@/components/ui/UiCard.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiLoading from "@/components/ui/UiLoading.vue";
import UiErrorState from "@/components/ui/UiErrorState.vue";
import DeviceCard from "@/components/DeviceCard.vue";
import DeviceModal from "@/components/DeviceModal.vue";
import { listDevices, createDevice, updateDevice, deleteDevice } from "@/services/devices.service";
import { getMyOrganization, listSites, listZones } from "@/services/organizations.service";
import { saveDeviceExtras } from "@/lib/deviceExtras";
import { useAuthStore } from "@/stores/auth";
import { useLangStore } from "@/stores/lang";
import { usePlanTier, usePlanDeviceLimit } from "@/composables/usePlan";
import { TIER_LABEL } from "@/lib/plan";

const qc = useQueryClient();
const { user, dataUserId, canManage, isOwner } = storeToRefs(useAuthStore());
const { t } = useLangStore();
const tier = usePlanTier();
const limit = usePlanDeviceLimit();

const addOpen = ref(false);
const editing = ref(null);

const { data: devices, isLoading, isError } = useQuery({
  queryKey: computed(() => ["devices", dataUserId.value]),
  queryFn: () => listDevices(dataUserId.value),
});

// El alta de dispositivo necesita el local al que pertenece, asi que la lista
// se carga aqui y se pasa al formulario. Las zonas solo del local elegido.
const { data: org } = useQuery({
  queryKey: computed(() => ["organization", dataUserId.value]),
  queryFn: () => getMyOrganization(dataUserId.value),
  enabled: computed(() => Boolean(user.value)),
});

const { data: sites } = useQuery({
  queryKey: computed(() => ["sites", org.value?.organizationId]),
  queryFn: () => listSites(org.value.organizationId),
  enabled: computed(() => Boolean(org.value?.organizationId)),
});

const selectedSiteId = ref("");

const { data: zones } = useQuery({
  queryKey: computed(() => ["zones", selectedSiteId.value]),
  queryFn: () => listZones(selectedSiteId.value),
  enabled: computed(() => Boolean(selectedSiteId.value)),
});

const errorEquipo = ref("");

// El backend responde en ingles; aqui se traduce lo que el usuario puede
// resolver por su cuenta y se nombra el plan con el mismo nombre que en
// Suscripcion.
function motivoDelRechazo(e) {
  const texto = e?.response?.data?.message ?? "";
  const cupo = texto.match(/the (\w+) plan includes (\d+) device/);
  if (e?.response?.status === 409 && cupo) {
    return t(
      `Tu plan ${cupo[1]} incluye ${cupo[2]} equipos por local y este local ya los tiene. Para agregar más, pasa a Business (50 por local) o Enterprise (ilimitados).`,
      `Your ${cupo[1]} plan includes ${cupo[2]} devices per site and this site is full. To add more, move to Business (50 per site) or Enterprise (unlimited).`
    );
  }
  if (e?.response?.status === 409 && /external_device_code/.test(texto)) {
    return t(
      "Ya existe un equipo con ese código. Usa otro código o edita el equipo existente.",
      "A device with that code already exists. Use another code or edit the existing device."
    );
  }
  if (e?.response?.status === 409 && /not active/.test(texto)) {
    return t("Ese local está archivado: elige otro.", "That site is archived: pick another one.");
  }
  return t("No se pudo guardar el equipo. Revisa los datos e inténtalo de nuevo.", "Couldn't save the device. Check the details and try again.");
}

const create = useMutation({
  mutationFn: async ({ payload, extras }) => {
    const device = await createDevice(payload);
    // Los extras se guardan con el id que devuelve el backend, no antes.
    saveDeviceExtras(device.deviceId, extras);
    return device;
  },
  onMutate: () => {
    errorEquipo.value = "";
  },
  onSuccess: () => {
    qc.invalidateQueries({ queryKey: ["devices"] });
    addOpen.value = false;
  },
  onError: (e) => {
    errorEquipo.value = motivoDelRechazo(e);
  },
});

const update = useMutation({
  onMutate: () => {
    errorEquipo.value = "";
  },
  mutationFn: async ({ id, payload, extras }) => {
    saveDeviceExtras(id, extras);
    return updateDevice(id, payload);
  },
  onSuccess: () => {
    // Cambiar el nombre de un dispositivo se ve en media aplicacion: consumo,
    // ranking, alertas y umbrales lo muestran. Se invalidan todas.
    ["devices", "consumption", "summary", "rankings", "alerts", "thresholds"].forEach((key) =>
      qc.invalidateQueries({ queryKey: [key] })
    );
    editing.value = null;
  },
  onError: (e) => {
    errorEquipo.value = motivoDelRechazo(e);
  },
});

const remove = useMutation({
  mutationFn: deleteDevice,
  onSuccess: (_data, deletedId) => {
    // Se quita de la lista en el acto en vez de recargar: la respuesta ya
    // confirmo el borrado y esperar otra vuelta se nota.
    qc.setQueriesData({ queryKey: ["devices"] }, (old) =>
      old ? old.filter((d) => d.deviceId !== deletedId) : old
    );
  },
});

// El limite es por local, como lo anuncia el plan: se cuenta cada local por
// separado y el formulario solo ofrece los que aun tienen cupo.
const porLocal = computed(() => {
  const mapa = new Map();
  for (const d of devices.value ?? []) mapa.set(d.siteId, (mapa.get(d.siteId) ?? 0) + 1);
  return mapa;
});
const sitiosConCupo = computed(() =>
  (sites.value ?? []).filter((s) => (porLocal.value.get(s.siteId) ?? 0) < limit.value)
);
const hasLimit = computed(() => Number.isFinite(limit.value));
const atLimit = computed(() =>
  hasLimit.value && (sites.value?.length ?? 0) > 0 && sitiosConCupo.value.length === 0
);
const tierLabel = computed(() => TIER_LABEL[tier.value]);

const modalOpen = computed(() => addOpen.value || Boolean(editing.value));
const saving = computed(() => create.isPending.value || update.isPending.value);

function closeModal() {
  addOpen.value = false;
  editing.value = null;
  errorEquipo.value = "";
}

function onSubmit({ payload, extras }) {
  if (editing.value) {
    update.mutate({ id: editing.value.deviceId, payload, extras });
  } else {
    create.mutate({ payload, extras });
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between gap-4">
      <div>
        <h2 class="font-display text-2xl font-extrabold text-slate-900 dark:text-white">
          {{ t("Dispositivos", "Devices") }}
        </h2>
        <p class="text-sm text-slate-500 dark:text-slate-400">
          {{ t("Gestiona los equipos vinculados a tu medidor.", "Manage the devices linked to your meter.") }}
          <template v-if="hasLimit">
            · {{ t(`hasta ${limit} por local`, `up to ${limit} per site`) }} ({{ tierLabel }})
          </template>
        </p>
      </div>
      <UiButton
        v-if="canManage"
        :disabled="atLimit"
        @click="addOpen = true"
      >
        <Plus class="h-4 w-4" /> {{ t("Agregar", "Add") }}
      </UiButton>
    </div>

    <div
      v-if="atLimit"
      class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
    >
      {{
        t(
          `Tus locales llegaron al límite de ${limit} dispositivos por local del plan ${tierLabel}.`,
          `Your sites reached the ${tierLabel} plan limit of ${limit} devices per site.`
        )
      }}
      <template v-if="isOwner">
        <RouterLink
          to="/subscription"
          class="font-semibold underline"
        >
          {{ t("Mejora tu plan", "Upgrade your plan") }}
        </RouterLink>
        {{ t(" para vincular más.", " to link more.") }}
      </template>
    </div>

    <UiLoading v-if="isLoading" />
    <UiErrorState v-else-if="isError" />
    <UiCard
      v-else-if="!devices || devices.length === 0"
      class="text-center text-sm text-slate-400"
    >
      {{
        t(
          canManage
            ? 'Aún no tienes dispositivos registrados. Agrega el primero con el botón "Agregar".'
            : "Tu organización aún no registra dispositivos.",
          canManage
            ? 'You have no devices yet. Add your first one with the "Add" button.'
            : "Your organization has not registered any devices yet."
        )
      }}
    </UiCard>
    <div
      v-else
      class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      <DeviceCard
        v-for="d in devices"
        :key="d.deviceId"
        :device="d"
        :readonly="!canManage"
        :deleting="remove.isPending.value && remove.variables.value === d.deviceId"
        @edit="editing = d"
        @delete="remove.mutate(d.deviceId)"
      />
    </div>

    <DeviceModal
      v-if="modalOpen"
      :key="editing?.deviceId ?? 'new'"
      :user-id="dataUserId ?? ''"
      :device="editing"
      :loading="saving"
      :sites="editing ? (sites ?? []) : sitiosConCupo"
      :zones="zones ?? []"
      :error="errorEquipo"
      @close="closeModal"
      @submit="onSubmit"
      @site-change="selectedSiteId = $event"
    />
  </div>
</template>
