<script setup>
import { ref, computed } from "vue";
import { useQuery, useMutation, useQueryClient } from "@tanstack/vue-query";
import { storeToRefs } from "pinia";
import { Bell, Gauge, Check, Eye, LoaderCircle, Plus } from "lucide-vue-next";
import UiCard from "@/components/ui/UiCard.vue";
import UiCardTitle from "@/components/ui/UiCardTitle.vue";
import UiBadge from "@/components/ui/UiBadge.vue";
import UiButton from "@/components/ui/UiButton.vue";
import UiLoading from "@/components/ui/UiLoading.vue";
import UiErrorState from "@/components/ui/UiErrorState.vue";
import UiSegmented from "@/components/ui/UiSegmented.vue";
import UiToggle from "@/components/ui/UiToggle.vue";
import SeverityBadge from "@/components/ui/SeverityBadge.vue";
import ThresholdModal from "@/components/ThresholdModal.vue";
import DemandRulesCard from "@/components/DemandRulesCard.vue";
import InactivityRulesCard from "@/components/InactivityRulesCard.vue";
import UpgradeGate from "@/components/UpgradeGate.vue";
import { usePlanTier } from "@/composables/usePlan";
import { hasTier } from "@/lib/plan";
import {
  getAlerts,
  updateAlertStatus,
  getThresholds,
  createThreshold,
  getNotificationPreferences,
  updateNotificationPreference,
} from "@/services/alerts.service";
import { listDevices } from "@/services/devices.service";
import { kwh as fmtKwh } from "@/lib/format";
import { useAuthStore } from "@/stores/auth";
import { useLangStore } from "@/stores/lang";

const qc = useQueryClient();
const { user, dataUserId, canManage } = storeToRefs(useAuthStore());
const { t } = useLangStore();
// El aviso de demanda es del plan Business (DEMAND_ALERTS), como la analitica y
// los reportes; antes se podia usar sin plan y no se veia por que pagar.
const tier = usePlanTier();
const conAvisoDeDemanda = computed(() => hasTier(tier.value, "business"));

const STATUS_COLOR = { ACTIVE: "rose", ACKNOWLEDGED: "amber", RESOLVED: "green" };

const tab = ref("ALL");
const thresholdOpen = ref(false);

const enabled = computed(() => Boolean(user.value));

// Los equipos se piden una vez y se pasan a las alertas y a los umbrales, que
// solo los usan para poner nombre. Antes cada uno los pedia por su cuenta.
const { data: devices } = useQuery({
  queryKey: computed(() => ["devices", dataUserId.value]),
  queryFn: () => listDevices(dataUserId.value),
  enabled,
});

const conEquipos = computed(() =>
  devices.value === undefined ? null : { devices: devices.value }
);
const listoConEquipos = computed(() => Boolean(user.value) && conEquipos.value !== null);

const { data: alerts, isLoading: loadingAlerts, isError: errorAlerts } = useQuery({
  queryKey: computed(() => ["alerts", dataUserId.value]),
  queryFn: () => getAlerts(dataUserId.value, conEquipos.value),
  enabled: listoConEquipos,
});

const { data: thresholds, isLoading: loadingThresholds, isError: errorThresholds } = useQuery({
  queryKey: computed(() => ["thresholds", dataUserId.value]),
  queryFn: () => getThresholds(dataUserId.value, conEquipos.value),
  enabled: listoConEquipos,
});

const { data: prefs, isLoading: loadingPrefs, isError: errorPrefs } = useQuery({
  // Las preferencias de aviso son de cada persona, no de la organizacion.
  queryKey: computed(() => ["preferences", user.value?.id]),
  queryFn: () => getNotificationPreferences(user.value.id),
  enabled,
});

// La pestana "Vistas" no tenia como llenarse: solo existia "Resolver". Marcar
// como vista deja constancia de que alguien lo reviso sin darlo por cerrado.
const cambiarEstado = useMutation({
  mutationFn: ({ id, status }) => updateAlertStatus(id, status),
  onSuccess: () => {
    qc.invalidateQueries({ queryKey: ["alerts"] });
    qc.invalidateQueries({ queryKey: ["alerts-unread"] });
  },
});

const addThreshold = useMutation({
  mutationFn: createThreshold,
  onSuccess: () => {
    qc.invalidateQueries({ queryKey: ["thresholds"] });
    thresholdOpen.value = false;
  },
});

const togglePref = useMutation({
  mutationFn: (p) => updateNotificationPreference(user.value.id, p.channel, !p.enabled),
  onSuccess: () => qc.invalidateQueries({ queryKey: ["preferences"] }),
});

