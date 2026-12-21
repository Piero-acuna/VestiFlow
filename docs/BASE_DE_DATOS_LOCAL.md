# Base de datos de prueba

Usa PostgreSQL 17, Bash y Node 24 con las herramientas del cliente y servidor disponibles en PATH. Ejecuta como usuario sin privilegios de administrador. Las funciones de autenticación y almacenamiento se simulan para la prueba de SQL.

## Ensayo automático

Desde la raíz ejecuta `npm run test:db`. El ensayo utiliza un clúster temporal en 127.0.0.1, puerto 55489. Si está ocupado se detiene. Crea dos empresas ficticias, comprueba operaciones, genera una copia y restaura en una segunda base. Compara el contenido de todas las tablas de public, auth y storage y vuelve a ejecutar comprobaciones de acceso y ventas. Al terminar retira el directorio temporal.

## Instalación local persistente

En una instancia de desarrollo exclusiva de tu equipo y con permisos de creación, ejecuta `bash scripts/local-db.sh vestiflow_local`. El script requiere una base nueva y mantiene las bases existentes. No utiliza servidores externos. Si la instalación queda incompleta, revisa el error antes de volver a probar con otro nombre.

Los scripts históricos de tests/sql corresponden a versiones anteriores. Algunos recrean bases de prueba. Para esta versión usa el ensayo automático. No ejecutes pruebas, archivos de simulación ni el instalador inicial en Supabase de producción.
