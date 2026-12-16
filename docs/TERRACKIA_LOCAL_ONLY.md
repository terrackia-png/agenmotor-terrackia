# Qué significa `TERRACKIA_LOCAL_ONLY=true` (E3, tarea 6)

Significado vigente desde el 15/12/2026. Reemplaza las propuestas de `docs/ZERO_SPEND_QWEN_AND_CLOSEOUT.md` y `docs/QWEN_ROLES_AND_APPROVAL_BOUNDARY.md` §1. El constructor remoto que esas propuestas contemplaban se descartó el 12/12/2026.

`TERRACKIA_LOCAL_ONLY=true` (o el alias heredado `AGENMOTOR_LOCAL_ONLY`) significa tres cosas:

1. **Agenmotor solo escucha en loopback.** La API del asistente se ata a `127.0.0.1` aunque `ASSISTANT_API_HOST` diga otra cosa (`resolveAssistantApiHost`, `src/runtime/local-mode.ts`). brain-local también va solo en `127.0.0.1` (AGENTS.md).
2. **Ningún secreto sale de la máquina.** Cada credencial se manda solo al destino que la emitió:
   - la clave de brain-kaggle (`TERRY_BRAIN_REMOTE_API_KEY`), solo a su host de la lista cerrada;
   - el token del conector del relay (`TERRY_AGENT_CONNECTOR_TOKEN`), solo a su Worker;
   - los tokens locales (`ASSISTANT_API_TOKEN`, tokens de aprobación) no cruzan el relay (`stripApprovalTokens`, `src/terry/worker-connector.ts`);
   - las claves de API pagas no se leen y, si están configuradas, el runtime no arranca (E3.5).
3. **La inferencia remota va solo a una lista cerrada de destinos HTTPS.** La lista es `REMOTE_BRAIN_ALLOWED_HOSTS` en `src/inference/brain-config.ts`:
   - vive en el código: ninguna variable de entorno ni archivo de configuración la amplía, y cambiarla exige un commit revisado;
   - admite hosts exactos o comodines de un nivel (`*.ejemplo.org`);
   - **está vacía**: la responsable todavía no decidió qué host usa la sesión de prueba de Kaggle, así que brain-kaggle no puede arrancar;
   - además del control de la lista, la URL tiene que ser HTTPS pública (E3.4).

Con `TERRACKIA_LOCAL_ONLY=true` también siguen vigentes las conductas anteriores: herramientas de Conway ocultas y tareas derivadas en `awaiting_approval` en modo supervisado (`src/agent/action-policy.ts`).

## Estado

| Componente | Estado | Evidencia |
|---|---|---|
| Escucha solo en loopback | probado | `local-mode.test.ts` y `tool-authorization.test.ts` (`resolveAssistantApiHost`). |
| Lista cerrada de destinos | probado | `brain-config.test.ts`, bloque "closed list". |
| Secretos solo hacia su destino | implementado | Controles por componente, citados arriba. No hay una prueba de red de extremo a extremo. |
