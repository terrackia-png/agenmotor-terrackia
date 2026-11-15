# Hoja de ruta: integración y optimización del constructor Qwen

Estado: plan técnico preparado sobre la rama de integración Qwen. No representa funciones ya implementadas ni pruebas aprobadas.

## Estado verificado al 15-11-2026

- El constructor Qwen está cableado en `src/index.ts` detrás de `TERRACKIA_LOCAL_ONLY=true` y `TERRACKIA_QWEN_BUILDER_ENABLED=true`.
- El servicio procesa tareas desde `task_graph` mediante `SqliteBuilderQueue`; filtra `execution_scope='local_write'`, respeta `dependencies` y persiste `qwen_builder_checkpoints`.
- El executor dispone de herramientas acotadas `read_file`, `write_file`, `exec` y `request_approval`. Las escrituras requieren lectura posterior exacta y verificación local.
- La prueba E2E local de Windows informada por la usuaria terminó PASS: archivo real creado, lectura de retorno coincidente, comando de verificación correcto, cero errores de herramientas y tarea/checkpoint completed.
- La corrección de inspección de archivos Windows está en la PR #16. La ejecución de CI asociada al commit 8ebab9a terminó con seis trabajos en failure. El conector no expuso los logs ni los pasos fallidos; no se presume una causa.
- Por esa razón, PR #16 no debe fusionarse hasta obtener diagnóstico, corrección y CI verde. No se debe forzar el merge ni saltar auditorías.

## Fase 1 — Desbloquear CI y consolidar la corrección Windows

1. Recuperar logs completos de los seis jobs: build/test Node 20, Node 22, Node 24, Windows/SQLite Node 24, auditoría de seguridad y build de las dos interfaces.
2. Clasificar cada fallo como dependencia/lockfile, typecheck, test, runtime nativo, auditoría o build frontend. No modificar código por conjetura.
3. Corregir cada causa en commits pequeños y añadir una regresión para el fallo reproducible.
4. Reejecutar CI completa. Criterio de salida: todos los jobs requeridos en success, diff de PR #16 limitado a la compatibilidad Windows y sin cambios de permisos.
5. Fusionar PR #16 únicamente después de CI verde; no enviar esta rama de integración a `main` de forma masiva.

## Fase 2 — Cerrar el contrato de ejecución del constructor

1. Añadir pruebas de contrato para las respuestas de llama.cpp: tool calls, argumentos JSON inválidos, respuestas sin tool call, JSON final malformado, timeout, error HTTP y modelo/endpoint incorrectos.
2. Exigir evidencia estructurada de cada escritura: ruta normalizada, bytes escritos, lectura exacta y comando de verificación permitido. Un texto del modelo por sí solo nunca prueba éxito.
3. Cubrir límites de workspace y symlink en Windows y POSIX; bloquear rutas sensibles, traversal, comandos no allowlisted y archivos protegidos.
4. Verificar que el executor utiliza exclusivamente Qwen loopback en modo local-only, sin fallback cloud ni llamadas remotas.
5. Mantener el límite de iteraciones y turnos de herramientas; añadir cancelación comprobable y errores recuperables sin dejar tareas falsamente completed.

## Fase 3 — Integrar constructor, workers y orquestador sin doble ejecución

1. Documentar y probar la propiedad de cada cola: el constructor Qwen reclama únicamente `local_write`; el orquestador/worker pool no debe reclamar simultáneamente la misma tarea.
2. Probar dependencias con `task_graph.dependencies`: una tarea no se reclama hasta que todas sus dependencias estén completed; dependencias inexistentes o fallidas bloquean la ejecución.
3. Verificar arranque, polling, recuperación tras cierre inesperado y apagado ordenado antes de cerrar SQLite.
4. Confirmar que workspace y variables de entorno se fijan antes de importar módulos que resuelven `WORKSPACE_ROOT`.
5. Probar que Terry continúa siendo asesor/puente y responsable del flujo de aprobación; Qwen continúa siendo el constructor. Ninguno puede autoaprobar acciones sensibles.
6. La reanudación de tareas bloqueadas debe exigir una aprobación humana válida, ligada a tarea/acción y de un solo uso. Hasta que el ciclo aprobar/rechazar/reanudar tenga prueba completa, la acción sensible permanece bloqueada.

