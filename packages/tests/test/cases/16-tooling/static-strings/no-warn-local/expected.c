#include "runtime.h"

void _tsc_main(void) {
    String s = tsc_string_concat(STR_LIT("tag: "), STR_LIT("x"));
    { String _tsc_tmp = STR_LIT("!"); tsc_string_release(s); s = _tsc_tmp; }
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
