// Comprueba el grafo completo, incluidas las importaciones dinámicas de React.lazy.
import { build } from 'esbuild'
import { readdirSync } from 'node:fs'
import { join, sep } from 'node:path'

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) return sources(file)
    return /\.[cm]?jsx?$/.test(file) ? [file.split(sep).join('/')] : []
  })
}

const api = sources('api')
const { metafile } = await build({
  entryPoints: ['src/main.jsx', ...api.filter(file => !file.split('/').some(part => part.startsWith('_')))],
  bundle: true, packages: 'external', platform: 'neutral', jsx: 'automatic',
  outdir: 'out', write: false, metafile: true,
})
const files = [...sources('src'), ...api]
const unused = files.filter(file => !Object.hasOwn(metafile.inputs, file))
if (unused.length) {
  console.error('Revisar módulos sin conexión a la aplicación o a la API', unused)
  process.exitCode = 1
} else console.log('Módulos conectados a la aplicación o a la API', files.length)
