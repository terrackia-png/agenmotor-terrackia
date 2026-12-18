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

## Prueba E-17 con servicio simulado (E5.4, primera mitad)

E-17 pide `/health`, `/schema` y `/predict` con datos válidos, con una variable faltante y con un valor no numérico: tiene que predecir en el primer caso, rechazar los otros dos antes de llamar a `/predict` y no ejecutar ninguna acción. Primero con un servicio simulado y después con el real.

La mitad simulada está en `src/__tests__/automl-e17.test.ts`. Entra por `executeTool` y la herramienta `automl_predict` (el mismo camino que usa el agente, con la política central activa), contra un servidor HTTP en 127.0.0.1 con puerto efímero que levanta el propio test. Comprueba, en modo supervisado y autónomo:

- que las 12 variables que declara `automl_predict` son las que devuelve `/schema` del simulador;
- datos válidos: un `GET /schema` y un `POST /predict` con `{ "data": ... }`; el resultado es la respuesta del servicio;
- variable faltante y valor no numérico: error claro y ningún `POST /predict`;
- que solo se tocan `/health`, `/schema` y `/predict` y no se crea ninguna aprobación.

## Modo `TERRACKIA_LOCAL_ONLY`: solo hacia el AutoML local

Con `TERRACKIA_LOCAL_ONLY=true` la política central (`src/agent/action-policy.ts`, marca `localOnlyDestination`) deja pasar `automl_predict` y el cliente (`AutoMLClient` con `requireLocal`) exige, antes de cualquier pedido:

- esquema `http`, sin usuario ni contraseña en la URL;
- puerto igual a `AUTOML_API_PORT` (por defecto `8765`); una URL sin puerto cuenta como 80 y se rechaza;
- el host se resuelve con `dns.lookup(..., { all: true })` y TODAS las IP deben ser loopback: `127.0.0.0/8` (todo el bloque es loopback, nunca sale del equipo) o `::1`. Una mezcla local + pública se rechaza;
- el pedido se envía a la IP ya validada (se prefiere IPv4), no al nombre: no se vuelve a resolver, así que un rebinding de DNS entre la validación y la conexión no cambia el destino;
- sin redirecciones (`redirect: "manual"`; cualquier 3xx es error), timeout por pedido (10000 ms) y respuesta de 64 KiB como máximo (la lectura se corta al superarlo).

Un destino rechazado devuelve "AutoML destino no permitido en modo local: <motivo>" y queda registrado en `policy_decisions` (`decision = deny`, motivo `LOCAL_ONLY_AUTOML_DESTINATION_DENIED`). El resto de las herramientas sigue igual en ese modo. Pruebas: `src/__tests__/automl-local-destination.test.ts`.

No probado en la CI: el servicio real (ver abajo), ni el circuito TERRY -> Agenmotor -> worker -> AutoML -> TERRY (hoy `automl_predict` está entre las herramientas del agente, no entre las del worker).

## Prueba E-17 contra el servicio real (E5.4, segunda mitad)

`src/__tests__/automl-e17-real.test.ts` es opt-in: se saltea salvo que `AUTOML_REAL=1`, así que la CI no lo corre. Con el servicio levantado a mano en `127.0.0.1:8765`:

```
AUTOML_REAL=1 pnpm vitest run src/__tests__/automl-e17-real.test.ts
```

Usa `AutoMLClient` y `automl_predict` con `TERRACKIA_LOCAL_ONLY=true`: `/health`, `/schema` (12 variables), `/predict` válido, variable faltante y valor no numérico (el cliente los rechaza antes de `/predict`; el servicio responde 422 si se le envían directo).
