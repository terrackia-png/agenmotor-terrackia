export type FunnelStage = "new" | "qualified" | "offer_presented" | "checkout_requested" | "paid" | "delivered" | "closed";
export interface FunnelSession {
  sessionId: string;
  stage: FunnelStage;
  productId?: string;
  customerIntent?: string;
  lastMessage?: string;
}
export interface FunnelReply {
  stage: FunnelStage;
  message: string;
  checkoutRequiresProvider: true;
}

/**
 * Provider-neutral conversational sales state machine.
 * It prepares a checkout handoff but does not create payment links or charge customers.
 */
export class TerrackiaConversationFunnel {
  advance(session: FunnelSession, message: string, product?: {
    id: string; name: string; summary: string; priceLabel: string;
  }): FunnelReply {
    const input = message.trim();
    if (!input || input.length > 4000) throw new Error("INVALID_FUNNEL_MESSAGE");
    const normalized = input.toLocaleLowerCase("es");
    if (session.stage === "paid" || session.stage === "delivered" || session.stage === "closed") {
      return { stage: session.stage, message: "Esta conversación ya está cerrada. Si necesitás ayuda con tu pedido, indicá el número de orden.", checkoutRequiresProvider: true };
    }
    if (!product && !session.productId) {
      return { stage: "new", message: "¡Hola! ¿Qué resultado querés conseguir? Puedo orientarte sobre los recursos disponibles.", checkoutRequiresProvider: true };
    }
    if (session.stage === "new") {
      return {
        stage: "qualified",
        message: "Gracias. Te explico qué incluye " + (product?.name || "este recurso") +
          " y para quién está pensado. ¿Querés conocer el contenido y el precio?",
        checkoutRequiresProvider: true,
      };
    }
    if (session.stage === "qualified" || session.stage === "offer_presented") {
      if (/precio|comprar|pagar|adquirir|quiero|sí|si/.test(normalized)) {
        if (!product) return { stage: "offer_presented", message: "Necesito recuperar los datos del producto antes de preparar el checkout.", checkoutRequiresProvider: true };
        return {
          stage: "checkout_requested",
          message: "La oferta es " + product.name + ": " + product.summary + ". Precio informado: " +
            product.priceLabel + ". Puedo preparar el enlace de pago cuando el proveedor esté configurado.",
          checkoutRequiresProvider: true,
        };
      }
      return {
        stage: "offer_presented",
        message: product
          ? product.name + ": " + product.summary + " Precio: " + product.priceLabel + ". ¿Querés avanzar al pago?"
          : "¿Querés que te detalle el contenido antes de decidir?",
        checkoutRequiresProvider: true,
      };
    }
    if (session.stage === "checkout_requested") {
      return {
        stage: "checkout_requested",
        message: "Tu solicitud está lista para el proveedor de pagos. Todavía no se generó un cobro ni se recibió dinero. El checkout requiere un adaptador autenticado.",
        checkoutRequiresProvider: true,
      };
    }
    return { stage: session.stage, message: "Puedo ayudarte con información del producto o continuar cuando esté disponible el canal de pago.", checkoutRequiresProvider: true };
  }
}
