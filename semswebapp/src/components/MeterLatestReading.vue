<script setup>
import { computed } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { getLatestMeterReading } from "@/services/energy.service";
import { kwh as fmtKwh } from "@/lib/format";
import { useLangStore } from "@/stores/lang";

// Ultima lectura de un medidor, en la lista de medidores (H-06). La lista solo
// decia cuando hablo con el servidor, y para saber que habia medido habia que
// ir al Resumen. Comparte la clave de cache con la tarjeta de consumo actual,
// asi que ambas muestran el mismo dato y registrar una lectura refresca las dos.
const props = defineProps({ meterId: { type: String, required: true } });

const { t } = useLangStore();

const { data: lectura, isLoading } = useQuery({
  queryKey: computed(() => ["meter-latest", props.meterId]),
  queryFn: () => getLatestMeterReading(props.meterId),
});

const texto = computed(() => {
  const l = lectura.value;
  if (!l) return null;
  const partes = [fmtKwh(l.energyKwh)];
  if (l.powerWatts > 0) partes.push(`${(l.powerWatts / 1000).toFixed(2)} kW`);
  const cuando = new Date(l.timestamp).toLocaleString(t("es-PE", "en-US"), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${t("Última lectura", "Last reading")}: ${partes.join(" · ")} · ${cuando}`;
});
</script>

<template>
  <p
    v-if="!isLoading"
    class="text-xs text-slate-500 dark:text-slate-400"
  >
    {{ texto ?? t("Sin lecturas registradas", "No readings recorded") }}
  </p>
</template>
