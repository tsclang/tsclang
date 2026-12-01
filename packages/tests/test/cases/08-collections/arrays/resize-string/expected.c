#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b")};
    Array_string a = {.data = _lit_0, .length = 2, .capacity = 2};
    tsc_array_resize_string(&a, 4, STR_LIT("_"));
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_string(a.data[2]);
    tsc_out_ch('\n');
    tsc_out_string(a.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    return 0;
}
