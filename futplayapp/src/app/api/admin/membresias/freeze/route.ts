import { NextResponse } from "next/server";
import { verifyAdmin, getAdminClient } from "@/utils/supabase/admin";
import { traducirError } from "@/lib/errores";

export const dynamic = "force-dynamic";

// Las reglas viven en la base (docs/migrations/2026-11-congelamiento.sql):
// congelar_membresia / reactivar_membresia son todo o nada y bloquean la fila,
// así un doble clic o un error a mitad no deja reservas canceladas sin congelar.

/** P0001 = regla de negocio (raise exception), P0002 = no existe. */
function respuestaError(error: { message: string; code?: string }) {
  const status = error.code === "P0002" ? 404 : error.code === "P0001" ? 400 : 500;
  return NextResponse.json({ error: traducirError(error.message) }, { status });
}

export async function POST(request: Request) {
  const user = await verifyAdmin();
  if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 403 });

  try {
    const admin = await getAdminClient();
    const body = await request.json();

    const membreciaId = body?.membreciaId;
    const accion = body?.accion;

    if (!membreciaId) {
      return NextResponse.json({ error: "membreciaId requerido" }, { status: 400 });
    }
    if (accion !== "congelar" && accion !== "reactivar") {
      return NextResponse.json({ error: 'accion debe ser "congelar" o "reactivar"' }, { status: 400 });
    }

    if (accion === "congelar") {
      const { data, error } = await admin.rpc("congelar_membresia", { p_membresia_id: membreciaId });
      if (error) return respuestaError(error);
      return NextResponse.json({ ok: true, congelada: true, reservasCanceladas: data });
    }

    const { data, error } = await admin.rpc("reactivar_membresia", { p_membresia_id: membreciaId });
    if (error) return respuestaError(error);
    return NextResponse.json({ ok: true, congelada: false, fecha_vencimiento: data });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error interno";
    return NextResponse.json({ error: traducirError(message) }, { status: 500 });
  }
}
