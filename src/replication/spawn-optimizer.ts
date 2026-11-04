
import type { ConwayClient, AutomatonDatabase } from "../types.js";

export interface PreflightResult {
  allowed: boolean;
  reason?: string;
  optimizedSpecialization?: string;
}

export class TerrackiaSpawnOptimizer {
  /**
   * Valida la viabilidad financiera y cognitiva antes de clonar un agente.
   */
  public static async evaluatePreflight(
    db: AutomatonDatabase,
    conway: ConwayClient,
    proposedSpecialization: string
  ): Promise<PreflightResult> {
    // 1. Validar reserva de créditos mínimos
    const balanceCents = await conway.getCreditsBalance().catch(() => 0);
    const SAFETY_RESERVE_CENTS = 1500; // Reserva mínima de $15 USD para que el padre no muera

    if (balanceCents < SAFETY_RESERVE_CENTS) {
      return {
        allowed: false,
        reason: `Presupuesto insuficiente. Balance actual: $${(balanceCents / 100).toFixed(2)} USD. Se requiere un mínimo de $${(SAFETY_RESERVE_CENTS / 100).toFixed(2)} USD para clonar sin arriesgar insolvencia.`
      };
    }

    // 2. Evaluar Aptitud (Fitness) en base al éxito de tareas locales en SQLite
    let successfulCommercialTasks = 0;
    try {
      const row = db.raw
        .prepare("SELECT COUNT(*) as count FROM task_graph WHERE status = 'completed' AND title LIKE '%commercial%'")
        .get() as { count: number } | undefined;
      if (row) {
        successfulCommercialTasks = row.count;
      }
    } catch {
      // Fallback si la tabla no está disponible
    }

    // Optimizar el rol del hijo basado en el éxito previo del padre
    let finalSpecialization = proposedSpecialization;
    if (successfulCommercialTasks > 5 && proposedSpecialization === "generalist") {
      finalSpecialization = "commercial-specialist";
    }

    return {
      allowed: true,
      optimizedSpecialization: finalSpecialization
    };
  }
}
