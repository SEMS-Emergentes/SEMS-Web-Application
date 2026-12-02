<script setup>
import { ref, computed, watch } from "vue";
import { useQuery, useMutation, useQueryClient } from "@tanstack/vue-query";
import { Gauge, Plus, Trash2, LoaderCircle, QrCode, KeyRound } from "lucide-vue-next";
import UiCard from "./ui/UiCard.vue";
import UiCardTitle from "./ui/UiCardTitle.vue";
import UiBadge from "./ui/UiBadge.vue";
import UiButton from "./ui/UiButton.vue";
import UiLoading from "./ui/UiLoading.vue";
import UiErrorState from "./ui/UiErrorState.vue";
import QrScannerModal from "./QrScannerModal.vue";
import MeterCredentialModal from "./MeterCredentialModal.vue";
import MeterLatestReading from "./MeterLatestReading.vue";
import {
  getMeters,
  linkMeter,
  unlinkMeter,
  reassignMeterZone,
} from "@/services/energy.service";
import { getMyOrganization, listSites, listZones } from "@/services/organizations.service";
import { useLangStore } from "@/stores/lang";

const props = defineProps({
  userId: { type: String, required: true },
  // Un OPERATOR ve los medidores pero no los vincula, traslada ni desvincula.
  readonly: { type: Boolean, default: false },
});

const { t } = useLangStore();
const qc = useQueryClient();

const serial = ref("");
const error = ref("");
const scanOpen = ref(false);

// Medidor cuya clave de ingesta se esta emitiendo, o nulo si el dialogo esta
// cerrado.
const credencialPara = ref(null);

// El local es obligatorio al dar de alta: la tarifa, la potencia contratada y
// el recibo son del suministro, no de la persona que registra el equipo. La
// zona es opcional, porque un local puede abrir antes de definirlas.
const siteId = ref("");
const zoneId = ref("");

/**
 * Lee el codigo de serie desde el texto del QR.
 *
 * Acepta texto plano (el propio serial) o un JSON con `serial`/`meter_serial`,
 * porque los medidores no traen todos el mismo formato de etiqueta.
 */
function parseMeterQr(text) {
  const raw = (text ?? "").trim();
  try {
    const obj = JSON.parse(raw);
    const found = String(obj.serial ?? obj.meter_serial ?? obj.serialNumber ?? obj.serie ?? "");
    if (found) return { serial: found, model: obj.model ? String(obj.model) : undefined };
  } catch {
    /* no era JSON: se trata como serial plano */
  }
  return { serial: raw };
}

const { data: meters, isLoading, isError } = useQuery({
  queryKey: computed(() => ["meters", props.userId]),
  queryFn: () => getMeters(props.userId),
});

const { data: organizacion } = useQuery({
  queryKey: computed(() => ["org", props.userId]),
  queryFn: () => getMyOrganization(props.userId),
});

const { data: locales } = useQuery({
  queryKey: computed(() => ["sites", organizacion.value?.organizationId]),
  queryFn: () => listSites(organizacion.value.organizationId),
  enabled: computed(() => Boolean(organizacion.value?.organizationId)),
});

const { data: zonas } = useQuery({
  queryKey: computed(() => ["zones", siteId.value]),
  queryFn: () => listZones(siteId.value),
  enabled: computed(() => Boolean(siteId.value)),
});

// Se preselecciona el primer local para que el alta no obligue a tocar el
// selector cuando solo hay uno.
watch(locales, (lista) => {
  if (!siteId.value && lista?.length) siteId.value = lista[0].siteId;
});

// Al cambiar de local, la zona elegida deja de ser valida.
watch(siteId, () => {
  zoneId.value = "";
});

const nombrePorId = computed(() => {
  const mapa = new Map();
  for (const s of locales.value ?? []) mapa.set(s.siteId, s.name);
  for (const z of zonas.value ?? []) mapa.set(z.zoneId, z.name);
  return mapa;
});