const tabs = computed(() => [
  ["ALL", t("Todas", "All")],
  ["ACTIVE", t("Activas", "Active")],
  ["ACKNOWLEDGED", t("Vistas", "Seen")],
  ["RESOLVED", t("Resueltas", "Resolved")],
]);

const statusLabel = computed(() => ({
  ACTIVE: t("Activa", "Active"),
  ACKNOWLEDGED: t("Vista", "Seen"),
  RESOLVED: t("Resuelta", "Resolved"),
}));

const typeLabel = computed(() => ({
  THRESHOLD: t("Umbral", "Threshold"),
  ANOMALY: t("Anomalía", "Anomaly"),
  INACTIVITY: t("Inactividad", "Inactivity"),
  DEMAND: t("Demanda", "Demand"),
}));

const filtered = computed(() =>
  (alerts.value ?? []).filter((a) => tab.value === "ALL" || a.status === tab.value)
);

// Solo el correo: es el unico canal que el backend envia. Plataforma web y SMS
// eran interruptores sin nada detras; la bandeja muestra los avisos siempre.
const channels = computed(() => [
  { channel: "EMAIL", label: t("Correo electrónico", "Email") },
]);

// Sin preferencia guardada el backend envia el correo, asi que el interruptor
// arranca encendido: antes se mostraba apagado mientras los correos llegaban.
function isEnabled(channel) {
  return (prefs.value ?? []).find((p) => p.channel === channel)?.enabled ?? true;
}

const deviceOptions = computed(() =>
  (devices.value ?? []).map((d) => ({ id: d.deviceId, name: d.deviceName }))
);

function enCurso(id, status) {
  const v = cambiarEstado.variables.value;
  return cambiarEstado.isPending.value && v?.id === id && v?.status === status;
}
</script>

