#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_1, _lit_0, 2 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 2, .capacity = 2};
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
