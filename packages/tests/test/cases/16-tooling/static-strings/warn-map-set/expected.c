#include "runtime.h"

static TscMap_string_string m = {0};

void put_string_string(String k, String v) {
    String _arg_0 = tsc_string_concat(STR_LIT("tag: "), v);
    tsc_map_set_string_string(&m, k, _arg_0);
    tsc_string_release(_arg_0);
}

void _tsc_main(void) {
    put_string_string(STR_LIT("a"), STR_LIT("y"));
}

int main(void) {
    TSC_INIT();
    m = tsc_map_create_string_string();
    _tsc_main();
    return 0;
}
