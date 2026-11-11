# Terrackia Engine — Fábrica Comercial y Automatización

Estado: especificación técnica incorporada a la arquitectura; no implica que los proveedores externos, modelos visuales, mensajería o pagos estén conectados ni habilitados en producción.

## 1. Objetivo y límites

Convertir Terrackia en una fábrica de productos digitales y operaciones comerciales para el mercado hispanohablante. Terry dirige; Agenmotor orquesta tareas, herramientas, estados y agentes especializados. Cada agente entrega activos verificables, no respuestas simuladas.

Principios:
- Español como idioma predeterminado; moneda, impuestos, privacidad y copy se parametrizan por mercado.
- Separar generación, revisión, aprobación, publicación y operación.
- Ningún agente inventa testimonios, resultados, credenciales, escasez, métricas, fuentes ni características del producto.
- Los actores virtuales deben identificarse como personajes generados por IA cuando el contexto pueda inducir a creer que son personas reales o clientes. No imitar personas reales sin autorización.
- Publicidad, mensajes masivos, uso de datos personales, publicación externa y cambios comerciales requieren políticas y consentimiento aplicables.
- El gateway solo confirma pagos con eventos autenticados y conciliados; una URL de checkout o captura de pantalla nunca acredita un cobro.
- Airtm solo se considera canal de recepción cuando exista integración oficial verificable; no se presupone API, webhook ni settlement.
- No se habilitan gastos, anuncios pagos, contratación, envíos masivos ni movimientos financieros sin aprobación explícita y límites de gasto.

## 2. Organización de agentes

| Agente | Responsabilidad | Entregables verificables |
|---|---|---|
| Terry / Director | Priorizar, descomponer, asignar, coordinar y reportar | Plan, asignaciones, estado, bloqueos, decisiones pendientes |
| Estratégico y Negocios | Investigación de demanda, segmento, competencia, propuesta de valor y viabilidad | Brief con fuentes, ICP/persona, posicionamiento, hipótesis y riesgos |
| Automatización y Fábrica | Transformar conocimiento aprobado en infoproductos y activos web | Índice, manuscrito, ejercicios, archivos, landing y paquete versionado |
| Comercial y Marketing | Campañas, piezas, guiones, anuncios y calendario multicanal | Matriz de mensajes, hooks, copys, guiones, prompts y variantes |
| Conversación y Conversión | Captura, consentimiento, nutrición, calificación, objeciones y checkout | Árboles conversacionales, plantillas, reglas de derivación y métricas |
| Finanzas y Rentabilidad | Precio, costos, margen, conciliación y riesgo de pagos | Unit economics, ledger, estado de pago y conciliación |
| Control, Calidad y Riesgos | Veracidad, originalidad, accesibilidad, seguridad, cumplimiento y QA | Checklist, hallazgos bloqueantes/no bloqueantes, evidencia de pruebas |

El agente Conversación y Conversión es una especialización funcional del área comercial; no reemplaza a Finanzas ni al gateway.

## 3. Flujo de producción y comercialización

```mermaid
flowchart TD
  A[Oportunidad / brief] --> B[Investigación y validación]
  B --> C{Aprobación de producto}
  C -- No --> B
  C -- Sí --> D[Fábrica: contenido y recursos]
  D --> E[QA: originalidad, precisión y UX]
  E --> F{Aprobación de publicación}
  F -- No --> D
  F -- Sí --> G[Landing + checkout + tracking]
  G --> H[Contenido orgánico / campañas]
  H --> I[Captura con consentimiento]
  I --> J[Nutrición y conversación]
  J --> K{Intención / objeción}
  K -- Resolver --> J
  K -- Humano --> L[Derivación]
  K -- Checkout --> M[Gateway]
  M --> N{Webhook auténtico + conciliación}
  N -- Pendiente / fallido --> O[No entregar; informar estado]
  N -- Confirmado --> P[Entregar producto y registrar orden]
  P --> Q[Postventa y métricas]
  Q --> B
```

### Contratos entre etapas

Cada artefacto incluye `projectId`, `productId`, `version`, `ownerAgent`, `status`, `createdAt`, `evidence[]`, `approvalId` si aplica. Estados: `draft → review → approved → scheduled → published`; publicación nunca se infiere de `approved`. Para ventas: `lead → qualified → checkout_created → payment_pending → paid_verified → fulfilled`, con estados alternativos `abandoned`, `payment_failed`, `refunded`, `disputed`. Solo `paid_verified` habilita fulfillment.

## 4. Módulo Fábrica de Productos Digitales

Pipeline:
1. Recibir brief, audiencia, problema, transformación prometida y evidencia disponible.
2. Investigar fuentes; mantener bibliografía y trazabilidad de afirmaciones.
3. Proponer formato: ebook técnico, kit, templates, mini-curso o masterclass.
4. Generar programa, módulos, guiones, ejercicios, recursos descargables y evaluación.
5. Ejecutar control de originalidad, consistencia, derechos, legibilidad y accesibilidad.
6. Construir landing responsive con propuesta de valor, beneficios concretos, contenido, autoría real, preguntas frecuentes, precio y CTA.
7. Empaquetar versión revisada, assets, inventario y checklist de publicación.