<template>
  <div class="space-y-6">
    <div>
      <h2 class="font-display text-2xl font-extrabold text-slate-900 dark:text-white">
        {{ t("Alertas", "Alerts") }}
      </h2>
      <p class="text-sm text-slate-500 dark:text-slate-400">
        {{
          t(
            "Avisos, umbrales y preferencias de notificación.",
            "Alerts, thresholds and notification preferences."
          )
        }}
      </p>
    </div>

    <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <!-- Bandeja de alertas -->
      <UiCard class="lg:col-span-2">
        <UiCardTitle>
          {{ t("Bandeja de alertas", "Alerts inbox") }}
          <template #action>
            <UiSegmented
              v-model="tab"
              :options="tabs"
            />
          </template>
        </UiCardTitle>

        <UiLoading v-if="loadingAlerts" />
        <UiErrorState v-else-if="errorAlerts" />
        <div
          v-else-if="filtered.length === 0"
          class="py-12 text-center text-sm text-slate-400"
        >
          {{ t("No hay alertas en esta categoría.", "No alerts in this category.") }}
        </div>
        <ul
          v-else
          class="space-y-3"
        >
          <li
            v-for="a in filtered"
            :key="a.id"
            class="flex items-start gap-3 rounded-lg border border-slate-100 p-3.5 dark:border-navy-800"
          >
            <span
              class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"
            >
              <Bell class="h-4 w-4" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <p class="text-sm font-semibold text-slate-900 dark:text-white">
                  {{ a.title }}
                </p>
                <UiBadge color="slate">
                  {{ typeLabel[a.type] }}
                </UiBadge>
                <SeverityBadge :severity="a.severity" />
                <UiBadge :color="STATUS_COLOR[a.status]">
                  {{ statusLabel[a.status] }}
                </UiBadge>
              </div>
              <p class="mt-1 text-xs leading-snug text-slate-500 dark:text-slate-400">
                {{ a.message }}
              </p>
              <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] text-slate-400">
                  {{ a.deviceName ? `${a.deviceName} · ` : "" }}{{ a.createdAt }}
                </span>
                <div class="flex items-center gap-1">
                  <UiButton
                    v-if="canManage && a.status === 'ACTIVE'"
                    variant="ghost"
                    class="!py-1 !text-xs"
                    :disabled="cambiarEstado.isPending.value"
                    @click="cambiarEstado.mutate({ id: a.id, status: 'ACKNOWLEDGED' })"
                  >
                    <LoaderCircle
                      v-if="enCurso(a.id, 'ACKNOWLEDGED')"
                      class="h-3.5 w-3.5 animate-spin"
                    />
                    <Eye
                      v-else
                      class="h-3.5 w-3.5"
                    />
                    {{ t("Marcar como vista", "Mark as seen") }}
                  </UiButton>
                  <UiButton
                    v-if="canManage && a.status !== 'RESOLVED'"
                    variant="ghost"
                    class="!py-1 !text-xs"
                    :disabled="cambiarEstado.isPending.value"
                    @click="cambiarEstado.mutate({ id: a.id, status: 'RESOLVED' })"
                  >
                    <LoaderCircle
                      v-if="enCurso(a.id, 'RESOLVED')"
                      class="h-3.5 w-3.5 animate-spin"
                    />
                    <Check
                      v-else
                      class="h-3.5 w-3.5"
                    />
                    {{ t("Resolver", "Resolve") }}
                  </UiButton>
                </div>
              </div>
            </div>
          </li>
        </ul>
      </UiCard>

      <!-- Columna lateral -->
      <div class="space-y-6">
        <!-- Aviso de demanda: va primero porque es el que evita el cargo mas
             caro del recibo, no el que mas alertas produce. -->
        <DemandRulesCard
          v-if="user && conAvisoDeDemanda"
          :user-id="dataUserId"
          :readonly="!canManage"
        />
        <UpgradeGate
          v-else-if="user"
          compact
          required="business"
          :title="t('Aviso de demanda', 'Demand warning')"
          :description="t(
            'Te avisa antes de pasar la potencia contratada, el cargo más caro del recibo. Disponible desde el plan Business.',
            'It warns you before you exceed the contracted power, the costliest charge on the bill. Available from the Business plan.'
          )"
        />

        <!-- Equipos que dejaron de reportar: debajo de la demanda porque un
             equipo callado cuesta menos que un pico, pero por encima de los
             umbrales porque un equipo que no mide deja ciegos a esos umbrales. -->
        <InactivityRulesCard
          v-if="user"
          :user-id="dataUserId"
          :readonly="!canManage"
        />

        <!-- Umbrales -->
        <UiCard>
          <UiCardTitle>
            {{ t("Umbrales", "Thresholds") }}
            <template #action>
              <button
                v-if="canManage"
                type="button"
                class="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-blue-400"
                @click="thresholdOpen = true"
              >
                <Plus class="h-3.5 w-3.5" /> {{ t("Agregar", "Add") }}
              </button>
            </template>
          </UiCardTitle>
          <UiLoading v-if="loadingThresholds" />
          <UiErrorState v-else-if="errorThresholds" />
          <p
            v-else-if="(thresholds?.length ?? 0) === 0"
            class="py-3 text-center text-xs text-slate-400"
          >
            {{ t("Aún no definiste umbrales.", "No thresholds defined yet.") }}
          </p>
          <ul
            v-else
            class="space-y-3"
          >
            <li
              v-for="th in thresholds"
              :key="th.id"
              class="flex items-center gap-3"
            >
              <span
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-navy-800 dark:text-slate-400"
              >
                <Gauge class="h-4 w-4" />
              </span>
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium text-slate-900 dark:text-white">
                  {{ th.name || th.deviceName || t("Umbral", "Threshold") }}
                </p>
                <p class="truncate text-xs text-slate-400">
                  <template v-if="th.name && th.deviceName">
                    {{ th.deviceName }} ·
                  </template>
                  {{ t("Máx.", "Max") }} {{ fmtKwh(th.maxKwhPerDay) }}/{{ t("día", "day") }}
                </p>
              </div>
              <UiBadge :color="th.enabled ? 'green' : 'slate'">
                {{ th.enabled ? t("Activo", "On") : "Off" }}
              </UiBadge>
            </li>
          </ul>
        </UiCard>

        <!-- Preferencias de notificacion -->
        <UiCard>
          <UiCardTitle>{{ t("Notificaciones", "Notifications") }}</UiCardTitle>
          <p class="mb-3 text-xs text-slate-400">
            {{ t(
              "Los avisos siempre aparecen en la bandeja. Aquí eliges si además te llegan por correo.",
              "Alerts always show up in the inbox. Here you choose whether they also reach you by email."
            ) }}
          </p>
          <UiLoading v-if="loadingPrefs" />
          <UiErrorState v-else-if="errorPrefs" />
          <ul
            v-else
            class="space-y-3"
          >
            <li
              v-for="c in channels"
              :key="c.channel"
              class="flex items-center justify-between gap-3"
            >
              <span class="text-sm text-slate-700 dark:text-slate-200">{{ c.label }}</span>
              <UiToggle
                :model-value="isEnabled(c.channel)"
                @update:model-value="
                  togglePref.mutate({ channel: c.channel, label: c.label, enabled: isEnabled(c.channel) })
                "
              />
            </li>
          </ul>
        </UiCard>
      </div>
    </div>

    <ThresholdModal
      v-if="thresholdOpen && user"
      :user-id="dataUserId"
      :devices="deviceOptions"
      :loading="addThreshold.isPending.value"
      @close="thresholdOpen = false"
      @create="addThreshold.mutate($event)"
    />
  </div>
</template>
