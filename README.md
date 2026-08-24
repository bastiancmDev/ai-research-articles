# AI Research Articles Local

Servicio local que busca papers en arXiv y PubMed, usa tu instalación local de OpenCode para redactar artículos en español y guarda borradores Markdown para revisión.

## Requisitos

- Node.js 22 o superior.
- OpenCode instalado y autenticado/configurado.
- Acceso a Internet para consultar arXiv y PubMed.

## Instalación

Desde PowerShell:

```powershell
Set-Location -LiteralPath 'E:\repo articulos'
npm install
npm run check
```

## Ejecución

```powershell
Set-Location -LiteralPath 'E:\repo articulos'
.\run.ps1
```

También se puede ejecutar con `npm run run`.

Para comprobar la búsqueda sin llamar a OpenCode ni generar archivos, usa:

```powershell
$env:RESEARCH_DRY_RUN = '1'
npm run run
Remove-Item Env:RESEARCH_DRY_RUN
```

Cada ejecución procesa como máximo cinco papers nuevos. El texto de entrada puede estar en cualquier idioma, pero todos los artículos se redactan en español.

Para probar una sola generación antes de lanzar las cinco, usa `$env:RESEARCH_MAX_ARTICLES = '1'`.

El redactor trabaja sin herramientas web para evitar esperas durante la generación. El verificador sí puede consultar fuentes originales. Cada llamada tiene un límite de 3 minutos; se puede ampliar temporalmente con `$env:OPENCODE_TIMEOUT_MINUTES = '5'`.

## Salidas

- `articles/*.md`: artículo generado.
- `drafts/*.review.md`: revisión automática de precisión, claridad y relevancia.
- `data/papers/*.md`: dossier enviado a OpenCode.
- `data/processed.json`: IDs ya procesados.
- `logs/service.log`: errores y actividad.

Netlify no se ejecuta desde el servicio local; se activa mediante el push a `main`. Revisa el artículo y su archivo `.review.md` si quieres conservar una copia de control antes del deploy.

Cuando el repositorio remoto esté configurado, el servicio hará commit y push de `articles/`, `drafts/` y `data/processed.json` a `origin/main` después de una ejecución completamente correcta. Si una generación falla, no hará push.

## Publicación en Netlify

1. Crea un repositorio público vacío en GitHub.
2. Desde esta carpeta, configura Git:

```powershell
git init
git branch -M main
git remote add origin https://github.com/TU_USUARIO/TU_REPOSITORIO.git
git add .
git commit -m "Initial research feed"
git push -u origin main
```

3. En Netlify, selecciona `Add new site` y conecta el repositorio.
4. Usa estos valores:

```text
Build command: npm run build
Publish directory: dist
Branch: main
```

Cada push a `main` hará que Netlify regenere la web pública desde los Markdown de `articles/`.

Para desactivar temporalmente el push automático:

```powershell
$env:AUTO_PUSH = '0'
.\run.ps1
Remove-Item Env:AUTO_PUSH
```

## Configuración

Edita `config/topics.json` para cambiar los temas, el periodo de búsqueda o el máximo de cinco artículos por ejecución. El servicio hereda el modelo y las credenciales de tu configuración local de OpenCode.

Por defecto usa `opencode-go/gpt-5.6-luna`, utilizando tu suscripción de OpenCode Go. Puedes cambiarlo para una ejecución concreta:

```powershell
$env:OPENCODE_MODEL = 'opencode-go/gpt-5.6-luna'
.\run.ps1
Remove-Item Env:OPENCODE_MODEL
```

Los agentes de proyecto están en `.opencode/agent/`. Si OpenCode estaba abierto al crearlos, ciérralo y vuelve a abrirlo antes de ejecutar el servicio para que cargue los agentes nuevos.
