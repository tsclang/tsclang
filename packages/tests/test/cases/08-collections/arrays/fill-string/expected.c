#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c"), STR_LIT("d"), STR_LIT("e")};
    String *_d_1 = (String*)_tsc_arr_data_alloc(5 * sizeof(String));
    memcpy(_d_1, _lit_0, 5 * sizeof(String));
    Array_string a = {.data = _d_1, .length = 5, .capacity = 5};
    tsc_array_fill_string(&a, STR_LIT("x"), 1, 3);
    tsc_out_string(a.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(a.data[1]);
    tsc_out_ch('\n');
    tsc_out_string(a.data[2]);
    tsc_out_ch('\n');
    tsc_out_string(a.data[3]);
    tsc_out_ch('\n');
    tsc_array_free_string(&a);
    return 0;
}
