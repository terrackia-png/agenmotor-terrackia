# AutoML: variables de entrada y datos de entrenamiento (E5.2)

Estado: **documentado** a partir del código del repo. Todo lo que sigue sale solo de `src/integrations/automl-client.ts`, de la herramienta `automl_predict` (`src/agent/tools.ts`) y de su política (`src/agent/action-policy.ts`). Cuando el código no lo dice, figura como "no documentado en el repo". Nada de esto se verificó contra el servicio real: el servicio AutoML (LightGBM) todavía no está ubicado (E5.1, BLOQUEADO).

## Qué es y cómo se usa

- Es un modelo de predicción. Según la descripción de `automl_predict`, es un "modelo AutoML LightGBM" que recibe "12 variables numéricas" y "solo genera predicciones; no ejecuta acciones financieras ni modifica datos".
- En la arquitectura, TERRY no lo consulta directamente: pide la predicción como tarea a Agenmotor, un worker usa el cliente y el resultado vuelve a TERRY (ver `AGENTS.md`). Ese circuito no se probó.
- La herramienta `automl_predict` tiene `riskLevel: "safe"`, categoría `memory` y clase de acción `interna_autonoma` (no requiere aprobación humana).

## Conexión

| Dato | Valor en el código |
|---|---|
| URL base | variable de entorno `AUTOML_API_URL`; si no está, `http://127.0.0.1:8765` |
| Timeout por pedido | 10000 ms por defecto (segundo argumento del constructor) |
| Autenticación | ninguna en el cliente |
| Cómo se inicia el servicio | no documentado en el repo (E5.1) |

## Contrato HTTP que espera el cliente

| Pedido | Respuesta esperada |
|---|---|
| `GET /health` | `{ "status": string, "model_loaded": boolean }` |
| `GET /schema` | `{ "required_features": string[], "feature_count": number }` |
| `POST /predict` con `Content-Type: application/json` y cuerpo `{ "data": { <variable>: <número>, ... } }` | JSON; el cliente la trata como `unknown`. La forma de la predicción (valor, clase, probabilidades) no está documentada en el repo. |

`predict()` siempre consulta `/schema` primero y valida la entrada contra `required_features` antes de llamar a `/predict`.

## Las 12 variables de entrada

La herramienta `automl_predict` declara exactamente estas 12 variables, todas obligatorias, de tipo `number`, sin propiedades adicionales:

| # | Nombre | Tipo | Significado | Unidad / rango |
|---|---|---|---|---|
| 1 | `feature_0` | number | no documentado en el repo | no documentado en el repo |
| 2 | `feature_1` | number | no documentado en el repo | no documentado en el repo |
| 3 | `feature_2` | number | no documentado en el repo | no documentado en el repo |
| 4 | `feature_3` | number | no documentado en el repo | no documentado en el repo |
| 5 | `feature_4` | number | no documentado en el repo | no documentado en el repo |
| 6 | `feature_5` | number | no documentado en el repo | no documentado en el repo |
| 7 | `feature_6` | number | no documentado en el repo | no documentado en el repo |
| 8 | `feature_7` | number | no documentado en el repo | no documentado en el repo |
| 9 | `feature_8` | number | no documentado en el repo | no documentado en el repo |
| 10 | `feature_9` | number | no documentado en el repo | no documentado en el repo |
| 11 | `feature_10` | number | no documentado en el repo | no documentado en el repo |
| 12 | `feature_11` | number | no documentado en el repo | no documentado en el repo |

Observaciones:

- Los nombres `feature_0` a `feature_11` son genéricos. El cliente no los tiene fijos: toma la lista real de `/schema` (`required_features`). Si el servicio real usa otros nombres, la herramienta `automl_predict` (que sí los fija) y el servicio no coincidirían. Hay que confirmarlo en E5.1/E5.4.
- El orden de las columnas que espera el modelo no está documentado en el repo; el cliente envía un objeto con nombres, no un vector.

## Validación de entradas (cliente)

Antes de enviar nada a `/predict`, el cliente rechaza:

- `data` que no sea un objeto (null, arreglo, texto): "AutoML requiere un objeto data válido."
- variables que falten o sobren respecto de `required_features` (se cuentan solo las propiedades propias del objeto): "Variables incorrectas. Faltan: ... Extras: ..."
- valores no numéricos, `NaN` o infinitos: "Valor numérico inválido: <variable>"
- un `/schema` mal formado (sin `required_features`, con nombres que no son texto o con `feature_count` distinto del largo de la lista): "AutoML esquema mal formado".

Errores de transporte: "AutoML HTTP <código>: <cuerpo, recortado a 500 caracteres>", "AutoML timeout: <ruta> sin respuesta en <n> ms", "AutoML no disponible en <ruta>: ..." y "AutoML respuesta mal formada en <ruta>: no es JSON válido". Cubiertos por `src/__tests__/automl-client.test.ts` con un servicio simulado en 127.0.0.1.

## Datos de entrenamiento

| Dato | Estado |
|---|---|
| Origen del conjunto de datos | no documentado en el repo |
| Ubicación del archivo de datos | no documentado en el repo |
| Cantidad de filas y período | no documentado en el repo |
| Variable objetivo (qué se predice) | no documentado en el repo |
| Tipo de tarea (regresión o clasificación) | no documentado en el repo |
| Preprocesamiento de las 12 variables | no documentado en el repo |
| Métrica y resultado de validación | no documentado en el repo |
| Archivo del modelo entrenado y su versión | no documentado en el repo |
| Fecha del último entrenamiento | no documentado en el repo |

El repo no contiene datos, scripts de entrenamiento ni el modelo. Lo único que dice sobre el modelo es que es LightGBM (descripción de `automl_predict`) y que `/health` informa si está cargado (`model_loaded`).

## Pendiente (E5.1 y E5.4, BLOQUEADO)

Para completar esta tabla hace falta ubicar el servicio AutoML (LightGBM): su carpeta, cómo se inicia, el modelo entrenado y los datos con los que se entrenó. Con eso se confirma la respuesta real de `/schema` y de `/predict` y se corre la prueba E-17.
