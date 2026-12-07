#!/usr/bin/env python3
"""Compara CADA llamada supabase.rpc("fn", {p_...}) del frontend/API con la firma REAL de la
función en la base. Un nombre de parámetro distinto o faltante falla en producción aunque todo compile.
Uso (desde la raíz, después de run_apparel.sh):  PGUSER=postgres python3 tests/sql/check_rpc_signatures.py [base]
"""
import re, glob, sys, subprocess, collections
db = sys.argv[1] if len(sys.argv) > 1 else "t_apparel"
out = subprocess.run(["psql", "-d", db, "-At", "-F|", "-c",
    "select p.proname, coalesce(pg_get_function_arguments(p.oid),'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'"],
    capture_output=True, text=True, check=True).stdout
sigs = collections.defaultdict(list)
for line in out.splitlines():
    if "|" not in line: continue
    name, args = line.split("|", 1)
    params = []
    for a in [x.strip() for x in re.split(r",\s*(?=[a-z_]+ )", args) if x.strip()]:
        m = re.match(r"(?:IN |OUT |INOUT )?([a-z_0-9]+) ", a)
        if m: params.append((m.group(1), "DEFAULT" in a))
    sigs[name].append(params)
problems = checked = 0
for f in sorted(glob.glob("src/**/*.js*", recursive=True) + glob.glob("api/*.js")):
    s = open(f, encoding="utf-8", errors="replace").read()
    for m in re.finditer(r'\.rpc\(\s*"([a-z_0-9]+)"\s*,\s*\{', s):
        name, i, depth, j = m.group(1), m.end(), 1, m.end()
        while depth and j < len(s):
            depth += (s[j] == "{") - (s[j] == "}"); j += 1
        body = s[i:j - 1]
        keys = set(re.findall(r"(?:^|[\s,{])(p_[a-z_0-9]+)\s*:", body)) | set(re.findall(r"(?:^|[\s,])(p_[a-z_0-9]+)\s*(?:,|\n|$)", body))
        checked += 1
        if name not in sigs:
            print(f"✗ {f}: la función '{name}' NO EXISTE en la base"); problems += 1; continue
        if not any(not (keys - {p for p, _ in ps}) and not ({p for p, d in ps if not d} - keys) for ps in sigs[name]):
            # Excepción conocida: register_complaint(p jsonb) recibe el parámetro 'p' (sin prefijo p_).
            if name == "register_complaint": continue
            print(f"✗ {f}: parámetros de '{name}' no coinciden con la base"); problems += 1
print(f"RPC revisadas: {checked}; con problemas: {problems}")
sys.exit(1 if problems else 0)
