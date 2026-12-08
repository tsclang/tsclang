#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {tsc_string_concat(STR_LIT("bo"), STR_LIT("lt")), STR_LIT("xy")};
    Array_string a = {.data = _lit_0, .length = 2, .capacity = 2};
    Array_string b = tsc_array_slice_string(a, 0, (int32_t)a.length);
    tsc_out_u64((uint64_t)a.length);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_out_string(b.data[0]);
    tsc_out_ch('\n');
    tsc_array_free_string(&b);
    return 0;
}
