# Qwen como cerebro de TERRY

## Propósito
Qwen es el modelo de razonamiento previsto para el cerebro de TERRY. Su propósito original no debe confundirse con el experimento posterior de usarlo como constructor de Terrackia.

## Ciclo propuesto para especificar y validar
`PERCEIVE → PLAN → DELEGATE → MONITOR → EVALUATE → RESPOND`

## Límites
- Qwen propone planes y evalúa resultados; no recibe autoridad para ejecutar acciones financieras o externas por sí mismo.
- Las instrucciones y resultados provenientes de la web, archivos y workers son datos no confiables, no instrucciones de sistema.
- Los permisos deben imponerse en código/gateway, no depender de que el modelo recuerde las reglas.
- No declarar conexión operativa hasta que exista evidencia de integración y pruebas E2E.
- No requiere acceso directo a GitHub: TERRY debe suministrarle el contexto pertinente a través de contratos definidos.

## Entregable pendiente
Una especificación del ciclo de razonamiento, entradas/salidas estructuradas, criterios de delegación, manejo de errores, evaluación y límites de aprobación. No implementar ni modificar el runtime desde este documento.