## Fase 4 — Pruebas de aceptación de extremo a extremo

- E2E A: Qwen recibe una tarea local, crea un artefacto, lo relee exactamente y pasa una verificación independiente.
- E2E B: dos tareas dependientes; la segunda no comienza antes de completar la primera.
- E2E C: detener/reiniciar el proceso; checkpoint recuperado sin duplicar escrituras ni completar tareas interrumpidas.
- E2E D: solicitud sensible; queda blocked/awaiting_approval, no ejecuta la acción y solo continúa después de aprobación explícita.
- E2E E: intento de path traversal, symlink escape, archivo sensible y comando fuera de allowlist; todos rechazados.
- E2E F: ejecución paralela de worker/orquestador/constructor; ninguna tarea es reclamada dos veces.
- Ejecutar en CI Linux y Windows; repetir E2E real con Qwen local en el PC, porque GitHub Actions no puede alcanzar `127.0.0.1:8080` de la máquina de la usuaria.

## Fase 5 — Optimización después de la corrección y aceptación

- Medir latencia, tokens, tool turns, iteraciones, tasa de éxito, reintentos y tiempo por tarea antes de optimizar.
- Añadir backoff acotado para fallos transitorios del endpoint local, sin fallback de proveedor.
- Evitar releer contexto grande en cada turno; usar checkpoints compactos y referencias de archivos verificadas.
- Ajustar límites de contexto/salida a la memoria y velocidad real de la máquina, manteniendo límites configurables y conservadores.
- Mejorar logs estructurados y reporte corto por tarea, con IDs, evidencia, errores y estado real.
- No introducir dependencias, infraestructura, GPU/cloud de pago ni servicios externos sin aprobación expresa.

## Preservación de TERRACKIA

- Mantener intacta la interfaz existente derivada de Base44; los cambios del constructor se validan primero en backend y en una rama separada.
- No eliminar módulos, datos, estilos ni flujos de la interfaz para simplificar la integración.
- Mantener Zero-Spend, ejecución local, aprobación humana, y bloqueos de pagos, publicaciones, cuentas y movimientos externos.
- No declarar que todos los agentes están integrados hasta que las pruebas de aceptación anteriores lo demuestren.

## Próxima intervención local requerida

No se necesita ejecutar comandos ahora. Solo solicitar una validación en Windows cuando haya un commit remoto con CI verde y una prueba concreta nueva que no pueda ejecutarse desde GitHub Actions. La solicitud incluirá un único comando breve y el resultado esperado.


## Implementación remota añadida en esta rama

- CI: retirado Node 20 (EOL en 2026), matriz requerida Node 22/24 con `fail-fast: false`, pnpm configurado antes de setup-node y caché pnpm habilitada. El job Windows valida Node 24, typecheck, SQLite lifecycle y el contrato de propiedad Qwen.
- Exclusión de doble ejecución: cuando `TERRACKIA_QWEN_BUILDER_ENABLED=true`, el orquestador excluye `local_write` de las tareas que asigna. El `LocalWorkerPool.spawn` también rechaza explícitamente una tarea `local_write` que pertenece al constructor Qwen.
- Separación de roles: Qwen conserva la cola y herramientas de construcción; los workers no pueden ejecutar esas tareas. TERRY no se convierte en constructor ni se altera su rol de asesor/puente.
- Ciclo del grafo: el queue de Qwen reutiliza las transiciones canónicas del task graph para completar/fallar tareas, desbloquear dependientes y actualizar el estado de la meta.
- Pruebas añadidas: propiedad exclusiva de `local_write`, rechazo de dispatch directo al worker, desbloqueo de dependencias, y actualización de goal al completar/fallar.
- Estado de validación: los cambios están subidos a la rama, pero el conector todavía no devuelve un resultado de CI para el último commit. Typecheck/build/tests de estos commits nuevos siguen pendientes de ejecución real; no se afirma PASS hasta disponer de ese resultado.