// last_seen_at es cuando el medidor hablo con el servidor, no la fecha de la
// lectura: un reenvio de lecturas viejas tambien lo mueve. Llamarlo "ultima
// lectura" contradecia a la tarjeta de consumo, que si muestra esa fecha.
function ultimoContacto(m) {
  if (!m.lastSeenAt) return t("Aún no ha enviado datos", "Hasn't sent data yet");
  const fecha = new Date(m.lastSeenAt).toLocaleString(t("es-PE", "en-US"), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${t("Último contacto", "Last contact")}: ${fecha}`;
}

// Un medidor vinculado no esta necesariamente en linea: el estado "active" solo
// dice que no se dio de baja. En linea es haber hablado con el servidor hace
// poco; antes uno recien dado de alta, sin un solo dato, salia "En linea".
const MINUTOS_EN_LINEA = 30;

function estadoDe(m) {
  if (!m.active) return { color: "slate", punto: "bg-slate-400", texto: t("Dado de baja", "Inactive") };
  if (!m.lastSeenAt) return { color: "amber", punto: "bg-amber-500", texto: t("Sin datos aún", "No data yet") };
  const minutos = (Date.now() - new Date(m.lastSeenAt).getTime()) / 60_000;
  return minutos <= MINUTOS_EN_LINEA
    ? { color: "green", punto: "bg-emerald-500 animate-pulse-soft", texto: t("En línea", "Online") }
    : { color: "slate", punto: "bg-slate-400", texto: t("Desconectado", "Offline") };
}

/** Texto de ubicacion de un medidor: local y, si la tiene, zona. */
function ubicacion(m) {
  const local = nombrePorId.value.get(m.siteId);
  const zona = nombrePorId.value.get(m.zoneId);
  if (!local && !zona) return null;
  return zona ? `${local ?? "?"} · ${zona}` : local;
}

const link = useMutation({
  mutationFn: ({ serial: s, model }) => linkMeter(props.userId, s, {
    model,
    siteId: siteId.value,
    zoneId: zoneId.value || null,
  }),
  onSuccess: (medidor) => {
    serial.value = "";
    error.value = "";
    qc.invalidateQueries({ queryKey: ["meters", props.userId] });
    // Dar de alta el medidor no hace que mida: hasta que el aparato tenga su
    // clave no puede enviar nada. Se ofrece aqui para que el alta y la puesta
    // en marcha sean un solo paso, que es como lo vive quien instala.
    credencialPara.value = medidor;
  },
  onError: (e) => {
    // Un serial repetido no es un serial mal escrito: decirle que lo revise lo
    // mandaba a buscar un error que no habia.
    error.value = e?.response?.status === 409
      ? t(
        "Ese medidor ya está vinculado. Búscalo en la lista o desvincúlalo primero.",
        "That meter is already linked. Find it in the list or unlink it first."
      )
      : t(
        "No se pudo vincular el medidor. Revisa el código de serie.",
        "Couldn't link the meter. Check the serial code."
      );
  },
});

const unlink = useMutation({
  mutationFn: (meterId) => unlinkMeter(meterId),
  onSuccess: () => qc.invalidateQueries({ queryKey: ["meters", props.userId] }),
});

// Traslado entre zonas del mismo local (US22). A otro local no se puede: seria
// otro suministro, con otra tarifa y otro recibo.
const mover = useMutation({
  mutationFn: ({ meterId, zone }) => reassignMeterZone(meterId, zone || null),
  onSuccess: () => {
    error.value = "";
    qc.invalidateQueries({ queryKey: ["meters", props.userId] });
  },
  onError: () => {
    error.value = t(
      "No se pudo trasladar el medidor. La zona tiene que ser del mismo local.",
      "Couldn't move the meter. The zone must belong to the same site."
    );
  },
});

function onLink() {
  const s = serial.value.trim();
  if (!s) return;
  if (!siteId.value) {
    error.value = t(
      "Elige el local donde está instalado el medidor.",
      "Pick the site where the meter is installed."
    );
    return;
  }
  link.mutate({ serial: s });
}

// Resultado del escaneo: se muestra el serial y se vincula sin pasos extra.
function onScan(text) {
  scanOpen.value = false;
  const { serial: s, model } = parseMeterQr(text);
  if (!s) return;
  serial.value = s;
  if (!siteId.value) {
    error.value = t(
      "Elige el local donde está instalado el medidor.",
      "Pick the site where the meter is installed."
    );
    return;
  }
  link.mutate({ serial: s, model });
}

function confirmUnlink(meterId) {
  if (window.confirm(t("¿Desvincular este medidor de tu cuenta?", "Unlink this meter from your account?"))) {
    unlink.mutate(meterId);
  }
}
</script>

<template>
  <UiCard>
    <UiCardTitle>
      {{ t("Medidores EOS", "EOS meters") }}
      <template #action>
        <Gauge class="h-4 w-4 text-slate-400" />
      </template>
    </UiCardTitle>

    <QrScannerModal
      v-if="scanOpen"
      @result="onScan"
      @close="scanOpen = false"
    />

    <MeterCredentialModal
      v-if="credencialPara"
      :meter-id="credencialPara.meterId"
      :meter-name="credencialPara.name"
      :issued-at="credencialPara.credentialIssuedAt"
      @close="credencialPara = null"
    />

    <UiLoading v-if="isLoading" />
    <UiErrorState v-else-if="isError" />
    <p
      v-else-if="(meters?.length ?? 0) === 0"
      class="py-3 text-sm text-slate-400"
    >
      {{ t("Aún no tienes un medidor vinculado.", "You don't have a meter linked yet.") }}
    </p>
    <ul
      v-else
      class="space-y-2.5"
    >
      <li
        v-for="m in meters"
        :key="m.meterId"
        class="flex flex-col gap-3 rounded-lg border border-slate-100 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-navy-800"
      >
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <span
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300"
          >
            <Gauge class="h-5 w-5" />
          </span>
          <div class="min-w-0">
            <p class="truncate font-semibold text-slate-900 dark:text-white">
              {{ m.name }}
            </p>
            <MeterLatestReading :meter-id="m.meterId" />
            <p class="text-xs text-slate-400">
              {{ ultimoContacto(m) }}
            </p>
            <p
              v-if="ubicacion(m)"
              class="truncate text-xs text-slate-400"
            >
              {{ ubicacion(m) }}
            </p>
            <!-- Los medidores dados de alta antes de que el local fuera
                 obligatorio no lo tienen, y conviene que se vea. -->
            <p
              v-else
              class="text-xs text-amber-600 dark:text-amber-400"
            >
              {{ t("Sin local asignado", "No site assigned") }}
            </p>
          </div>
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2">
          <!-- Traslado de zona: solo entre zonas del local del medidor. -->
          <select
            v-if="!readonly && m.siteId && m.siteId === siteId"
            :value="m.zoneId ?? ''"
            :disabled="mover.isPending.value"
            :title="t('Trasladar a otra zona', 'Move to another zone')"
            class="max-w-[9rem] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-blue-500 disabled:opacity-50 dark:border-navy-700 dark:bg-navy-950 dark:text-white"
            @change="mover.mutate({ meterId: m.meterId, zone: $event.target.value })"
          >
            <option value="">
              {{ t("Sin zona", "No zone") }}
            </option>
            <option
              v-for="z in zonas ?? []"
              :key="z.zoneId"
              :value="z.zoneId"
            >
              {{ z.name }}
            </option>
          </select>
          <UiBadge :color="estadoDe(m).color">
            <span :class="['h-1.5 w-1.5 rounded-full', estadoDe(m).punto]" />
            {{ estadoDe(m).texto }}
          </UiBadge>
          <button
            v-if="!readonly"
            type="button"
            :title="m.credentialIssuedAt
              ? t('Rotar la clave de envío', 'Rotate the sending key')
              : t('Emitir la clave de envío', 'Issue the sending key')"
            class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-blue-50 hover:text-blue-600 dark:hover:bg-blue-500/10"
            @click="credencialPara = m"
          >
            <KeyRound class="h-4 w-4" />
          </button>
          <button
            v-if="!readonly"
            type="button"
            :disabled="unlink.isPending.value"
            :title="t('Desvincular', 'Unlink')"
            class="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-500/10"
            @click="confirmUnlink(m.meterId)"
          >
            <LoaderCircle
              v-if="unlink.isPending.value"
              class="h-4 w-4 animate-spin"
            />
            <Trash2
              v-else
              class="h-4 w-4"
            />
          </button>
        </div>
      </li>
    </ul>

    <!-- Vincular un medidor: por QR o escribiendo el codigo de serie -->
    <div
      v-if="(locales?.length ?? 0) === 0"
      class="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
    >
      {{ t(
        "Registra un local antes de dar de alta un medidor: su consumo se atribuye al suministro del local.",
        "Register a site before adding a meter: its consumption is credited to the site's supply point."
      ) }}
    </div>

    <div
      v-else
      class="mt-4 grid gap-2 sm:grid-cols-2"
    >
      <label class="text-xs font-semibold uppercase tracking-wide text-slate-400">
        {{ t("Local", "Site") }}
        <select
          v-model="siteId"
          class="input-field mt-1 normal-case"
        >
          <option
            v-for="s in locales"
            :key="s.siteId"
            :value="s.siteId"
          >
            {{ s.name }}
          </option>
        </select>
      </label>
      <label class="text-xs font-semibold uppercase tracking-wide text-slate-400">
        {{ t("Zona (opcional)", "Zone (optional)") }}
        <select
          v-model="zoneId"
          class="input-field mt-1 normal-case"
        >
          <option value="">
            {{ t("Sin zona", "No zone") }}
          </option>
          <option
            v-for="z in zonas ?? []"
            :key="z.zoneId"
            :value="z.zoneId"
          >
            {{ z.name }}
          </option>
        </select>
      </label>
    </div>

    <form
      v-if="!readonly"
      class="mt-2 flex flex-col gap-2 sm:flex-row"
      @submit.prevent="onLink"
    >
      <input
        v-model="serial"
        :placeholder="t('Código de serie del medidor EOS', 'EOS meter serial code')"
        class="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500 dark:border-navy-700 dark:bg-navy-950 dark:text-white"
      >
      <button
        type="button"
        class="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:border-blue-400 hover:text-blue-600 dark:border-navy-700 dark:text-slate-300 dark:hover:text-blue-400"
        @click="error = ''; scanOpen = true"
      >
        <QrCode class="h-4 w-4" />
        {{ t("Escanear QR", "Scan QR") }}
      </button>
      <UiButton
        type="submit"
        :disabled="link.isPending.value || !serial.trim() || !siteId"
      >
        <LoaderCircle
          v-if="link.isPending.value"
          class="h-4 w-4 animate-spin"
        />
        <Plus
          v-else
          class="h-4 w-4"
        />
        {{ t("Vincular medidor", "Link meter") }}
      </UiButton>
    </form>

    <p
      v-if="error"
      class="mt-2 text-xs text-rose-600 dark:text-rose-400"
    >
      {{ error }}
    </p>
  </UiCard>
</template>
