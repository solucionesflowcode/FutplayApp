import { describe, it, expect, vi, beforeEach, afterAll, beforeAll } from "vitest";
import { createMockServerClient, __resetMocks, __setTableData, __setAuthUser, __setRpcResponse } from "@/tests/mocks/supabase";

beforeAll(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
});

afterAll(() => {
    vi.unstubAllEnvs();
});

vi.mock("next/headers", () => ({
    cookies: vi.fn(() => Promise.resolve({ getAll: () => [] })),
}));

vi.mock("@supabase/ssr", () => ({
    createServerClient: vi.fn(() => createMockServerClient()),
}));

vi.mock("@supabase/supabase-js", () => ({
    createClient: vi.fn(() => createMockServerClient()),
}));

import { POST } from "@/app/api/admin/membresias/freeze/route";

function makeRequest(url: string, opts?: RequestInit): Request {
    return new Request(url, opts);
}

describe("POST /api/admin/membresias/freeze", () => {
    beforeEach(() => {
        __resetMocks();
        __setAuthUser({ id: "admin-1", email: "admin@test.cl" });
        __setTableData("usuario", { id: "admin-1", rol: "administrador" });
    });

    it("FRZ-001: devuelve 403 si no hay usuario autenticado", async () => {
        __setAuthUser(null);

        const res = await POST(makeRequest("http://localhost:3000/api/admin/membresias/freeze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ membreciaId: "m1", accion: "congelar" }),
        }));

        expect(res.status).toBe(403);
    });

    it("FRZ-002: devuelve 403 si no es administrador", async () => {
        __setTableData("usuario", { id: "user-1", rol: "jugador" });
        __setAuthUser({ id: "user-1", email: "user@test.cl" });

        const res = await POST(makeRequest("http://localhost:3000/api/admin/membresias/freeze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ membreciaId: "m1", accion: "congelar" }),
        }));

        expect(res.status).toBe(403);
    });

    it("FRZ-003: devuelve 400 si falta membreciaId", async () => {
        const res = await POST(makeRequest("http://localhost:3000/api/admin/membresias/freeze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accion: "congelar" }),
        }));

        expect(res.status).toBe(400);
    });

    it("FRZ-004: devuelve 400 si accion no es congelar/reactivar", async () => {
        const res = await POST(makeRequest("http://localhost:3000/api/admin/membresias/freeze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ membreciaId: "m1", accion: "pausar" }),
        }));

        expect(res.status).toBe(400);
    });

    const pedir = (accion: string) => POST(makeRequest("http://localhost:3000/api/admin/membresias/freeze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ membreciaId: "m1", accion }),
    }));

    it("FRZ-005: congelar usa la función de la base e informa las reservas canceladas", async () => {
        __setRpcResponse("congelar_membresia", 2);
        const res = await pedir("congelar");
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, congelada: true, reservasCanceladas: 2 });
    });

    it("FRZ-006: reactivar devuelve el nuevo vencimiento", async () => {
        __setRpcResponse("reactivar_membresia", "2026-12-11T17:30:49Z");
        const res = await pedir("reactivar");
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, congelada: false, fecha_vencimiento: "2026-12-11T17:30:49Z" });
    });

    it.each([
        ["congelar", "congelar_membresia", "La membresía ya está congelada"],
        ["congelar", "congelar_membresia", "No se puede congelar una membresía sin tokens: no tiene saldo que pausar"],
        ["congelar", "congelar_membresia", "Solo se puede congelar una membresía dentro de su vigencia"],
        ["reactivar", "reactivar_membresia", "La membresía no está congelada"],
        ["reactivar", "reactivar_membresia", "La membresía no tiene fecha de congelamiento registrada"],
    ])("FRZ-007: %s / %s: la regla de la base llega como 400 con su mensaje (%s)", async (accion, rpc, message) => {
        __setRpcResponse(rpc, null, { message, code: "P0001" });
        const res = await pedir(accion);
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe(message);
    });

    it("FRZ-008: membresía inexistente devuelve 404", async () => {
        __setRpcResponse("congelar_membresia", null, { message: "Membresía no encontrada", code: "P0002" });
        expect((await pedir("congelar")).status).toBe(404);
    });

    it("FRZ-009: un error de la base que no es regla devuelve 500", async () => {
        __setRpcResponse("congelar_membresia", null, { message: "connection lost", code: "08006" });
        expect((await pedir("congelar")).status).toBe(500);
    });
});
