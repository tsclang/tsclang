#include "runtime.h"

String mk_string(String s) {
    return tsc_string_concat(s, STR_LIT("!"));
}

void probe(void) {
    String s = tsc_string_concat(STR_LIT("a"), STR_LIT("b"));
    String t = mk_string(STR_LIT("c"));
    Array_string a = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_string(&a, tsc_string_clone(s));
    tsc_array_push_string(&a, tsc_string_clone(t));
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_string(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(a.data[1]);
    tsc_out_ch('\n');
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    tsc_string_release(t);
    tsc_string_release(s);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
