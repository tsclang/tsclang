# 00.7.16:22,34 / #289 п.4 — shutdown and exit both terminate the server with
# status 0 ("0 — корректный shutdown/exit от клиента или закрытие stdin").
REQ='{"jsonrpc":"2.0","id":1,"method":"shutdown"}'
LEN=${#REQ}
printf "Content-Length: %d\r\n\r\n%s" "$LEN" "$REQ" | tsclang lsp >/dev/null 2>&1
echo "shutdown:$?"

NOTIF='{"jsonrpc":"2.0","method":"exit"}'
LEN=${#NOTIF}
printf "Content-Length: %d\r\n\r\n%s" "$LEN" "$NOTIF" | tsclang lsp >/dev/null 2>&1
echo "exit:$?"