### Estructura mínima del producto

- `product-brief.md`: público, problema, alcance, exclusiones, evidencia y promesa responsable.
- `curriculum.md`: objetivos medibles, módulos, lecciones y duración estimada.
- `content/`: capítulos, guiones, ejercicios y respuestas.
- `resources/`: plantillas y archivos editables.
- `sources.bib` o `references.md`: fuentes y fecha de consulta.
- `qa-report.md`: revisión factual, originalidad, derechos, accesibilidad y pendientes.
- `landing/`: copy, diseño y metadatos.
- `release-manifest.json`: archivos, versiones, hashes y estado de aprobación.

### Copy de landing: PAS / AIDA

PAS: problema específico y reconocible → consecuencias sin exagerar → solución concreta con alcance y límites. AIDA: atención con un hook veraz → interés mediante contexto → deseo con beneficios demostrables → acción clara. No usar garantías de ingresos, salud o resultados sin evidencia suficiente ni presión artificial.

## 5. Marketing multimodal y actores virtuales

El agente Comercial entrega prompts y guiones para proveedores visuales configurables; no presupone que un generador esté conectado.

### Ficha de actor virtual

Identidad ficticia consistente, nombre inventado, rango de edad adulta, rasgos visuales no basados en una persona real, vestuario, voz autorizada/sintética, tono, acento, gestualidad, escenarios, límites de representación y disclosure. Mantener una hoja de continuidad para rostro, vestuario, iluminación y voz. Nunca presentar al actor como comprador real, experto acreditado o usuario que vivió una experiencia real.

### Prompt maestro de imagen fotorrealista

"Crear una pieza publicitaria fotorrealista para [marca/producto], formato [9:16/4:5/1:1]. Protagonista: actor virtual ficticio adulto [descripción consistente], claramente personaje generado por IA cuando corresponda. Escena [contexto], acción [acción], producto [representación fiel al material de referencia], iluminación [estilo], cámara [plano/lente/movimiento], composición con espacio para subtítulos, estética [dirección de arte], tono [tono]. Mantener continuidad facial y de vestuario. No añadir logos, textos, certificaciones, testimonios, resultados ni características no proporcionados. Evitar manos deformes, texto ilegible, marcas ajenas y afirmaciones engañosas."

### Prompt maestro de video vertical

"Video vertical 9:16, [duración] segundos, con actor virtual ficticio adulto consistente. 0–2 s: hook visual y verbal verificable. 2–6 s: problema concreto. 6–[n] s: demostración fiel del producto usando solo funciones documentadas. Cierre: beneficio realista y CTA [CTA]. Planos [lista], ritmo [ritmo], subtítulos grandes en español rioplatense/neutro según mercado, audio autorizado, sin logos falsos ni claims no demostrados. Incluir disclosure de personaje IA y aviso publicitario donde corresponda."

### Guion de pieza corta

- Hook: una pregunta, contraste o error común comprobable.
- Contexto: para quién es y qué problema aborda.
- Demostración: mostrar una función/fragmento real.
- Prueba: muestra del contenido, fuente o evidencia disponible; nunca fabricar testimonios.
- CTA: acción única y medible.
- Variantes: 3 hooks × 2 enfoques × 2 CTA; test A/B con hipótesis y métrica, no con promesas de viralidad.

## 6. Embudo y conversación omnicanal

Canales previstos: landing web, email y APIs oficiales de Instagram/WhatsApp u otros canales habilitados. Cada canal debe respetar permisos, ventanas de mensajería, plantillas aprobadas, opt-in, opt-out y límites de frecuencia. No automatizar scraping, comentarios masivos ni mensajes no solicitados.

### Embudo

Tráfico orgánico/anuncios aprobados → landing específica → formulario mínimo con consentimiento → lead con fuente/campaña → secuencia de nutrición permitida → calificación → checkout → webhook verificado → fulfillment → postventa. UTM y eventos deben evitar datos sensibles en URLs.

### Árbol de conversación

```mermaid
flowchart TD
  A[Comentario INFO / clic CTA] --> B[Respuesta pública breve]
  B --> C[DM permitido + disclosure]
  C --> D{Consentimiento y necesidad}
  D -- No --> E[Detener mensajes / registrar opt-out]
  D -- Sí --> F[Preguntar objetivo]
  F --> G{Segmento}
  G -- Principiante --> H[Enviar muestra y guía]
  G -- Avanzado --> I[Enviar temario y requisitos]
  G -- No encaja --> J[Derivar / cerrar con respeto]
  H --> K[Resolver objeción]
  I --> K
  K --> L{Quiere comprar}
  L -- No --> M[Una nutrición permitida; respetar frecuencia]
  L -- Sí --> N[Crear checkout]
  N --> O[Esperar confirmación del gateway]
  O --> P{Pago verificado}
  P -- No --> Q[Estado pendiente; no entregar]
  P -- Sí --> R[Entregar acceso y recibo]
```

