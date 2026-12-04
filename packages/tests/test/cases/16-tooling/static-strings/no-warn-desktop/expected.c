#include "runtime.h"

static String lastError = STR_LIT("");

void handle_string(String p) {
    { String _tsc_tmp = tsc_string_concat(STR_LIT("cannot open: "), p); tsc_string_release(lastError); lastError = _tsc_tmp; }
}

void _tsc_main(void) {
    handle_string(STR_LIT("a.txt"));
    tsc_out_string(lastError);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    lastError = tsc_string_concat(STR_LIT("cannot open: "), STR_LIT("a.txt"));
    _tsc_main();
    return 0;
}
