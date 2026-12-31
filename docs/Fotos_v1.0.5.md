# VestiFlow v1.0.5 · Fotos de catálogo

Al elegir una foto se muestra una miniatura y su peso aproximado en KB. La imagen se procesa en el navegador y se envía directamente a Storage únicamente al guardar con la casilla de autorización marcada. La primera imagen sigue siendo la portada.

- Se mantiene el límite de seis fotos por color. Las tallas comparten fotos y los duplicados del mismo registro se reutilizan. No se cruzan archivos entre empresas ni se busca en el catálogo completo.
- Se procesa una imagen grande a la vez, en segundo plano si el navegador lo admite. Las miniaturas de 144 px son locales. No hay una segunda subida por miniatura.
- El formato preferido es WebP, con JPEG de respaldo. Se mantiene la proporción y se evita ampliar imágenes pequeñas. El lado largo se limita a 960 px. Si la primera compresión supera 140 KiB, se prueba una segunda de hasta 800 px y se usa la más ligera. El umbral no es un límite garantizado.
- Se transfieren hasta dos archivos en paralelo, o uno si el navegador informa que está activo el ahorro de datos. El orden de finalización no cambia la portada.
- Las fotos nuevas tienen una indicación de caché de 24 horas. Las antiguas permanecen intactas. Las imágenes son públicas por enlace. Conserva tus originales aparte si necesitas ampliaciones de alta resolución.

## Medición reproducible

En el entorno de pruebas, ejecutar `node tests/browser/photos.mjs` con las dependencias de desarrollo. La prueba también forma parte de `npm run test:browser`.

| Muestra sintética en Chromium | Original, bytes | JPEG anterior, bytes | WebP nuevo, bytes | Tamaño final |
|---|---:|---:|---:|---|
| Vertical | 3 175 989 | 145 859 | 49 548 | 720 × 960 |
| Horizontal | 4 507 652 | 250 172 | 123 802 | 960 × 720 |
| Cuadrada | 2 318 802 | 440 321 | 180 894 | 800 × 800 |
| Total | 10 002 443 | 836 352 | 354 244 | |

La reducción conjunta fue de 57,6 % frente a la versión 1.0.4 en estas tres muestras. Es una medición de bytes de imagen, no de tiempo de carga, consumo de memoria ni facturación real. La compresión con pérdida puede suavizar detalles finos. Verifica la apariencia de los tejidos y bordados en el dispositivo habitual.
