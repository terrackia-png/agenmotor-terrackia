# Terrackia en Windows: instalación y sincronización sin consola

Esta guía usa GitHub Desktop y accesos de doble clic. No hace falta escribir comandos ni editar código.

## 1. Preparar la copia local

1. Instalar GitHub Desktop desde https://desktop.github.com/ (gratuito).
2. Abrir GitHub Desktop e iniciar sesión con la cuenta que tiene acceso a `terrackia-png/agenmotor-terrackia`.
3. Elegir **File → Clone repository**.
4. Seleccionar `terrackia-png/agenmotor-terrackia`.
5. En **Local Path**, elegir una carpeta nueva, por ejemplo `C:\Terrackia\agenmotor-terrackia`. No seleccionar encima de una carpeta anterior ni borrar la copia existente.
6. Clonar y luego elegir la rama `integracion-zip-noviembre) en el selector **Current Branch**.

## 2. Mantener GitHub y la PC sincronizados

GitHub Desktop no sincroniza cada tecla en tiempo real. El flujo seguro es:

- **Fetch origin** para consultar si hay cambios remotos.
- **Pull origin** para traerlos a la PC.
- Editar y guardar archivos localmente con el editor que se prefiera.
- En GitHub Desktop, revisar **Changes**, escribir un resumen y elegir **Commit to integracion-zip-noviembre**.
- Elegir **Push origin** para enviar esos cambios a GitHub.

Antes de empezar una sesión de trabajo, hacer Fetch/Pull. Después de editar, revisar los cambios antes del Commit/Push. No habilitar sincronización automática bidireccional: puede generar conflictos o publicar archivos incompletos.

## 3. Requisitos del runtime local

El iniciador existente comprueba Node.js, npm, pnpm/Corepack y el modelo local. Para este equipo, las rutas predeterminadas de Qwen son:

- `C:\llama.cpp\build\bin\llama-server.exe`
- `C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf`

Si esas rutas no existen, el runtime se detendrá y habrá que corregir la instalación del modelo antes de iniciar. No se descarga ni se compra ningún modelo desde este iniciador.

## 4. Iniciar y detener con doble clic

Dentro de la carpeta clonada:

- Abrir `scripts\Iniciar Terrackia.vbs) con doble clic para iniciar Qwen, Agenmotor/Terry y la consola local.
- Abrir `scripts\Detener Terrackia.vbs) con doble clic para detener los procesos que inició Terrackia.

La consola de tareas/aprobaciones se publica localmente en http://127.0.0.1:5173. El iniciador intenta abrirla automáticamente. La interfaz Base44 local en el puerto 5174 solo se inicia si Deno, Base44 CLI, inicio de sesión y vínculo de la app ya están configurados.

Los registros quedan en `%LOCALAPPDATA%\Terrackia\logs`.

## 5. Qué no se activa automáticamente

- No se suben cambios a GitHub sin revisión y Push explícito.
- No se habilitan pagos, transferencias, publicaciones externas ni gastos.
- Las acciones sensibles siguen sujetas a aprobación humana.
- El inicio local no equivale a publicar la aplicación en producción.
