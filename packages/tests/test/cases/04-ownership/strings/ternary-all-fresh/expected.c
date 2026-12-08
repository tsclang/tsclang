#include "runtime.h"

void use_bool(bool c) {
    String t = STR_LIT("st");
    { String _tsc_tmp = (c) ? tsc_string_concat(STR_LIT("a"), STR_LIT("b")) : tsc_string_concat(STR_LIT("c"), STR_LIT("d")); tsc_string_release(t); t = _tsc_tmp; }
    tsc_out_string(t);
    tsc_out_ch('\n');
    tsc_string_release(t);
}

int main(void) {
    TSC_INIT();
    use_bool(true);
    use_bool(false);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
