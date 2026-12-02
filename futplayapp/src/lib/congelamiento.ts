// Fechas de una membresía congelada. En la base, fecha_vencimiento recién se
// corre al reactivar: mostrarla tal cual hacía ver vencido un plan en pausa.

type Membresia = {
  fecha_vencimiento: string;
  congelada?: boolean | null;
  fecha_congelamiento?: string | null;
};

const DIA_MS = 24 * 60 * 60 * 1000;

/** Vencimiento real: si está congelada, el que tendría si se reactivara ahora. */
export function vencimientoEfectivo(m: Membresia, ahora: Date = new Date()): string {
  if (!m.congelada || !m.fecha_congelamiento) return m.fecha_vencimiento;
  const pausa = Math.max(0, ahora.getTime() - new Date(m.fecha_congelamiento).getTime());
  return new Date(new Date(m.fecha_vencimiento).getTime() + pausa).toISOString();
}

/** Días que le quedan al plan (los que conserva, si está congelado). */
export function diasRestantes(m: Membresia, ahora: Date = new Date()): number {
  const ms = new Date(vencimientoEfectivo(m, ahora)).getTime() - ahora.getTime();
  return Math.max(0, Math.ceil(ms / DIA_MS));
}

/** Cuándo se reactiva sola: 1 mes después de congelarla (interval '1 month' en la base). */
export function reactivacionAutomatica(m: Membresia): string | null {
  if (!m.congelada || !m.fecha_congelamiento) return null;
  const desde = new Date(m.fecha_congelamiento);
  const r = new Date(desde);
  r.setUTCMonth(r.getUTCMonth() + 1);
  // 31/01 + 1 mes = último día de febrero, igual que Postgres.
  if (r.getUTCDate() !== desde.getUTCDate()) r.setUTCDate(0);
  return r.toISOString();
}
