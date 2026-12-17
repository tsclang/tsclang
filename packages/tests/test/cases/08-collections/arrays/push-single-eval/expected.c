#include "runtime.h"

static double calls = 0.0;

String mk_string(String s) {
    calls++;
    return tsc_string_concat(s, STR_LIT("!"));
}

void probe(void) {
    Array_string a = {.data = NULL, .length = 0, .capacity = 0};
    String _arg_0 = mk_string(STR_LIT("a"));
    tsc_array_push_string(&a, _arg_0);
    tsc_out_f64((double)(calls));
    tsc_out_ch('\n');
    tsc_out_string(a.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
}

int main(void) {
    TSC_INIT();
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
