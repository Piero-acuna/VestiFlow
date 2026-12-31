// Comprueba el grafo completo, incluidas las importaciones dinámicas de React.lazy.
import { build } from 'esbuild'
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep, dirname } from 'node:path'

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) return sources(file)
    return /\.[cm]?jsx?$/.test(file) ? [file.split(sep).join('/')] : []
  })
}

const api = sources('api')
// Vite también crea entradas para los workers enlazados mediante URL.
const workers=sources('src').flatMap(file=>Array.from(readFileSync(file,'utf8').matchAll(/new Worker\(new URL\("([^"]+)",\s*import\.meta\.url\)/g),m=>join(dirname(file),m[1])))
const { metafile } = await build({
  entryPoints: ['src/main.jsx', ...workers, ...api.filter(file => !file.split('/').some(part => part.startsWith('_')))],
  bundle: true, packages: 'external', platform: 'neutral', jsx: 'automatic',
  outdir: 'out', write: false, metafile: true,
})
const files = [...sources('src'), ...api]
const unused = files.filter(file => !Object.hasOwn(metafile.inputs, file))
if (unused.length) {
  console.error('Revisar módulos sin conexión a la aplicación o a la API', unused)
  process.exitCode = 1
} else console.log('Módulos conectados a la aplicación o a la API', files.length)
