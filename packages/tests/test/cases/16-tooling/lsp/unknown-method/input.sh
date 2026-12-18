# 00.7.16:22 / #289 п.4 — unknown methods get a proper JSON-RPC error -32601
# (Method not found), not a crash and not silence.
REQ='{"jsonrpc":"2.0","id":7,"method":"foo/bar","params":{}}'
LEN=${#REQ}
RESP=$(printf "Content-Length: %d\r\n\r\n%s" "$LEN" "$REQ" | tsclang lsp 2>/dev/null | tr -d '\r\n' | grep -o '{.*')
node -e "
const r = JSON.parse('$RESP');
if (r.id !== 7) process.exit(1);
if (r.error?.code !== -32601) process.exit(1);
console.log('error-code:', r.error.code);
console.log('message:', r.error.message);
"
