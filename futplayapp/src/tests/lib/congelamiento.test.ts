import { describe, it, expect } from "vitest";
import { diasRestantes, reactivacionAutomatica, vencimientoEfectivo } from "@/lib/congelamiento";

const ahora = new Date("2026-11-25T12:00:00Z");
const congelada = { congelada: true, fecha_congelamiento: "2026-11-10T12:00:00Z", fecha_vencimiento: "2026-11-15T12:00:00Z" };

describe("congelamiento", () => {
    it("CONG-001: congelada, el vencimiento se corre por lo que lleva en pausa aunque ya haya pasado", () => {
        expect(vencimientoEfectivo(congelada, ahora)).toBe("2026-11-30T12:00:00.000Z");
    });

    it("CONG-002: los días restantes no bajan mientras está congelada", () => {
        expect(diasRestantes(congelada, ahora)).toBe(5);
        expect(diasRestantes(congelada, new Date("2026-12-05T12:00:00Z"))).toBe(5);
    });

    it("CONG-003: sin congelar usa la fecha guardada", () => {
        const m = { ...congelada, congelada: false, fecha_congelamiento: null };
        expect(vencimientoEfectivo(m, ahora)).toBe(m.fecha_vencimiento);
        expect(diasRestantes(m, ahora)).toBe(0);
        expect(reactivacionAutomatica(m)).toBeNull();
    });

    it("CONG-004: se reactiva sola al mes, respetando el largo del mes", () => {
        expect(reactivacionAutomatica(congelada)).toBe("2026-12-10T12:00:00.000Z");
        expect(reactivacionAutomatica({ ...congelada, fecha_congelamiento: "2027-01-31T12:00:00Z" })).toBe("2027-02-28T12:00:00.000Z");
    });
});
