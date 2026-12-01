#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("foo"), STR_LIT("bar"), STR_LIT("baz")};
    Array_string a = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_out_bool(tsc_array_includes_string(a, STR_LIT("bar")));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_array_includes_string(a, STR_LIT("qux")));
    tsc_out_ch('\n');
    return 0;
}
