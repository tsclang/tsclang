# 00.7.7:22 / #428 p.1 — transitive version conflict is a hard error
# (pkgA needs shared-dep ^1.0.0, pkgB needs shared-dep ^2.0.0 — flat tree)
tsclang validate-config manifest.json 2>&1