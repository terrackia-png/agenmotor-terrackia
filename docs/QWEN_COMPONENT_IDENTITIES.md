# Identidad de los componentes Qwen de Terrackia

**Estado:** contrato de nomenclatura para documentación e interfaz.  
**Objetivo:** impedir que el servicio independiente de construcción se confunda con el motor de inferencia conectado a Agenmotor/TERRY.

## 1. Qwen Constructor

Servicio independiente de ingeniería que produce cambios para Terrackia: analiza tareas del repositorio, modifica código y configuración, ejecuta pruebas y deja commits revisables.

- Entorno de ejecución previsto: Kaggle.
- Servidor de inferencia: llama.cpp.
- Modelo: Qwen3-30B-A3B Q4_K_M.
- Repositorio autorizado: `terrackia-png/agenmotor-terrackia`.
- Identificador visible: **Qwen Constructor**.
- No es TERRY ni un agente interno de la fábrica.
- Su disponibilidad se informa por separado de la disponibilidad del motor conectado a Agenmotor.

## 2. Qwen Motor

Es el endpoint/modelo de inferencia que Agenmotor utiliza para responder las llamadas del agente principal, workers y orquestador.

- Configuración de conexión: `QWEN_BASE_URL`, `QWEN_API_KEY` y el identificador de modelo configurado.
- Identificador visible: **Qwen Motor**.
- Estado válido: conectado, desconectado, error o no configurado; el estado debe derivarse de una comprobación real del endpoint, no de una etiqueta manual.
- El estado del Motor no representa el estado del Constructor.

## 3. TERRY y Agenmotor

- **TERRY** es la interfaz/orquestación conversacional.
- **Agenmotor** ejecuta el ciclo de agente, herramientas, workers y orquestación.
- Agenmotor puede utilizar Qwen Motor como proveedor de inferencia.
- TERRY no debe presentarse como si fuera el modelo ni como si fuera Qwen Constructor.

## 4. Contrato de interfaz

La etiqueta genérica **«Qwen»** no debe utilizarse para representar simultáneamente Constructor y Motor.

En la barra superior de la fábrica, el indicador existente debe llamarse **«Qwen Motor»**. Ejemplos de texto:

- `Qwen Motor · Conectado`
- `Qwen Motor · Desconectado`
- `Qwen Motor · Error`
- `Qwen Motor · No configurado`

La pantalla de documentación/operación del constructor debe mostrar **«Qwen Constructor»** y su propio estado de servicio. No reutilizar el estado del Motor para el Constructor, ni viceversa.

Cada estado debe incluir una señal temporal o resultado de la última comprobación. No mostrar «Activo» solo porque exista una configuración o un registro de agente.

## 5. Reglas de seguridad y evidencia

1. No afirmar que el Constructor está ejecutándose porque Qwen Motor esté conectado.
2. No afirmar que los workers o el orquestador usan Qwen por el mero hecho de que el Motor figure conectado.
3. La integración se acredita con llamadas reales y trazas que identifiquen consumidor, proveedor/modelo, resultado y timestamp; nunca registrar claves ni URLs privadas de túneles.
4. El Constructor puede preparar commits y ejecutar pruebas dentro del repositorio autorizado.
5. Despliegues, publicaciones, gastos, cambios destructivos y acciones financieras siguen requiriendo aprobación humana explícita.
6. Kaggle puede interrumpir sesiones: la persistencia del modelo/binarios no equivale a disponibilidad continua del proceso servidor.

## 6. Criterio de aceptación

La ambigüedad queda corregida cuando:
- La UI usa «Qwen Motor» para la conexión de inferencia de Agenmotor.
- El Constructor tiene una identidad y estado separados.
- Ningún estado se copia o infiere del otro.
- La documentación y los logs mantienen estos nombres de forma consistente.