### Mensajes base

**Comentario público:** "¡Gracias por tu interés! Te compartimos la información por mensaje si tenés habilitados los mensajes. También podés acceder desde el enlace del perfil."

**Primer DM:** "¡Hola! Soy el asistente virtual de [marca]. Puedo enviarte el temario, una muestra y el precio de [producto]. ¿Querés recibir esa información?"

**Calificación:** "¿Qué querés resolver primero: [opción A], [opción B] o [opción C]?"

**Objeción precio:** "Entiendo. Te detallo qué incluye, para quién está pensado y qué recursos recibís para que evalúes si te sirve. No hay compromiso."

**Objeción confianza:** "Podés revisar esta muestra, el programa, las fuentes y las condiciones de compra antes de decidir."

**Checkout:** "Si decidís avanzar, este es el enlace seguro de pago: [checkout_url]. El acceso se habilita cuando el proveedor confirma el pago."

**Abandono:** como máximo una secuencia breve dentro del permiso y ventana del canal; ofrecer ayuda, no presionar. Incluir salida clara: "Si no querés recibir más mensajes, respondé BAJA."

**Derivación:** "Te paso con una persona del equipo para revisar este caso."

Las palabras clave INFO, TEMARIO y PRECIO solo disparan una respuesta si la plataforma y el usuario habilitaron legítimamente esa interacción.

## 7. Gateway, pagos y entrega

- Mercado Pago: checkout creado en backend; guardar identificador de orden/preferencia y estado pendiente. Verificar firma/autenticidad del webhook según documentación oficial, consultar el pago al proveedor y validar importe, moneda, referencia, estado y orden antes de contabilizar.
- Airtm: mantener como canal planificado de recepción USD hasta verificar contrato/API oficial, mecanismo de autenticación, eventos y conciliación. No fabricar endpoint ni marcar pago como recibido por un mensaje no autenticado.
- Ledger append-only con idempotencia por proveedor + referencia; registrar eventos repetidos sin duplicar créditos.
- Reembolsos, disputas, contracargos y conciliación tienen estados explícitos.
- Fulfillment idempotente solo después de `paid_verified`; acceso revocable ante reembolso según términos.
- Secretos en vault/variables seguras, nunca en repositorio ni frontend.

## 8. Métricas y optimización

Medir por producto/canal/campaña: impresiones, retención 3s, finalización de video, CTR, visitas landing, opt-in, CPL, tasa de calificación, inicio checkout, conversión, CAC, ingreso neto, reembolsos, chargebacks, tiempo a primera respuesta y satisfacción. No declarar "viral" ni "alta conversión" sin datos. Experimentos con hipótesis, muestra, periodo y criterio de parada.

## 9. Interfaces de Agenmotor

Tareas propuestas: `research_market`, `draft_product_brief`, `build_digital_product`, `quality_review_product`, `generate_landing_copy`, `generate_campaign_assets`, `draft_short_video_script`, `design_conversation_flow`, `qualify_lead`, `create_checkout`, `verify_payment_event`, `fulfill_order`, `report_funnel_metrics`.

Cada herramienta debe declarar: schema validado, agente propietario, permisos mínimos, scope (`local_analysis`, `local_read`, `local_write`, `external`, `financial`), idempotencia, timeout, retry policy, audit event y evidencia de salida. `external` y `financial` requieren aprobación explícita; el proveedor de pago puede enviar webhooks autenticados como evento técnico, pero eso no autoriza al agente a iniciar transferencias o gastos.

## 10. Criterios de aceptación antes de producción

- Producto completo con manifiesto, fuentes, QA y revisión humana.
- Landing responsive y accesible, claims trazables y checkout en sandbox.
- Prompts/guiones con disclosure de actor virtual y assets revisados.
- Flujos de conversación con consentimiento, opt-out, límites y handoff.
- Webhooks probados con firma inválida, replay, duplicados, importe/moneda incorrectos y eventos fuera de orden.
- Fulfillment solo para pago verificado; reembolso y disputa probados.
- Pruebas E2E, logs sin secretos, monitoreo y rollback.
- Aprobación humana para publicar, activar anuncios, enviar campañas o habilitar pagos reales.

## 11. Estado de implementación

Este documento define el diseño funcional y los contratos objetivo. El runtime actual ya tiene Terry/Agenmotor, puente local de aprobación, gateway con capacidades condicionadas y base multimodal por adaptadores. No se debe inferir que existen generadores visuales/audio conectados, APIs de mensajería configuradas, landing desplegada, campañas publicadas, checkout live o Airtm operativo. Cada integración debe pasar por implementación, pruebas y verificación de proveedor antes de cambiar su estado a disponible.
