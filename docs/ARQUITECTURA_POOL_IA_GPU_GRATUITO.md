# Arquitectura propuesta: Pool gratuito de IAs y GPU para Terrackia

Estado: diseño inicial; no habilita proveedores remotos ni ejecuta cargas de GPU.

## Objetivo

Reducir la dependencia de la RAM/GPU de la PC sin introducir gastos, suscripciones, pagos automáticos ni pérdida de control humano. Agenmotor coordina el trabajo; Qwen local sigue siendo el constructor principal y el primer respaldo.

## Arquitectura

1. **Qwen local (prioridad 1):** endpoint llama.cpp actual. Se conserva el modo local-only y su política fail-closed.
2. **Pool de modelos (IA):** adaptadores OpenAI-compatible para proveedores externos que tengan cuota gratuita vigente. Se usan para tareas delegables (revisión, análisis, tests, documentación); Qwen integra los resultados.
3. **Pool de workers GPU (nube):** workers efímeros registrados por capacidad (VRAM, RAM, modelo compatible, región, límites y expiración). Agenmotor envía una tarea acotada y recibe resultado/telemetría; no se presume memoria GPU físicamente unificada.
4. **Pool distribuido de inferencia:** evaluación separada de proyectos como Exo/P2P o particionado de capas. Solo se habilitará si se demuestra compatibilidad, estabilidad, ancho de banda suficiente y costo cero.
5. **JARVIS / aprobación humana:** autoriza cambios sensibles. Los workers no reciben permisos de escritura directa sobre el repositorio ni credenciales de producción.

## Distinción técnica obligatoria

- **Balanceo de trabajos:** varias máquinas ejecutan tareas/modelos independientes. Es la primera etapa y es viable con servicios separados.
- **Inferencia particionada:** un único modelo reparte capas/tensores entre varias GPU. No equivale a sumar VRAM de máquinas arbitrarias; necesita runtime, red y topología compatibles.
- **Pool de APIs:** alterna modelos/proveedores por cuota, disponibilidad, capacidad de herramientas y límites. No comparte GPU ni memoria.

## Restricciones de costo y privacidad

- Presupuesto máximo: USD 0. No añadir métodos de pago, suscripciones, créditos pagos ni endpoints de pago.
- No ejecutar workflows de nube hasta revisar el presupuesto/límite de gasto de GitHub. En repositorios privados, Actions usa la cuota incluida y el excedente puede facturarse; runners estándar no son GPU.
- GitHub Actions sirve para CI, lint, tests y empaquetado, no como servidor persistente ni como pool de GPU.
- No cambiar la visibilidad del repositorio privado para obtener minutos gratuitos.
- No subir pesos de modelos grandes, tokens, claves, archivos .env, datos privados ni datos personales al repositorio.
- Los proveedores gratuitos pueden tener cuotas, colas, suspensión, retención de datos y cambios de condiciones. Deben verificarse antes de habilitarlos.

## Fases

### Fase 0 — inventario y protección
- Mantener intacta la rama principal.
- Trabajar en una rama feature separada.
- Inspeccionar proveedor local, router, límites, autorización y workflows actuales.
- Confirmar que las pruebas no realizan llamadas externas ni acciones financieras.

### Fase 1 — pool IA por adaptadores
- Contrato común de proveedor: modelo, capacidades, límite, cuota, timeout, health-check y política de datos.
- Orden de fallback explícito y configurable; proveedores remotos desactivados por defecto.
- Qwen local conserva prioridad y no se reemplaza silenciosamente.
- Manejar 429, 5xx, timeout y cuota agotada con backoff; no repetir indefinidamente.

### Fase 2 — pool GPU efímero
- Worker con registro/heartbeat, lease de corta duración, límites de concurrencia y apagado automático.
- Solo aceptar tareas autorizadas y datos mínimos; nunca exponer shell ni acceso general al repo.
- Verificar VRAM real, modelo cargado, endpoint, rendimiento y disponibilidad antes de asignar.
- Rechazar cualquier worker que requiera tarjeta, prueba paga, crédito pago o compromiso de gasto.

### Fase 3 — inferencia distribuida
- Prototipo aislado con modelos pequeños primero.
- Medir latencia, ancho de banda, VRAM por nodo, tolerancia a desconexiones y coste real.
- No afirmar que se combinó memoria GPU hasta que una prueba reproduzca una inferencia completa usando varias GPU.

## Criterios de aceptación

- El modo Qwen local-only sigue funcionando sin internet.
- Los proveedores remotos están desactivados por defecto y requieren opt-in explícito.
- Cero rutas de pago, top-up, transferencia o facturación automática.
- Toda tarea tiene ID, proveedor, modelo, límites, timeout, estado y auditoría.
- Ningún worker remoto puede escribir directamente en main ni fusionar PRs.
- Los cambios se validan en rama separada con typecheck, tests y revisión antes de PR.

## Recursos a evaluar (sin instalar ni confiar automáticamente)

- Exo: inferencia distribuida entre dispositivos; evaluar topología y requisitos reales.
- P2P / Petals / proyectos de particionado: evaluar disponibilidad de nodos, latencia, privacidad y mantenimiento.
- LiteLLM: posible router de APIs; comprobar licencia, dependencias y compatibilidad.
- GitHub Actions: CI solamente; revisar límites del plan antes de ejecutar.
- Colab/Kaggle/Hugging Face: posibles entornos temporales sujetos a cuotas y términos; no asumir GPU garantizada ni servicio persistente.

## Referencias oficiales de GitHub

- https://docs.github.com/en/actions/concepts/billing-and-usage
- https://docs.github.com/en/billing/concepts/product-billing/github-actions
- https://github.com/pricing

Nota: esta documentación es un plan técnico. No indica que el pool esté implementado, que haya GPU disponible ni que un proveedor haya sido habilitado.
