
export interface FunnelValidationResult {
  valid: boolean;
  error?: string;
}

export class FunnelAnalyst {
  /**
   * Strictly validates a funnel stage transition using contextual evidence.
   */
  public static validateTransition(
    stage: string,
    evidence: string
  ): FunnelValidationResult {
    const cleanedEvidence = (evidence || "").trim();

    if (!cleanedEvidence) {
      return {
        valid: false,
        error: "Funnel Analyst: Evidence description cannot be empty."
      };
    }

    switch (stage) {
      case "published_verified": {
        const hasHash = /hash|md5|sha|[0-9a-f]{32,64}/i.test(cleanedEvidence);
        const hasFile = /\/content\/|\.txt|\.md|\.json/i.test(cleanedEvidence);
        if (!hasHash || !hasFile) {
          return {
            valid: false,
            error:
              "Rechazado por Analista de Embudo: La fase 'published_verified' requiere indicar un archivo de asset válido con su hash verificador (MD5/SHA) en el campo de evidencia."
          };
        }
        break;
      }

      case "lead_verified": {
        const hasCSV = /\.csv|database|mock_db/i.test(cleanedEvidence);
        const hasCount = /[0-9]+/i.test(cleanedEvidence);
        if (!hasCSV || !hasCount) {
          return {
            valid: false,
            error:
              "Rechazado por Analista de Embudo: La fase 'lead_verified' requiere referenciar un archivo de registro (ej. csv/mock_db) con el conteo de leads locales detectados."
          };
        }
        break;
      }

      case "sale_verified": {
        const hasLedger = /ledger|blockchain|block|transacci/i.test(cleanedEvidence);
        const hasTxHash = /0x[0-9a-fA-F]{30,66}/i.test(cleanedEvidence);
        if (!hasLedger || !hasTxHash) {
          return {
            valid: false,
            error:
              "Rechazado por Analista de Embudo: La fase 'sale_verified' requiere un hash de transacción de simulación de Ledger válido (0x...) para mitigar alucinaciones de ventas."
          };
        }
        break;
      }

      case "blocked": {
        if (cleanedEvidence.length < 10) {
          return {
            valid: false,
            error:
              "Rechazado por Analista de Embudo: Se requiere una justificación detallada (mínimo 10 caracteres) para marcar un producto como bloqueado."
          };
        }
        break;
      }

      default:
        break;
    }

    return { valid: true };
  }
}
