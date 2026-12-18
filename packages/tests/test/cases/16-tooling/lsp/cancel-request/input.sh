# 00.7.16:22 / #289 п.4 — $/cancelRequest is an accepted no-op notification:
# it must neither kill the message loop nor produce a response. Two requests
# framed around the notification → exactly two replies, both id-matched.
R1='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}'
C='{"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":999}}'
R2='{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}'
OUT=$({
  printf "Content-Length: %d\r\n\r\n%s" "${#R1}" "$R1"
  printf "Content-Length: %d\r\n\r\n%s" "${#C}" "$C"
  printf "Content-Length: %d\r\n\r\n%s" "${#R2}" "$R2"
} | tsclang lsp 2>/dev/null | tr -d '\r\n' | grep -o '"id":[0-9]*' | sort | uniq -c | awk '{print $2" x"$1}')
echo "$OUT" | node -e "
const lines = require('fs').readFileSync(0, 'utf8').trim().split('\n').sort();
if (lines.join(' ') !== '\"id\":1 x1 \"id\":2 x1') { console.error(lines); process.exit(1); }
console.log('cancel-noop: ok');
console.log(lines[0]);
console.log(lines[1]);
"
