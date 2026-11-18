# Acceso de Qwen a GitHub — Terrackia

## Arquitectura y límites

- Qwen3-Coder-30B se ejecuta exclusivamente en Kaggle y solo recibe solicitudes de inferencia.
- Agenmotor ejecuta las herramientas del constructor en el workspace local autorizado.
- El puente GitHub se ejecuta dentro del host de herramientas de Agenmotor, no dentro del modelo ni del endpoint público de Kaggle.
- Qwen dispone de lectura del árbol y archivos de una sola rama de trabajo del repositorio `terrackia-png/agenmotor-terrackia`.
- Las modificaciones de código se realizan en el workspace local con `write_file`, con auditoría y lectura de retorno.
- El token de GitHub nunca se envía a Kaggle, a llama.cpp, al prompt de Qwen ni al repositorio.
- El constructor no tiene herramientas para hacer push, crear PR, fusionar, cambiar configuración del repositorio o acceder a otros repositorios. Publicar cambios requiere una acción humana separada.

## Crear el token de lectura

En GitHub:

1. Abrir Settings → Developer settings → Personal access tokens → Fine-grained tokens.
2. Crear un token con nombre `Terrackia Qwen repository read-only` y vencimiento corto/razonable.
3. En Repository access elegir **Only select repositories** y seleccionar únicamente `agenmotor-terrackia`.
4. En Repository permissions conceder:
   - **Contents: Read-only**
   - **Metadata: Read-only**
5. No conceder Contents write, Administration, Actions, Workflows, Secrets, ni acceso a otros repositorios.
6. Crear el token y copiarlo una sola vez.

Documentación oficial: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens

## Guardar el token en Windows

Desde PowerShell, en la raíz del repositorio, ejecutar:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\configure-qwen-github-readonly.ps1
```

Pegar el token cuando PowerShell lo solicite. No se mostrará. El script valida acceso a la rama `feat/qwen-kaggle-remote-constructor` y guarda el secreto cifrado con DPAPI para el usuario actual de Windows, en:

`%LOCALAPPDATA%\Terrackia\github-readonly-token.dpapi`

El valor descifrado solo se carga en memoria del proceso de Agenmotor al iniciar. No se agrega al entorno persistente del usuario ni se escribe en archivos del repositorio.

## Activar el acceso

1. Configurar primero el endpoint remoto de Kaggle con `scripts/configure-qwen-kaggle-remote.ps1`.
2. Ejecutar `scripts/configure-qwen-github-readonly.ps1`.
3. Reiniciar Terrackia con `scripts/start-terrackia.ps1`.
4. Confirmar en el log de arranque que Qwen remoto fue validado y que no se inició ningún servidor local de llama.cpp.
5. Crear una tarea de construcción real. Qwen debe usar `github_list_files` y `github_read_file` para inspeccionar el proyecto existente antes de proponer o escribir cambios.

## Verificación esperada

- Sin token: las herramientas GitHub fallan de forma cerrada y el secreto no se imprime.
- Con token válido: Qwen puede listar y leer el repositorio y la rama configurada.
- La rama `main` y `master` se rechazan.
- Los archivos sensibles (`.env`, claves, wallets, `.git`, dependencias) se excluyen.
- Las escrituras siguen limitadas al workspace local, con auditoría, lectura de retorno y pruebas.
- No hay push ni publicación automática. Una persona revisa el diff y autoriza por separado la publicación.

## Importante

El secreto `QWEN_REMOTE_API_KEY` es distinto del token de GitHub:

- `QWEN_REMOTE_API_KEY`: clave aleatoria que protege el endpoint HTTPS de Qwen en Kaggle.
- Token GitHub: credencial de solo lectura, limitada a un único repositorio; se guarda cifrada localmente en Windows.

No crear un secreto de GitHub en Kaggle. El modelo no necesita ni debe recibir ese token.
