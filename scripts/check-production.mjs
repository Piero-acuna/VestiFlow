import process from "node:process";
import { checkProduction } from "./production-config.mjs";
const { errors, warnings } = checkProduction(process.env);
for (const message of warnings) console.warn("AVISO", message);
for (const message of errors) console.error("REVISAR", message);
if (errors.length) process.exitCode = 1;
else console.log("Formato de configuración verificado. Falta validar conectividad y credenciales con los proveedores.");
